-- Products and stock.
-- Goods for resale stay an asset (1400) until they are sold or lost. Their cost is the average cost in the section.
-- Every stock movement belongs to an ordinary entry, so cancelling the entry also cancels the movement.

insert into public.accounts (code, name, type) values
  ('1400', 'Stock of Goods', 'asset'),
  ('5010', 'Cost of Goods Sold', 'expense'),
  ('5020', 'Stock Loss or Gain', 'expense');

create table public.products (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  unit text not null default 'pcs' check (btrim(unit) <> ''),
  sale_price bigint check (sale_price > 0),        -- the usual price of one; a sale can use another
  low_stock numeric(12, 3) check (low_stock >= 0), -- warn when a section has this much or less
  active boolean not null default true
);
create unique index products_name_key on public.products (lower(btrim(name)));
create trigger products_audit after insert or update on public.products
  for each row execute function public.write_audit();

create table public.stock_moves (
  entry_id uuid not null references public.journal_entries (id),
  product_id uuid not null references public.products (id),
  quantity numeric(14, 3) not null check (quantity <> 0), -- + came in, - went out
  value bigint not null,                                  -- cost in paisa, with the same sign
  primary key (entry_id, product_id),
  check (value * sign(quantity) >= 0)
);
create index stock_moves_product on public.stock_moves (product_id);
create trigger stock_moves_locked before update or delete on public.stock_moves
  for each row execute function public.forbid_change();
create trigger stock_moves_no_truncate before truncate on public.stock_moves
  for each statement execute function public.forbid_change();

create table public.stock_counts (
  entry_id uuid primary key references public.journal_entries (id),
  request_hash text not null -- recognises a retry of the same request
);
create trigger stock_counts_locked before update or delete on public.stock_counts
  for each row execute function public.forbid_change();

alter table public.bill_items add column product_id uuid references public.products (id);
create index bill_items_product on public.bill_items (product_id, id) where product_id is not null;
-- "7 pieces for 100 taka" has no exact price for one, so an item can also be entered by its total.
alter table public.bill_items alter column amount drop expression;

-- Read models ---------------------------------------------------------------------

create view public.live_stock_moves with (security_invoker = true) as
  select m.entry_id, m.product_id, m.quantity, m.value, e.section_id, e.entry_date, e.entry_no, e.memo
  from public.stock_moves m
  join public.journal_entries e on e.id = m.entry_id
  where not exists (select 1 from public.journal_entries r where r.reverses_id = e.id);

create view public.product_stock with (security_invoker = true) as
  select section_id, product_id, sum(quantity) as quantity, sum(value)::bigint as value
  from public.live_stock_moves
  group by section_id, product_id;

-- As in 0003, and each item now also tells its product.
create or replace view public.bill_list with (security_invoker = true) as
  select b.id, b.entry_id, e.entry_no, e.entry_date as bill_date, e.section_id, b.supplier_id, b.bill_ref, b.due_date,
    i.total,
    p.paid,
    case when c.cancelled then 0 else i.total - p.paid end as remaining,
    c.cancelled,
    i.items,
    p.payments
  from public.bills b
  join public.journal_entries e on e.id = b.entry_id
  cross join lateral (
    select exists (select 1 from public.journal_entries r where r.reverses_id = b.entry_id) as cancelled
  ) c
  cross join lateral (
    select sum(x.amount)::bigint as total,
      jsonb_agg(jsonb_build_object('account_id', x.account_id, 'product_id', x.product_id, 'description', x.description,
        'quantity', x.quantity, 'unit_price', x.unit_price, 'amount', x.amount) order by x.id) as items
    from public.bill_items x where x.bill_id = b.id
  ) i
  cross join lateral (
    -- The credit line is the cash or bank account the money left. Cancelled payments do not count.
    select coalesce(-sum(l.amount), 0)::bigint as paid,
      coalesce(jsonb_agg(jsonb_build_object('entry_id', pe.id, 'entry_no', pe.entry_no, 'entry_date', pe.entry_date,
        'account_id', l.account_id, 'amount', -l.amount) order by pe.entry_no), '[]'::jsonb) as payments
    from public.bill_payments bp
    join public.journal_entries pe on pe.id = bp.entry_id
    join public.journal_lines l on l.entry_id = pe.id and l.amount < 0
    where bp.bill_id = b.id
      and not exists (select 1 from public.journal_entries r where r.reverses_id = pe.id)
  ) p;

