-- Core ledger. Every money rule lives here, so no client can bypass it.
-- Money is stored as whole paisa (bigint). journal_lines.amount: + is debit, - is credit.

create type public.app_role as enum ('owner', 'accountant');
create type public.account_type as enum ('asset', 'liability', 'equity', 'income', 'expense');

-- A signed-in user with no active profile has no access at all.
create table public.profiles (
  user_id uuid primary key references auth.users (id),
  full_name text not null check (btrim(full_name) <> ''),
  role public.app_role not null,
  active boolean not null default true
);

create table public.sections (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  active boolean not null default true
);
create unique index sections_name_key on public.sections (lower(btrim(name)));

create table public.people (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  kinds text[] not null check (
    cardinality(kinds) > 0
    and kinds <@ array['partner', 'director', 'staff', 'supplier', 'lender', 'other']
  ),
  phone text,
  active boolean not null default true
);

create table public.accounts (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[1-5][0-9]{3}$'),
  name text not null check (btrim(name) <> ''),
  type public.account_type not null,
  is_money boolean not null default false,
  requires_person boolean not null default false,
  person_kind text,
  active boolean not null default true,
  check (not is_money or (type = 'asset' and not requires_person)),
  check (person_kind is null or requires_person)
);
create unique index accounts_name_key on public.accounts (lower(btrim(name)));

create table public.journal_entries (
  id uuid primary key default gen_random_uuid(),
  entry_no bigint generated always as identity unique,
  request_id uuid not null unique,               -- stops double posting on retry
  entry_date date not null,
  section_id uuid not null references public.sections (id),
  memo text not null check (btrim(memo) <> ''),
  reverses_id uuid unique references public.journal_entries (id), -- an entry is cancelled once
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now()
);

create table public.journal_lines (
  id bigint generated always as identity primary key,
  entry_id uuid not null references public.journal_entries (id),
  account_id uuid not null references public.accounts (id),
  person_id uuid references public.people (id),
  amount bigint not null check (amount <> 0)
);
create index journal_lines_entry on public.journal_lines (entry_id);
create index journal_lines_account on public.journal_lines (account_id);
create index journal_lines_person on public.journal_lines (person_id);

create table public.audit_log (
  id bigint generated always as identity primary key,
  table_name text not null,
  row_id text not null,
  action text not null,
  old_row jsonb,
  new_row jsonb,
  changed_by uuid,
  changed_at timestamptz not null default now()
);

-- Ledger rows are permanent --------------------------------------------------

create function public.forbid_change() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Ledger records cannot be changed or deleted. Cancel the entry instead.';
end $$;

create trigger journal_entries_locked before update or delete on public.journal_entries
  for each row execute function public.forbid_change();
create trigger journal_lines_locked before update or delete on public.journal_lines
  for each row execute function public.forbid_change();
create trigger journal_entries_no_truncate before truncate on public.journal_entries
  for each statement execute function public.forbid_change();
create trigger journal_lines_no_truncate before truncate on public.journal_lines
  for each statement execute function public.forbid_change();

-- Every entry balances, even if rows are inserted by hand --------------------

create function public.check_entry_balanced() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_id uuid;
  v_count int;
  v_sum numeric;
begin
  if tg_table_name = 'journal_entries' then
    v_id := new.id;
  else
    v_id := new.entry_id;
  end if;
  select count(*), coalesce(sum(amount), 0) into v_count, v_sum
    from public.journal_lines where entry_id = v_id;
  if v_count < 2 or v_sum <> 0 then
    raise exception 'Entry does not balance';
  end if;
  return null;
end $$;

create constraint trigger journal_entries_balanced after insert on public.journal_entries
  deferrable initially deferred for each row execute function public.check_entry_balanced();
create constraint trigger journal_lines_balanced after insert on public.journal_lines
  deferrable initially deferred for each row execute function public.check_entry_balanced();

-- Audit trail for master data -------------------------------------------------

