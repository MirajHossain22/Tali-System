-- Profit share, loan instalments and salary sheets.

insert into public.accounts (code, name, type, requires_person, person_kind) values
  ('2200', 'Profit Share Payable', 'liability', true, 'partner'),
  ('2300', 'Salary Payable', 'liability', true, null),
  ('3200', 'Profit Distributed', 'equity', false, null);

-- Nobody is paid more than they are owed, and no more advance is deducted than was given.
-- This also stops a salary being cancelled after it was paid.
create function public.check_person_limits() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_code text := (select code from public.accounts where id = new.account_id);
  v_section uuid;
  v_sum numeric;
begin
  if v_code not in ('1100', '2200', '2300') then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended('person-limit:' || v_code || new.person_id, 0));
  -- Salary is owed by one section; advances and profit shares belong to the person.
  if v_code = '2300' then
    v_section := (select section_id from public.journal_entries where id = new.entry_id);
  end if;
  select coalesce(sum(amount), 0) into v_sum from public.live_lines
    where account_id = new.account_id and person_id = new.person_id and (v_section is null or section_id = v_section);
  if v_code = '1100' and v_sum < 0 then
    raise exception 'The deduction is more than the advance this person still has to return';
  elsif v_code <> '1100' and v_sum > 0 then
    raise exception 'This is more than what is owed to this person. If you are cancelling, cancel the payments first.';
  end if;
  return null;
end $$;

create constraint trigger journal_lines_person_limits after insert on public.journal_lines
  deferrable initially deferred for each row execute function public.check_person_limits();

-- Loan instalments: a plan, not money. What is unpaid follows from the real loan balance. ---

create table public.loan_instalments (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.people (id),
  kind text not null check (kind in ('taken', 'given')),
  due_date date not null,
  amount bigint not null check (amount > 0),
  active boolean not null default true
);
create index loan_instalments_person on public.loan_instalments (person_id);
create trigger loan_instalments_audit after insert or update on public.loan_instalments
  for each row execute function public.write_audit();

-- Repayments settle the earliest instalment first, so the balance still owed belongs to the latest ones.
create view public.loan_schedule with (security_invoker = true) as
  with owed as (
    select l.person_id, case a.code when '2100' then 'taken' else 'given' end as kind, abs(sum(l.amount)) as balance
    from public.live_lines l join public.accounts a on a.id = l.account_id
    where a.code in ('2100', '1200')
    group by l.person_id, a.code
  ), plan as (
    select i.*, coalesce(sum(i.amount) over (
      partition by i.person_id, i.kind order by i.due_date desc, i.id desc
      rows between unbounded preceding and 1 preceding), 0) as later
    from public.loan_instalments i where i.active
  )
  select p.id, p.person_id, p.kind, p.due_date, p.amount,
    greatest(0, least(p.amount, coalesce(o.balance, 0) - p.later))::bigint as unpaid
  from plan p left join owed o on o.person_id = p.person_id and o.kind = p.kind;

-- Salary ------------------------------------------------------------------------------------

create table public.salary_slips (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null unique references public.journal_entries (id),
  person_id uuid not null references public.people (id),
  section_id uuid not null references public.sections (id),
  month date not null check (extract(day from month) = 1),
  basic bigint not null check (basic >= 0),
  bonus bigint not null check (bonus >= 0),
  incentive bigint not null check (incentive >= 0),
  advance bigint not null check (advance >= 0), -- advance taken back from this salary
  net bigint not null generated always as (basic + bonus + incentive - advance) stored check (net >= 0)
);
create index salary_slips_person on public.salary_slips (person_id, month);
create trigger salary_slips_locked before update or delete on public.salary_slips
  for each row execute function public.forbid_change();
create trigger salary_slips_no_truncate before truncate on public.salary_slips
  for each statement execute function public.forbid_change();

-- Slips that are not cancelled. Payments settle the oldest month first.
create view public.salary_list with (security_invoker = true) as
  with live as (
    select s.*, e.entry_no, coalesce(sum(s.net) over (
      partition by s.person_id, s.section_id order by s.month desc, s.id desc
      rows between unbounded preceding and 1 preceding), 0) as later
    from public.salary_slips s
    join public.journal_entries e on e.id = s.entry_id
    where not exists (select 1 from public.journal_entries r where r.reverses_id = s.entry_id)
  ), owed as (
    select l.person_id, l.section_id, -sum(l.amount) as balance
    from public.live_lines l join public.accounts a on a.id = l.account_id
    where a.code = '2300'
    group by l.person_id, l.section_id
  )
  select v.id, v.entry_id, v.entry_no, v.person_id, v.section_id, v.month, v.basic, v.bonus, v.incentive, v.advance, v.net,
    greatest(0, least(v.net, coalesce(o.balance, 0) - v.later))::bigint as unpaid
  from live v left join owed o on o.person_id = v.person_id and o.section_id = v.section_id;