-- Rules -----------------------------------------------------------------------------

-- One stock change at a time in a section, so two sales cannot take the same goods.
create function public.lock_stock(p_section_id uuid) returns void
language sql set search_path = '' as $$
  select pg_advisory_xact_lock(hashtextextended('stock:' || p_section_id, 0))
$$;

-- Stock and its value never go below zero. This also covers an entry that is cancelled later.
create function public.check_stock() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_entry uuid;
  v_product uuid;
  v_section uuid;
  v_name text;
begin
  if tg_table_name = 'stock_moves' then
    v_entry := new.entry_id;
    v_product := new.product_id;
  else
    v_entry := new.reverses_id;
    if not exists (select 1 from public.stock_moves where entry_id = v_entry) then return null; end if;
  end if;
  select section_id into v_section from public.journal_entries where id = v_entry;
  perform public.lock_stock(v_section);
  select p.name into v_name
    from public.stock_moves m
    join public.products p on p.id = m.product_id
    cross join lateral (
      select coalesce(sum(l.quantity), 0) as quantity, coalesce(sum(l.value), 0) as value
      from public.live_stock_moves l where l.product_id = m.product_id and l.section_id = v_section
    ) s
    where m.entry_id = v_entry and (v_product is null or m.product_id = v_product)
      and (s.quantity < 0 or s.value < 0 or (s.quantity = 0 and s.value <> 0))
    limit 1;
  if found then
    raise exception 'Some of the "%" on this entry is already sold or used. Enter the corrected record first, or cancel the later ones.', v_name;
  end if;
  return null;
end $$;

create constraint trigger stock_moves_not_negative after insert on public.stock_moves
  deferrable initially deferred for each row execute function public.check_stock();
create constraint trigger journal_entries_stock_cancel after insert on public.journal_entries
  deferrable initially deferred for each row when (new.reverses_id is not null)
  execute function public.check_stock();

-- The stock account changes only together with a stock movement.
create function public.check_stock_value() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.account_id <> (select id from public.accounts where code = '1400')
    or exists (select 1 from public.journal_entries where id = new.entry_id and reverses_id is not null)
  then
    return null;
  end if;
  if (select sum(amount) from public.journal_lines where entry_id = new.entry_id and account_id = new.account_id)
    <> (select coalesce(sum(value), 0) from public.stock_moves where entry_id = new.entry_id)
  then
    raise exception 'Stock changes only through a bill, a sale or a stock count';
  end if;
  return null;
end $$;

create constraint trigger journal_lines_stock_value after insert on public.journal_lines
  deferrable initially deferred for each row execute function public.check_stock_value();

create function public.check_product_retired() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.product_stock where product_id = new.id and quantity <> 0) then
    raise exception 'There is still stock of "%". Sell it or count it as zero first.', new.name;
  end if;
  return new;
end $$;
create trigger products_retired before update on public.products
  for each row when (old.active and not new.active) execute function public.check_product_retired();

-- As in 0002, except that opening stock (1400) is limited per product, by record_stock_count().
create or replace function public.check_opening_balance() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_opening uuid := (select id from public.accounts where code = '3900');
  v_stock uuid := (select id from public.accounts where code = '1400');
