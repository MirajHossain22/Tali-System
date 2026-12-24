-- Meals, product costing and what a staff login can see.

-- Meals ---------------------------------------------------------------------------------------
-- Bazar is an ordinary expense on account 5500. People pay deposits into 2400.
-- Settling a month charges each deposit: (bazar - company share) / all meals x own meals.

insert into public.accounts (code, name, type, requires_person) values ('2400', 'Meal Deposit', 'liability', true);

create table public.meal_days (
  meal_date date not null,
  section_id uuid not null references public.sections (id),
  person_id uuid not null references public.people (id),
  meals numeric(4, 1) not null check (meals >= 0),
  saved_by uuid not null references auth.users (id),
  primary key (section_id, meal_date, person_id)
);

create table public.meal_settlements (
  entry_id uuid primary key references public.journal_entries (id),
  section_id uuid not null references public.sections (id),
  month date not null check (extract(day from month) = 1),
  cost bigint not null,
  company_paid bigint not null check (company_paid >= 0),
  meals numeric not null check (meals > 0)
);
create trigger meal_settlements_locked before update or delete on public.meal_settlements
  for each row execute function public.forbid_change();
create trigger meal_settlements_no_truncate before truncate on public.meal_settlements
  for each statement execute function public.forbid_change();

create view public.live_meal_settlements with (security_invoker = true) as
  select s.* from public.meal_settlements s
  where not exists (select 1 from public.journal_entries r where r.reverses_id = s.entry_id);

-- One row per section and month. Settlement lines are not bazar cost.
create view public.meal_months with (security_invoker = true) as
  select x.section_id, x.month, sum(x.meals) as meals, sum(x.cost)::bigint as cost,
    s.entry_id as settlement_id, s.company_paid
  from (
    select section_id, date_trunc('month', meal_date)::date as month, meals, 0::bigint as cost from public.meal_days
    union all
    select e.section_id, date_trunc('month', e.entry_date)::date, 0, l.amount
    from public.journal_entries e
    join public.journal_lines l on l.entry_id = e.id
    join public.accounts a on a.id = l.account_id
    where a.code = '5500' and e.reverses_id is null
      and not exists (select 1 from public.journal_entries r where r.reverses_id = e.id)
      and not exists (select 1 from public.meal_settlements m where m.entry_id = e.id)
  ) x
  left join public.live_meal_settlements s on s.section_id = x.section_id and s.month = x.month
  group by x.section_id, x.month, s.entry_id, s.company_paid;

-- charged is null until the month is settled.
create view public.meal_month_people with (security_invoker = true) as
  select d.section_id, d.month, d.person_id, d.meals,
    case when s.entry_id is not null then coalesce(
      (select l.amount from public.journal_lines l where l.entry_id = s.entry_id and l.person_id = d.person_id), 0) end as charged
  from (
    select section_id, date_trunc('month', meal_date)::date as month, person_id, sum(meals) as meals
    from public.meal_days group by 1, 2, 3
  ) d
  left join public.live_meal_settlements s on s.section_id = d.section_id and s.month = d.month
  where d.meals > 0;

create function public.lock_meal_month(p_section_id uuid, p_date date) returns void
language sql set search_path = '' as $$
  select pg_advisory_xact_lock(hashtextextended('meals:' || p_section_id || to_char(p_date, 'YYYY-MM'), 0))
$$;

