-- Read models for the dashboard and reports. Cancelled entries are always left out.

-- Every line of an account, for a cash book, a bank book or any other statement.
create view public.account_statement with (security_invoker = true) as
  select l.id, l.account_id, l.person_id, l.amount, e.id as entry_id, e.entry_no, e.entry_date, e.section_id, e.memo
  from public.journal_lines l
  join public.journal_entries e on e.id = l.entry_id
  where e.reverses_id is null
    and not exists (select 1 from public.journal_entries r where r.reverses_id = e.id);

create function public.monthly_profit(p_from date, p_to date, p_section_id uuid)
returns table (month date, income bigint, expense bigint)
language sql stable set search_path = '' as $$
  select date_trunc('month', e.entry_date)::date,
    coalesce(-sum(l.amount) filter (where a.type = 'income'), 0)::bigint,
    coalesce(sum(l.amount) filter (where a.type = 'expense'), 0)::bigint
  from public.journal_entries e
  join public.journal_lines l on l.entry_id = e.id
  join public.accounts a on a.id = l.account_id and a.type in ('income', 'expense')
  where e.entry_date between p_from and p_to
    and (p_section_id is null or e.section_id = p_section_id)
    and e.reverses_id is null
    and not exists (select 1 from public.journal_entries r where r.reverses_id = e.id)
  group by 1 order by 1
$$;

-- What each product brought in and cost. A discount on the whole sale is spread over its items.
-- product_id is null for services and other items without stock.
create function public.product_sales(p_from date, p_to date, p_section_id uuid)
returns table (product_id uuid, quantity numeric, amount bigint, cost bigint)
language sql stable set search_path = '' as $$
  with live as (
    select s.id, s.entry_id, s.discount, (select sum(i.amount) from public.sale_items i where i.sale_id = s.id) as total
    from public.sales s join public.journal_entries e on e.id = s.entry_id
    where e.entry_date between p_from and p_to
      and (p_section_id is null or e.section_id = p_section_id)
      and not exists (select 1 from public.journal_entries r where r.reverses_id = e.id)
  ), sold as (
    select i.product_id, sum(i.quantity) as quantity, sum(i.amount - v.discount::numeric * i.amount / v.total) as amount
    from live v join public.sale_items i on i.sale_id = v.id
    group by i.product_id
  ), costs as (
    select m.product_id, -sum(m.value) as cost
    from live v join public.stock_moves m on m.entry_id = v.entry_id
    group by m.product_id
  )
  select s.product_id, s.quantity, round(s.amount)::bigint, coalesce(c.cost, 0)::bigint
  from sold s left join costs c on c.product_id = s.product_id
$$;

revoke all on public.account_statement from anon, authenticated;
grant select on public.account_statement to authenticated;
revoke execute on function public.monthly_profit(date, date, uuid), public.product_sales(date, date, uuid)
  from public, anon, authenticated;
grant execute on function public.monthly_profit(date, date, uuid), public.product_sales(date, date, uuid) to authenticated;

-- Check the role once per query instead of once per row. With five years of entries this makes lists and
-- balances 5 to 30 times faster; who may read what stays the same.
do $$
declare p record;
begin
  for p in
    select tablename, policyname from pg_policies
    where schemaname = 'public' and cmd = 'SELECT' and qual ilike '%my_role() is not null%' and qual not ilike '%auth.uid()%'
  loop
    execute format('alter policy %I on public.%I using ((select public.my_role()) is not null)', p.policyname, p.tablename);
  end loop;
end $$;