begin
  -- Cancelling an opening balance is always allowed.
  if not exists (
    select 1 from new_lines n join public.journal_entries e on e.id = n.entry_id
    where n.account_id = v_opening and e.reverses_id is null
  ) then
    return null;
  end if;

  if exists (
    select 1 from new_lines n join public.accounts a on a.id = n.account_id
    where a.type in ('income', 'expense')
  ) then
    raise exception 'Income and expenses cannot have an opening balance';
  end if;

  -- One at a time, so two people cannot enter the same opening balance together.
  perform pg_advisory_xact_lock(hashtextextended('opening_balance', 0));
  if exists (
    select 1
    from new_lines n
    join public.journal_entries e on e.id = n.entry_id
    join public.journal_lines l
      on l.account_id = n.account_id and l.person_id is not distinct from n.person_id and l.entry_id <> n.entry_id
    join public.journal_entries o on o.id = l.entry_id and o.section_id = e.section_id
    where n.account_id not in (v_opening, v_stock)
      and o.reverses_id is null
      and exists (select 1 from public.journal_lines x where x.entry_id = o.id and x.account_id = v_opening)
      and not exists (select 1 from public.journal_entries r where r.reverses_id = o.id)
  ) then
    raise exception 'This opening balance is already entered for this section. Cancel the old one first.';
  end if;
  return null;
end $$;

-- Buying: as in 0003, and an item can now be a product that goes into stock. -----------------