create function public.save_meals(
  p_date date,
  p_section_id uuid,
  p_rows jsonb -- [{ "person_id": uuid, "meals": number }]
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if public.my_role() is null then
    raise exception 'You do not have permission to record meals' using errcode = '42501';
  end if;
  if p_date is null or p_date > (now() at time zone 'Asia/Dhaka')::date then
    raise exception 'Date cannot be in the future';
  end if;
  if not exists (select 1 from public.sections where id = p_section_id and active) then
    raise exception 'Choose an active section';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or exists (
    select 1 from jsonb_to_recordset(p_rows) as x (person_id uuid, meals numeric)
    where x.person_id is null or x.meals is null or x.meals not between 0 and 99 or x.meals <> round(x.meals, 1)
  ) then
    raise exception 'Meals must be numbers such as 1, 2 or 0.5';
  end if;
  perform public.lock_meal_month(p_section_id, p_date);
  if exists (
    select 1 from public.live_meal_settlements
    where section_id = p_section_id and month = date_trunc('month', p_date)::date
  ) then
    raise exception 'Meals for this month are settled. Cancel the settlement first.';
  end if;

  -- Changing a saved count is logged, because it changes what people pay.
  insert into public.audit_log (table_name, row_id, action, old_row, new_row, changed_by)
    select 'meal_days', d.meal_date || ' ' || d.person_id, 'UPDATE', to_jsonb(d), to_jsonb(d) || jsonb_build_object('meals', x.meals), auth.uid()
    from public.meal_days d
    join jsonb_to_recordset(p_rows) as x (person_id uuid, meals numeric) on x.person_id = d.person_id
    where d.section_id = p_section_id and d.meal_date = p_date and d.meals <> x.meals;
  insert into public.meal_days (meal_date, section_id, person_id, meals, saved_by)
    select p_date, p_section_id, x.person_id, x.meals, auth.uid()
    from jsonb_to_recordset(p_rows) as x (person_id uuid, meals numeric)
    on conflict (section_id, meal_date, person_id) do update set meals = excluded.meals, saved_by = excluded.saved_by
      where meal_days.meals <> excluded.meals;
end $$;

create function public.settle_meals(
  p_request_id uuid,
  p_section_id uuid,
  p_month date,
  p_company_paid bigint -- the part of the bazar the company pays; 0 when people pay all of it
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_found record;
  v_month public.meal_months;
  v_share bigint;
  v_entry uuid;
begin
  if public.my_role() is null then
    raise exception 'You do not have permission to settle meals' using errcode = '42501';
  end if;
  if p_request_id is null or p_month is null or extract(day from p_month) <> 1 then
    raise exception 'Choose a month';
  end if;
  perform public.lock_meal_month(p_section_id, p_month);

  select e.created_by, s.* into v_found
    from public.journal_entries e left join public.meal_settlements s on s.entry_id = e.id
    where e.request_id = p_request_id;
  if found then
    if v_found.created_by = auth.uid() and v_found.section_id = p_section_id and v_found.month = p_month
      and v_found.company_paid = p_company_paid then
      return v_found.entry_id;
    end if;
    raise exception 'This request was already used for a different entry';
  end if;

  if (p_month + interval '1 month')::date > (now() at time zone 'Asia/Dhaka')::date then
    raise exception 'Settle the meals after the month has ended';
  end if;
  select * into v_month from public.meal_months where section_id = p_section_id and month = p_month;
  if v_month.settlement_id is not null then raise exception 'Meals for this month are already settled'; end if;
  if coalesce(v_month.meals, 0) = 0 then raise exception 'No meals are recorded for this month'; end if;
  if v_month.cost <= 0 then raise exception 'No meal expense is recorded for this month'; end if;
  if p_company_paid is null or p_company_paid < 0 or p_company_paid >= v_month.cost then
    raise exception 'The company share must be less than the meal expense';
  end if;
  v_share := v_month.cost - p_company_paid;

  -- Written directly, not through post_entry: someone who left during the month is still charged.
  insert into public.journal_entries (request_id, entry_date, section_id, memo, created_by)
    values (p_request_id, (p_month + interval '1 month')::date - 1, p_section_id,
      'Meal settlement ' || to_char(p_month, 'YYYY-MM'), auth.uid())
    returning id into v_entry;
  -- Whole paisa each; the paisa lost to rounding go to the largest fractions, so the charges add up exactly.
  insert into public.journal_lines (entry_id, account_id, person_id, amount)
    select v_entry, (select id from public.accounts where code = '2400'), c.person_id, c.charge
    from (
      select person_id, (floor(exact) + case when row_number() over (order by exact - floor(exact) desc, person_id)
          <= v_share - sum(floor(exact)) over () then 1 else 0 end)::bigint as charge
      from (
        select person_id, trunc(v_share * meals / v_month.meals, 12) as exact
        from public.meal_month_people where section_id = p_section_id and month = p_month
      ) as shares
    ) as c where c.charge > 0;
  insert into public.journal_lines (entry_id, account_id, amount)
    values (v_entry, (select id from public.accounts where code = '5500'), -v_share);
  insert into public.meal_settlements (entry_id, section_id, month, cost, company_paid, meals)
    values (v_entry, p_section_id, p_month, v_month.cost, p_company_paid, v_month.meals);
  return v_entry;
end $$;

-- After a month is settled its bazar cost cannot change, or the charges would be wrong.
create function public.check_meal_cost() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_entry public.journal_entries;
begin
  if new.account_id <> (select id from public.accounts where code = '5500') then return null; end if;
  -- A cancellation changes the month of the entry it cancels.
  select o.* into v_entry from public.journal_entries e
    join public.journal_entries o on o.id = coalesce(e.reverses_id, e.id) where e.id = new.entry_id;
  if exists (select 1 from public.meal_settlements where entry_id = v_entry.id) then return null; end if;
  perform public.lock_meal_month(v_entry.section_id, v_entry.entry_date);
  if exists (
    select 1 from public.live_meal_settlements
    where section_id = v_entry.section_id and month = date_trunc('month', v_entry.entry_date)::date
  ) then
    raise exception 'Meals for that month are settled. Cancel the settlement first.';
  end if;
  return null;
end $$;

create constraint trigger journal_lines_meal_cost after insert on public.journal_lines
  deferrable initially deferred for each row execute function public.check_meal_cost();

-- Product costing: a calculation, not a money entry. -------------------------------------------

create table public.product_costings (
  id uuid primary key default gen_random_uuid(),
  section_id uuid not null references public.sections (id),
  costing_date date not null,
  product text not null check (btrim(product) <> ''),
  quantity numeric(12, 3) not null check (quantity > 0),
  purchase bigint not null check (purchase >= 0),
  transport bigint not null default 0 check (transport >= 0),
  labour bigint not null default 0 check (labour >= 0),
  packaging bigint not null default 0 check (packaging >= 0),
  overhead bigint not null default 0 check (overhead >= 0),
  selling_price bigint check (selling_price > 0), -- for one unit
  total_cost bigint not null generated always as (purchase + transport + labour + packaging + overhead) stored,
  unit_cost bigint not null generated always as
    (round((purchase + transport + labour + packaging + overhead) / quantity)::bigint) stored,
  active boolean not null default true,
  created_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  check (purchase + transport + labour + packaging + overhead > 0)
);
create trigger product_costings_audit after insert or update on public.product_costings
  for each row execute function public.write_audit();

-- Staff see their own salary and meals, and nothing else. ----------------------------------------

create function public.my_summary() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'name', p.name,
    'advance', coalesce((select sum(l.amount) from public.live_lines l join public.accounts a on a.id = l.account_id
      where a.code = '1100' and l.person_id = p.id), 0),
    'meal_deposit', coalesce((select -sum(l.amount) from public.live_lines l join public.accounts a on a.id = l.account_id
      where a.code = '2400' and l.person_id = p.id), 0),
    'salary', coalesce((select jsonb_agg(jsonb_build_object('month', s.month, 'section', c.name, 'basic', s.basic,
        'bonus', s.bonus, 'incentive', s.incentive, 'advance', s.advance, 'net', s.net, 'unpaid', s.unpaid)
        order by s.month desc, c.name)
      from public.salary_list s join public.sections c on c.id = s.section_id where s.person_id = p.id), '[]'::jsonb),
    'meals', coalesce((select jsonb_agg(jsonb_build_object('month', m.month, 'section', c.name, 'meals', m.meals,
        'charged', m.charged) order by m.month desc, c.name)
      from public.meal_month_people m join public.sections c on c.id = m.section_id where m.person_id = p.id), '[]'::jsonb))
  from public.profiles u join public.people p on p.id = u.person_id
  where u.user_id = auth.uid() and u.active
$$;

-- Access ------------------------------------------------------------------------------------------

alter table public.meal_days enable row level security;
alter table public.meal_settlements enable row level security;
alter table public.product_costings enable row level security;
revoke all on public.meal_days, public.meal_settlements, public.live_meal_settlements, public.meal_months,
  public.meal_month_people, public.product_costings from anon, authenticated;
grant select on public.meal_days, public.meal_settlements, public.live_meal_settlements, public.meal_months,
  public.meal_month_people, public.product_costings to authenticated;
grant insert (id, section_id, costing_date, product, quantity, purchase, transport, labour, packaging, overhead, selling_price),
  update (active) on public.product_costings to authenticated;

create policy read_meals on public.meal_days for select to authenticated using (public.my_role() is not null);
create policy read_settlements on public.meal_settlements for select to authenticated using (public.my_role() is not null);
create policy read_costings on public.product_costings for select to authenticated using (public.my_role() is not null);
create policy add_costings on public.product_costings for insert to authenticated with check (public.my_role() is not null);
create policy edit_costings on public.product_costings for update to authenticated
  using (public.my_role() is not null) with check (public.my_role() is not null);

revoke execute on function public.lock_meal_month(uuid, date), public.save_meals(date, uuid, jsonb),
  public.settle_meals(uuid, uuid, date, bigint), public.check_meal_cost(), public.my_summary()
  from public, anon, authenticated;
grant execute on function public.save_meals(date, uuid, jsonb), public.settle_meals(uuid, uuid, date, bigint),
  public.my_summary() to authenticated;