create function public.write_audit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_new jsonb := to_jsonb(new);
  v_old jsonb;
begin
  if tg_op = 'UPDATE' then v_old := to_jsonb(old); end if;
  insert into public.audit_log (table_name, row_id, action, old_row, new_row, changed_by)
  values (tg_table_name, coalesce(v_new ->> 'id', v_new ->> 'user_id'), tg_op, v_old, v_new, auth.uid());
  return null;
end $$;

create trigger profiles_audit after insert or update on public.profiles
  for each row execute function public.write_audit();
create trigger sections_audit after insert or update on public.sections
  for each row execute function public.write_audit();
create trigger people_audit after insert or update on public.people
  for each row execute function public.write_audit();
create trigger accounts_audit after insert or update on public.accounts
  for each row execute function public.write_audit();

-- Posting and cancelling ------------------------------------------------------

create function public.my_role() returns public.app_role
language sql stable security definer set search_path = '' as $$
  select role from public.profiles where user_id = auth.uid() and active
$$;

create function public.post_entry(
  p_request_id uuid,
  p_entry_date date,
  p_section_id uuid,
  p_memo text,
  p_lines jsonb -- [{ "account_id": uuid, "person_id": uuid|null, "amount": paisa }]
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_existing public.journal_entries;
  v_id uuid;
  v_memo text := btrim(coalesce(p_memo, ''));
begin
  if public.my_role() is null then
    raise exception 'You do not have permission to post entries' using errcode = '42501';
  end if;
  if p_request_id is null or p_entry_date is null or v_memo = '' then
    raise exception 'Date and description are required';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then
    raise exception 'An entry needs at least two lines';
  end if;
  if jsonb_array_length(p_lines) not between 2 and 50 then
    raise exception 'An entry needs at least two lines';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_lines) as x (account_id uuid, person_id uuid, amount numeric)
    where x.account_id is null or x.amount is null or x.amount = 0 or x.amount <> trunc(x.amount)
  ) then
    raise exception 'Every line needs an account and a non-zero amount in whole paisa';
  end if;
  if (select sum(x.amount) from jsonb_to_recordset(p_lines) as x (amount numeric)) <> 0 then
    raise exception 'Entry does not balance';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_lines) as x (account_id uuid, person_id uuid)
    group by x.account_id, x.person_id having count(*) > 1
  ) then
    raise exception 'The same account is used twice. From and To must be different.';
  end if;

  -- A retry of the same request returns the first result instead of posting again.
  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text, 0));
  select * into v_existing from public.journal_entries where request_id = p_request_id;
  if found then
    if v_existing.created_by = auth.uid()
      and v_existing.entry_date = p_entry_date
      and v_existing.section_id = p_section_id
      and v_existing.memo = v_memo
      and not exists (
        select x.account_id, x.person_id, x.amount::bigint
          from jsonb_to_recordset(p_lines) as x (account_id uuid, person_id uuid, amount numeric)
        except
        select l.account_id, l.person_id, l.amount from public.journal_lines l where l.entry_id = v_existing.id
      )
      and jsonb_array_length(p_lines) = (select count(*) from public.journal_lines l where l.entry_id = v_existing.id)
    then
      return v_existing.id;
    end if;
    raise exception 'This request was already used for a different entry';
  end if;

  if p_entry_date > (now() at time zone 'Asia/Dhaka')::date then
    raise exception 'Date cannot be in the future';
  end if;
  if not exists (select 1 from public.sections where id = p_section_id and active) then
    raise exception 'Choose an active section';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_lines) as x (account_id uuid)
    left join public.accounts a on a.id = x.account_id
    where a.id is null or not a.active
  ) then
    raise exception 'An account on this entry is missing or inactive';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_lines) as x (account_id uuid, person_id uuid)
    join public.accounts a on a.id = x.account_id
    left join public.people p on p.id = x.person_id
    where (a.requires_person and x.person_id is null)
      or (x.person_id is not null and (p.id is null or not p.active))
      or (a.person_kind is not null and not coalesce(a.person_kind = any (p.kinds), false))
  ) then
    raise exception 'Choose an active person of the right type for this entry';
  end if;

  insert into public.journal_entries (request_id, entry_date, section_id, memo, created_by)
  values (p_request_id, p_entry_date, p_section_id, v_memo, auth.uid())
  returning id into v_id;

  insert into public.journal_lines (entry_id, account_id, person_id, amount)
  select v_id, x.account_id, x.person_id, x.amount::bigint
  from jsonb_to_recordset(p_lines) as x (account_id uuid, person_id uuid, amount numeric);

  return v_id;