create or replace function public.create_bill(
  p_request_id uuid,
  p_bill_date date,
  p_section_id uuid,
  p_supplier_id uuid,
  p_bill_ref text,
  p_due_date date,
  p_items jsonb, -- [{ "product_id": uuid } or { "account_id": uuid, "description": text },
                 --   each with "quantity": number and either "unit_price": paisa or "amount": paisa for the whole item]
  p_paid bigint, -- paid on the bill date; 0 when all of it is due
  p_money_account_id uuid
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_ref text := nullif(btrim(coalesce(p_bill_ref, '')), '');
  v_hash text := md5(jsonb_build_array(p_bill_date, p_section_id, p_supplier_id, p_bill_ref, p_due_date,
    p_items, p_paid, p_money_account_id)::text);
  v_stock uuid := (select id from public.accounts where code = '1400');
  v_items jsonb;
  v_found record;
  v_total numeric;
  v_lines jsonb;
  v_memo text;
  v_entry uuid;
  v_bill uuid;
begin
  if public.my_role() is null then
    raise exception 'You do not have permission to record bills' using errcode = '42501';
  end if;
  if p_request_id is null or p_bill_date is null or p_supplier_id is null then
    raise exception 'Date and supplier are required';
  end if;

  -- A retry of the same request returns the first bill.
  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text, 0));
  select e.created_by, b.id, b.request_hash into v_found
    from public.journal_entries e left join public.bills b on b.entry_id = e.id
    where e.request_id = p_request_id;
  if found then
    if v_found.created_by = auth.uid() and v_found.request_hash = v_hash then return v_found.id; end if;
    raise exception 'This request was already used for a different entry';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'A bill needs at least one item';
  end if;
  if jsonb_array_length(p_items) not between 1 and 100 then
    raise exception 'A bill needs between 1 and 100 items';
  end if;
  -- A product always goes to the stock account, under its own name.
  select jsonb_agg(i.item
      || case when i.item ->> 'product_id' is null then '{}' else jsonb_build_object('account_id', v_stock, 'description', p.name) end
      || case when x.amount is null then jsonb_build_object('amount', round(x.quantity * x.unit_price))
           else jsonb_build_object('unit_price', greatest(round(x.amount / nullif(x.quantity, 0)), 1)) end order by i.n)
    into v_items
    from jsonb_array_elements(p_items) with ordinality as i (item, n)
    cross join lateral jsonb_to_record(i.item) as x (quantity numeric, unit_price numeric, amount numeric)
    left join public.products p on p.id = (i.item ->> 'product_id')::uuid and p.active;
  if exists (
    select 1 from jsonb_to_recordset(v_items) as x (product_id uuid, description text)
    where x.product_id is not null and x.description is null
  ) then
    raise exception 'Choose an active product';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(v_items) as x (description text, quantity numeric, unit_price numeric, amount numeric)
    where btrim(coalesce(x.description, '')) = ''
      or x.quantity is null or x.quantity <= 0 or x.quantity <> round(x.quantity, 3)
      or x.unit_price is null or x.unit_price <= 0 or x.unit_price <> trunc(x.unit_price)
      or x.amount is null or x.amount < 1 or x.amount <> trunc(x.amount)
  ) then
    raise exception 'Every item needs a name, a quantity (up to 3 decimals) and a price';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(v_items) as x (product_id uuid, account_id uuid)
    left join public.accounts a on a.id = x.account_id
    where x.product_id is null and (a.id is null or a.requires_person or not (a.type = 'expense' or a.code = '1300'))
  ) then
    raise exception 'Every item needs a purchase, expense or equipment category';
  end if;
  if p_due_date < p_bill_date then
    raise exception 'The due date cannot be before the bill date';
  end if;

  select sum(x.amount) into v_total from jsonb_to_recordset(v_items) as x (amount numeric);
  if coalesce(p_paid, 0) not between 0 and v_total then
    raise exception 'The amount paid is more than the bill';
  end if;

  -- The stock lock always comes before the supplier's, here and when a bill is cancelled.
  if exists (select 1 from jsonb_to_recordset(v_items) as x (product_id uuid) where x.product_id is not null) then
    perform public.lock_stock(p_section_id);
  end if;
  perform pg_advisory_xact_lock(hashtextextended('supplier:' || p_supplier_id, 0));
  if exists (
    select 1 from public.bill_list
    where supplier_id = p_supplier_id and lower(bill_ref) = lower(v_ref) and not cancelled
  ) then
    raise exception 'Bill number % from this supplier is already recorded', v_ref;
  end if;

  select jsonb_agg(line) into v_lines from (
    select jsonb_build_object('account_id', x.account_id, 'person_id', null, 'amount', sum(x.amount)) as line
    from jsonb_to_recordset(v_items) as x (account_id uuid, amount numeric)
    group by x.account_id
    union all
    select jsonb_build_object('account_id', (select id from public.accounts where code = '2000'),
      'person_id', p_supplier_id, 'amount', -v_total)
  ) as lines;
  select left(concat('Bill', ' ' || v_ref, ': ', string_agg(btrim(i.item ->> 'description'), ', ' order by i.n)), 200)
    into v_memo from jsonb_array_elements(v_items) with ordinality as i (item, n);

  v_entry := public.post_entry(p_request_id, p_bill_date, p_section_id, v_memo, v_lines);
  insert into public.bills (entry_id, supplier_id, bill_ref, due_date, request_hash)
    values (v_entry, p_supplier_id, v_ref, p_due_date, v_hash) returning id into v_bill;
  insert into public.bill_items (bill_id, account_id, product_id, description, quantity, unit_price, amount)
    select v_bill, (i.item ->> 'account_id')::uuid, (i.item ->> 'product_id')::uuid, btrim(i.item ->> 'description'),
      (i.item ->> 'quantity')::numeric, (i.item ->> 'unit_price')::numeric::bigint, (i.item ->> 'amount')::numeric::bigint
    from jsonb_array_elements(v_items) with ordinality as i (item, n) order by i.n;
  insert into public.stock_moves (entry_id, product_id, quantity, value)
    select v_entry, i.product_id, sum(i.quantity), sum(i.amount)
    from public.bill_items i where i.bill_id = v_bill and i.product_id is not null group by i.product_id;

  if p_paid > 0 then
    perform public.pay_bill(gen_random_uuid(), v_bill, p_bill_date, p_money_account_id, p_paid);
  end if;
  return v_bill;
end $$;

-- Opening stock and counting -----------------------------------------------------------------