-- Records what each person earned for a month. Paying it is a separate entry.
create function public.create_salary_sheet(
  p_request_id uuid,
  p_month date,
  p_section_id uuid,
  p_entry_date date,
  p_rows jsonb -- [{ "person_id": uuid, "basic": paisa, "bonus": paisa, "incentive": paisa, "advance": paisa }]
) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_row record;
  v_kinds text[];
  v_name text;
  v_request uuid;
  v_retry boolean;
  v_entry uuid;
  v_lines jsonb;
  v_count int := 0;
begin
  if public.my_role() is null then
    raise exception 'You do not have permission to record salaries' using errcode = '42501';
  end if;
  if p_request_id is null or p_month is null or p_entry_date is null or extract(day from p_month) <> 1 then
    raise exception 'Choose a month and a date';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 500 then
    raise exception 'Enter a salary for at least one person';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text, 0));

  for v_row in
    select x.person_id, coalesce(x.basic, 0) as basic, coalesce(x.bonus, 0) as bonus,
      coalesce(x.incentive, 0) as incentive, coalesce(x.advance, 0) as advance
    from jsonb_to_recordset(p_rows) as x (person_id uuid, basic numeric, bonus numeric, incentive numeric, advance numeric)
    order by x.person_id
  loop
    select kinds, name into v_kinds, v_name from public.people where id = v_row.person_id;
    if not found then raise exception 'Choose an active person'; end if;
    if least(v_row.basic, v_row.bonus, v_row.incentive, v_row.advance) < 0
      or v_row.basic + v_row.bonus + v_row.incentive + v_row.advance
        <> trunc(v_row.basic) + trunc(v_row.bonus) + trunc(v_row.incentive) + trunc(v_row.advance)
      or v_row.basic + v_row.bonus + v_row.incentive = 0
    then
      raise exception '%: enter a salary, bonus or incentive', v_name;
    end if;
    if v_row.advance > v_row.basic + v_row.bonus + v_row.incentive then
      raise exception '%: the advance deducted is more than the salary', v_name;
    end if;

    -- Each person gets an entry of their own, with a request id derived from the sheet's.
    v_request := md5(p_request_id::text || v_row.person_id::text)::uuid;
    v_retry := exists (select 1 from public.journal_entries where request_id = v_request);
    if not v_retry then
      perform pg_advisory_xact_lock(hashtextextended('salary:' || v_row.person_id, 0));
      if exists (
        select 1 from public.salary_list
        where person_id = v_row.person_id and section_id = p_section_id and month = p_month
      ) then
        raise exception '% already has a salary for this month. Cancel it first to change it.', v_name;
      end if;
    end if;

    select jsonb_agg(jsonb_build_object('account_id', a.id, 'amount', x.amount,
        'person_id', v_row.person_id)) into v_lines
      from (values
        (case when 'director' = any (v_kinds) then '5410' else '5400' end, v_row.basic),
        ('5420', v_row.bonus),
        ('5430', v_row.incentive),
        ('1100', -v_row.advance),
        ('2300', v_row.advance - v_row.basic - v_row.bonus - v_row.incentive)
      ) as x (code, amount)
      join public.accounts a on a.code = x.code
      where x.amount <> 0;
    v_entry := public.post_entry(v_request, p_entry_date, p_section_id,
      'Salary ' || to_char(p_month, 'YYYY-MM') || ': ' || v_name, v_lines);
    if not v_retry then
      insert into public.salary_slips (entry_id, person_id, section_id, month, basic, bonus, incentive, advance)
      values (v_entry, v_row.person_id, p_section_id, p_month, v_row.basic, v_row.bonus, v_row.incentive, v_row.advance);
    end if;
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

-- Access ------------------------------------------------------------------------------------

alter table public.loan_instalments enable row level security;
alter table public.salary_slips enable row level security;
revoke all on public.loan_instalments, public.loan_schedule, public.salary_slips, public.salary_list from anon, authenticated;
grant select on public.loan_instalments, public.loan_schedule, public.salary_slips, public.salary_list to authenticated;
grant insert (id, person_id, kind, due_date, amount), update (active) on public.loan_instalments to authenticated;

create policy read_instalments on public.loan_instalments for select to authenticated using (public.my_role() is not null);
create policy add_instalments on public.loan_instalments for insert to authenticated with check (public.my_role() is not null);
create policy edit_instalments on public.loan_instalments for update to authenticated
  using (public.my_role() is not null) with check (public.my_role() is not null);
create policy read_slips on public.salary_slips for select to authenticated using (public.my_role() is not null);

revoke execute on function public.check_person_limits(),
  public.create_salary_sheet(uuid, date, uuid, date, jsonb) from public, anon, authenticated;
grant execute on function public.create_salary_sheet(uuid, date, uuid, date, jsonb) to authenticated;