end $$;

create function public.reverse_entry(p_entry_id uuid, p_reason text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_entry public.journal_entries;
  v_id uuid;
begin
  if public.my_role() is null then
    raise exception 'You do not have permission to cancel entries' using errcode = '42501';
  end if;
  if btrim(coalesce(p_reason, '')) = '' then
    raise exception 'A reason is required';
  end if;
  select * into v_entry from public.journal_entries where id = p_entry_id for update;
  if not found then raise exception 'Entry not found'; end if;
  if v_entry.reverses_id is not null then raise exception 'A cancellation cannot be cancelled'; end if;
  if exists (select 1 from public.journal_entries where reverses_id = p_entry_id) then
    raise exception 'This entry is already cancelled';
  end if;

  insert into public.journal_entries (request_id, entry_date, section_id, memo, reverses_id, created_by)
  values (gen_random_uuid(), (now() at time zone 'Asia/Dhaka')::date, v_entry.section_id,
          btrim(p_reason), p_entry_id, auth.uid())
  returning id into v_id;

  insert into public.journal_lines (entry_id, account_id, person_id, amount)
  select v_id, account_id, person_id, -amount from public.journal_lines where entry_id = p_entry_id;

  return v_id;
end $$;

-- Read models. Totals are computed here, never in the browser. ----------------

-- Cancelled entries and their cancellations are left out of totals.
create view public.live_lines with (security_invoker = true) as
  select e.section_id, l.account_id, l.person_id, l.amount
  from public.journal_entries e
  join public.journal_lines l on l.entry_id = e.id
  where e.reverses_id is null
    and not exists (select 1 from public.journal_entries r where r.reverses_id = e.id);

create view public.account_balances with (security_invoker = true) as
  select section_id, account_id,
    coalesce(sum(amount) filter (where amount > 0), 0)::bigint as debit,
    coalesce(-sum(amount) filter (where amount < 0), 0)::bigint as credit
  from public.live_lines
  group by section_id, account_id;

create view public.person_balances with (security_invoker = true) as
  select person_id, account_id,
    coalesce(sum(amount) filter (where amount > 0), 0)::bigint as debit,
    coalesce(-sum(amount) filter (where amount < 0), 0)::bigint as credit
  from public.live_lines
  where person_id is not null
  group by person_id, account_id;

create view public.ledger with (security_invoker = true) as
  select e.id, e.entry_no, e.entry_date, e.section_id, e.memo,
    p.full_name as created_by_name,
    o.entry_no as reverses_no,
    r.entry_no as reversed_by_no,
    (select jsonb_agg(jsonb_build_object('account_id', l.account_id, 'person_id', l.person_id, 'amount', l.amount)
                      order by l.amount desc, l.id)
       from public.journal_lines l where l.entry_id = e.id) as lines
  from public.journal_entries e
  left join public.profiles p on p.user_id = e.created_by
  left join public.journal_entries o on o.id = e.reverses_id
  left join public.journal_entries r on r.reverses_id = e.id;

-- Access ----------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.sections enable row level security;
alter table public.people enable row level security;
alter table public.accounts enable row level security;
alter table public.journal_entries enable row level security;
alter table public.journal_lines enable row level security;
alter table public.audit_log enable row level security;

revoke all on all tables in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;

grant select on public.profiles, public.sections, public.people, public.accounts,
  public.journal_entries, public.journal_lines, public.audit_log,
  public.live_lines, public.account_balances, public.person_balances, public.ledger
  to authenticated;

-- Column grants: an account's type and person rules cannot change after creation.
grant insert (name), update (name, active) on public.sections to authenticated;
grant insert (name, kinds, phone), update (name, kinds, phone, active) on public.people to authenticated;
grant insert (code, name, type, is_money), update (name, active) on public.accounts to authenticated;

grant execute on function public.my_role(), public.post_entry(uuid, date, uuid, text, jsonb),
  public.reverse_entry(uuid, text) to authenticated;

create policy read_profiles on public.profiles for select to authenticated
  using (user_id = auth.uid() or public.my_role() is not null);
create policy read_sections on public.sections for select to authenticated using (public.my_role() is not null);
create policy read_people on public.people for select to authenticated using (public.my_role() is not null);
create policy read_accounts on public.accounts for select to authenticated using (public.my_role() is not null);
create policy read_entries on public.journal_entries for select to authenticated using (public.my_role() is not null);
create policy read_lines on public.journal_lines for select to authenticated using (public.my_role() is not null);
create policy read_audit on public.audit_log for select to authenticated using (public.my_role() = 'owner');

create policy owner_add_sections on public.sections for insert to authenticated
  with check (public.my_role() = 'owner');
create policy owner_edit_sections on public.sections for update to authenticated
  using (public.my_role() = 'owner') with check (public.my_role() = 'owner');
create policy owner_add_accounts on public.accounts for insert to authenticated
  with check (public.my_role() = 'owner');
create policy owner_edit_accounts on public.accounts for update to authenticated
  using (public.my_role() = 'owner') with check (public.my_role() = 'owner');
create policy staff_add_people on public.people for insert to authenticated
  with check (public.my_role() is not null);
create policy staff_edit_people on public.people for update to authenticated
  using (public.my_role() is not null) with check (public.my_role() is not null);

-- Starting data ---------------------------------------------------------------

insert into public.sections (name) values ('Section 1'), ('Section 2');

insert into public.accounts (code, name, type, is_money, requires_person, person_kind) values
  ('1000', 'Cash in Hand', 'asset', true, false, null),
  ('1010', 'Bank', 'asset', true, false, null),
  ('1020', 'bKash', 'asset', true, false, null),
  ('1100', 'Staff Advance', 'asset', false, true, 'staff'),
  ('1200', 'Loan Given', 'asset', false, true, null),
  ('1300', 'Office Equipment', 'asset', false, false, null),
  ('2000', 'Supplier Due', 'liability', false, true, 'supplier'),
  ('2100', 'Loan Taken', 'liability', false, true, null),
  ('3000', 'Partner Investment', 'equity', false, true, 'partner'),
  ('3100', 'Partner Withdrawal', 'equity', false, true, 'partner'),
  ('4000', 'Sales', 'income', false, false, null),
  ('4100', 'Other Income', 'income', false, false, null),
  ('5000', 'Goods Purchase for Resale', 'expense', false, false, null),
  ('5100', 'Office Purchase', 'expense', false, false, null),
  ('5200', 'Tea and Refreshment', 'expense', false, false, null),
  ('5210', 'Tissue and Stationery', 'expense', false, false, null),
  ('5290', 'Other Office Expense', 'expense', false, false, null),
  ('5300', 'Rent', 'expense', false, false, null),
  ('5310', 'Electricity Bill', 'expense', false, false, null),
  ('5320', 'Internet Bill', 'expense', false, false, null),
  ('5400', 'Staff Salary', 'expense', false, true, 'staff'),
  ('5410', 'Director Remuneration', 'expense', false, true, 'director'),
  ('5420', 'Festival Bonus', 'expense', false, true, null),
  ('5430', 'Incentive', 'expense', false, true, null),
  ('5500', 'Meal Expense', 'expense', false, false, null),
  ('5600', 'Transport', 'expense', false, false, null);