create function public.record_stock_count(
  p_request_id uuid,
  p_section_id uuid,
  p_count_date date,
  p_opening boolean, -- true: goods the company already had when it started using Tali; they are added
  p_note text,       -- why, for example "damaged"; may be empty
  p_rows jsonb       -- [{ "product_id": uuid, "quantity": number, "unit_cost": paisa|null }]
) returns uuid       -- null when the count agrees with the books
language plpgsql security definer set search_path = '' as $$
declare
  v_hash text := md5(jsonb_build_array(p_section_id, p_count_date, p_opening, p_note, p_rows)::text);
  v_contra text := case when p_opening then '3900' else '5020' end;
  v_found record;
  v_row record;
  v_diff numeric;
  v_value bigint;
  v_moves jsonb := '[]';
  v_changes text[] := '{}';
  v_gain bigint := 0;
  v_loss bigint := 0;
  v_entry uuid;
begin
  if public.my_role() is null then
    raise exception 'You do not have permission to change stock' using errcode = '42501';
  end if;
  if p_request_id is null or p_count_date is null or p_opening is null then
    raise exception 'Choose a date';
  end if;

  -- A retry of the same request returns the first result.
  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text, 0));
  select e.id, e.created_by, c.request_hash into v_found
    from public.journal_entries e left join public.stock_counts c on c.entry_id = e.id
    where e.request_id = p_request_id;
  if found then
    if v_found.created_by = auth.uid() and v_found.request_hash = v_hash then return v_found.id; end if;
    raise exception 'This request was already used for a different entry';
  end if;

  if p_count_date > (now() at time zone 'Asia/Dhaka')::date then
    raise exception 'Date cannot be in the future';
  end if;
  if not exists (select 1 from public.sections where id = p_section_id and active) then
    raise exception 'Choose an active section';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'Enter at least one product';
  end if;
  if jsonb_array_length(p_rows) not between 1 and 1000 then
    raise exception 'Enter between 1 and 1000 products';
  end if;
  if (select count(*) <> count(distinct x.product_id) from jsonb_to_recordset(p_rows) as x (product_id uuid)) then
    raise exception 'Enter each product once';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_rows) as x (product_id uuid, quantity numeric, unit_cost numeric)
    left join public.products p on p.id = x.product_id and p.active
    where p.id is null or x.quantity is null or x.quantity < 0 or x.quantity <> round(x.quantity, 3)
      or x.unit_cost <= 0 or x.unit_cost <> trunc(x.unit_cost)
  ) then
    raise exception 'Every row needs an active product, a quantity of zero or more, and a cost in whole paisa';
  end if;

  perform public.lock_stock(p_section_id);
  for v_row in
    select x.product_id, x.quantity, x.unit_cost, p.name, s.*
    from jsonb_to_recordset(p_rows) as x (product_id uuid, quantity numeric, unit_cost numeric)
    join public.products p on p.id = x.product_id
    cross join lateral (
      select coalesce(sum(m.quantity) filter (where m.entry_date <= p_count_date), 0) as booked, -- on the day of the count
        coalesce(sum(m.quantity), 0) as on_hand, coalesce(sum(m.value), 0) as on_hand_value,     -- now
        coalesce(bool_or(exists (
          select 1 from public.journal_lines l join public.accounts a on a.id = l.account_id
          where l.entry_id = m.entry_id and a.code = '3900')), false) as opened
      from public.live_stock_moves m where m.product_id = x.product_id and m.section_id = p_section_id
    ) s
    order by p.name
  loop
    if p_opening and v_row.opened then
      raise exception 'Opening stock of "%" is already entered for this section. Cancel the old one first.', v_row.name;
    end if;
    v_diff := v_row.quantity - case when p_opening then 0 else v_row.booked end;
    continue when v_diff = 0;

    if v_diff < 0 then
      if v_row.on_hand + v_diff < 0 then
        raise exception 'Only % of "%" is in stock now. Check the sales entered after this date.',
          trim_scale(v_row.on_hand), v_row.name;
      end if;
      v_value := public.stock_cost(-v_diff, v_row.on_hand, v_row.on_hand_value::bigint);
      v_loss := v_loss + v_value;
      v_value := -v_value;
    else
      if v_row.unit_cost is null and (p_opening or v_row.on_hand <= 0) then
        raise exception 'Enter what one "%" costs', v_row.name;
      end if;
      v_value := round(v_diff * coalesce(v_row.unit_cost, v_row.on_hand_value / v_row.on_hand));
      v_gain := v_gain + v_value;
    end if;
    v_moves := v_moves || jsonb_build_object('product_id', v_row.product_id, 'quantity', v_diff, 'value', v_value);
    v_changes := v_changes || concat(v_row.name, case when v_diff > 0 then ' +' else ' ' end, trim_scale(v_diff));
  end loop;
  if v_moves = '[]' then return null; end if;
  if v_gain + v_loss = 0 then raise exception 'This change is worth less than one paisa'; end if;

  -- Written directly, because gains and losses of one count both use the same two accounts.
  insert into public.journal_entries (request_id, entry_date, section_id, memo, created_by)
    values (p_request_id, p_count_date, p_section_id,
      left(concat(case when p_opening then 'Opening stock' else 'Stock count' end,
        ' (' || nullif(btrim(p_note), '') || ')', ': ', array_to_string(v_changes, ', ')), 300), auth.uid())
    returning id into v_entry;
  insert into public.journal_lines (entry_id, account_id, amount)
    select v_entry, a.id, x.amount
    from (values ('1400', v_gain), (v_contra, -v_gain), (v_contra, v_loss), ('1400', -v_loss)) as x (code, amount)
    join public.accounts a on a.code = x.code
    where x.amount <> 0;
  insert into public.stock_moves (entry_id, product_id, quantity, value)
    select v_entry, x.product_id, x.quantity, x.value
    from jsonb_to_recordset(v_moves) as x (product_id uuid, quantity numeric, value bigint);
  insert into public.stock_counts (entry_id, request_hash) values (v_entry, v_hash);
  return v_entry;
end $$;

-- The cost of goods that leave, at average cost. Taking all of the stock takes all of its value.
create function public.stock_cost(p_quantity numeric, p_on_hand numeric, p_value bigint) returns bigint
language sql immutable set search_path = '' as $$
  select case when p_quantity = p_on_hand then p_value else round(p_value * p_quantity / p_on_hand)::bigint end
$$;

-- Access ------------------------------------------------------------------------------------

alter table public.products enable row level security;
alter table public.stock_moves enable row level security;
alter table public.stock_counts enable row level security;
revoke all on public.products, public.stock_moves, public.stock_counts, public.live_stock_moves, public.product_stock
  from anon, authenticated;
grant select on public.products, public.stock_moves, public.live_stock_moves, public.product_stock to authenticated;
grant insert (id, name, unit, sale_price, low_stock), update (name, unit, sale_price, low_stock, active)
  on public.products to authenticated;

create policy read_products on public.products for select to authenticated using (public.my_role() is not null);
create policy add_products on public.products for insert to authenticated with check (public.my_role() is not null);
create policy edit_products on public.products for update to authenticated
  using (public.my_role() is not null) with check (public.my_role() is not null);
create policy read_stock_moves on public.stock_moves for select to authenticated using (public.my_role() is not null);

revoke execute on function public.lock_stock(uuid), public.check_stock(), public.check_stock_value(),
  public.check_product_retired(), public.stock_cost(numeric, numeric, bigint),
  public.record_stock_count(uuid, uuid, date, boolean, text, jsonb) from public, anon, authenticated;
grant execute on function public.record_stock_count(uuid, uuid, date, boolean, text, jsonb) to authenticated;
