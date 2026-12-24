-- Sales and customers, built the same way as bills (0003).
-- A sale is an ordinary entry plus its item details. To a named customer it is due first, and money received
-- is a separate entry linked to the sale. A walk-in customer pays in full, inside the sale's own entry.

alter table public.people drop constraint people_kinds_check, add constraint people_kinds_check check (
  cardinality(kinds) > 0
  and kinds <@ array['partner', 'director', 'staff', 'supplier', 'customer', 'lender', 'other']
);
insert into public.accounts (code, name, type, requires_person, person_kind) values
  ('1500', 'Customer Due', 'asset', true, 'customer');

create table public.sales (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null unique references public.journal_entries (id),
  customer_id uuid references public.people (id), -- null: a walk-in customer
  discount bigint not null check (discount >= 0), -- on the whole sale
  due_date date,
  request_hash text not null                      -- recognises a retry of the same request
);
create index sales_customer on public.sales (customer_id) where customer_id is not null;

create table public.sale_items (
  id bigint generated always as identity primary key,
  sale_id uuid not null references public.sales (id),
  product_id uuid references public.products (id), -- null: a service, delivery or anything that is not in stock
  description text not null check (btrim(description) <> ''),
  quantity numeric(12, 3) not null check (quantity > 0),
  unit_price bigint not null check (unit_price > 0),
  amount bigint not null generated always as (round(quantity * unit_price)::bigint) stored check (amount > 0)
);
create index sale_items_sale on public.sale_items (sale_id);

create table public.sale_receipts (
  entry_id uuid primary key references public.journal_entries (id),
  sale_id uuid not null references public.sales (id)
);
create index sale_receipts_sale on public.sale_receipts (sale_id);

create trigger sales_locked before update or delete on public.sales
  for each row execute function public.forbid_change();
create trigger sale_items_locked before update or delete on public.sale_items
  for each row execute function public.forbid_change();
create trigger sale_receipts_locked before update or delete on public.sale_receipts
  for each row execute function public.forbid_change();
create trigger sales_no_truncate before truncate on public.sales
  for each statement execute function public.forbid_change();
create trigger sale_items_no_truncate before truncate on public.sale_items
  for each statement execute function public.forbid_change();
create trigger sale_receipts_no_truncate before truncate on public.sale_receipts
  for each statement execute function public.forbid_change();

-- Read model ------------------------------------------------------------------------

create view public.sale_list with (security_invoker = true) as
  select s.id, s.entry_id, e.entry_no, e.entry_date as sale_date, e.section_id, s.customer_id, s.due_date, s.discount,
    i.total - s.discount as total,
    r.received,
    case when c.cancelled then 0 else i.total - s.discount - r.received end as remaining,
    c.cancelled,
    (select coalesce(-sum(m.value), 0)::bigint from public.stock_moves m where m.entry_id = s.entry_id) as cost,
    i.items,
    r.receipts
  from public.sales s
  join public.journal_entries e on e.id = s.entry_id
  cross join lateral (
    select exists (select 1 from public.journal_entries v where v.reverses_id = s.entry_id) as cancelled
  ) c
  cross join lateral (
    select sum(x.amount)::bigint as total,
      jsonb_agg(jsonb_build_object('product_id', x.product_id, 'description', x.description,
        'quantity', x.quantity, 'unit_price', x.unit_price, 'amount', x.amount) order by x.id) as items
    from public.sale_items x where x.sale_id = s.id
  ) i
  cross join lateral (
    -- Money received inside the sale's own entry or in a linked one. Cancelled receipts do not count.
    select coalesce(sum(l.amount), 0)::bigint as received,
      coalesce(jsonb_agg(jsonb_build_object('entry_id', x.id, 'entry_no', x.entry_no, 'entry_date', x.entry_date,
        'account_id', l.account_id, 'amount', l.amount) order by x.entry_no, l.id), '[]'::jsonb) as receipts
    from (
      select e.id, e.entry_no, e.entry_date
      union all
      select o.id, o.entry_no, o.entry_date
      from public.sale_receipts sr join public.journal_entries o on o.id = sr.entry_id
      where sr.sale_id = s.id and not exists (select 1 from public.journal_entries v where v.reverses_id = o.id)
    ) x
    join public.journal_lines l on l.entry_id = x.id and l.amount > 0
    join public.accounts a on a.id = l.account_id and a.is_money
  ) r;

-- Selling and receiving -----------------------------------------------------------------

create function public.receive_payment(
  p_request_id uuid,
  p_sale_id uuid,
  p_entry_date date,
  p_money_account_id uuid,
  p_amount bigint
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_sale public.sale_list;
  v_retry boolean;
  v_id uuid;
begin
  if public.my_role() is null then
    raise exception 'You do not have permission to receive payments' using errcode = '42501';
  end if;
  -- One receipt at a time per sale, so two people cannot collect the same amount together.
  perform 1 from public.sales where id = p_sale_id for update;
  if not found then raise exception 'Sale not found'; end if;
  select * into v_sale from public.sale_list where id = p_sale_id;

  v_retry := exists (select 1 from public.journal_entries where request_id = p_request_id);
  if not v_retry then
    if v_sale.cancelled then raise exception 'This sale is cancelled'; end if;
    if p_amount is null or p_amount <= 0 then raise exception 'Enter the amount received'; end if;
    if p_amount > v_sale.remaining then raise exception 'The amount is more than what remains on this sale'; end if;
    if not exists (select 1 from public.accounts where id = p_money_account_id and is_money) then
      raise exception 'Choose the cash, bank or bKash account that received the money';
    end if;
  end if;

  -- On a retry post_entry returns the first receipt, or refuses if the details differ.
  v_id := public.post_entry(p_request_id, p_entry_date, v_sale.section_id,
    concat('Received for sale #', v_sale.entry_no),
    jsonb_build_array(
      jsonb_build_object('account_id', p_money_account_id, 'person_id', null, 'amount', p_amount),
      jsonb_build_object('account_id', (select id from public.accounts where code = '1500'),
        'person_id', v_sale.customer_id, 'amount', -p_amount)));
  if v_retry then
    if not exists (select 1 from public.sale_receipts where entry_id = v_id and sale_id = p_sale_id) then
      raise exception 'This request was already used for a different entry';
    end if;
  else
    insert into public.sale_receipts (entry_id, sale_id) values (v_id, p_sale_id);
  end if;
  return v_id;
end $$;

create function public.create_sale(
  p_request_id uuid,
  p_sale_date date,
  p_section_id uuid,
  p_customer_id uuid, -- null: a walk-in customer, who pays in full
  p_due_date date,
  p_items jsonb,      -- [{ "product_id": uuid } or { "description": text }, each with "quantity": number, "unit_price": paisa]
  p_discount bigint,
  p_payments jsonb    -- money received now: [{ "account_id": uuid, "amount": paisa }]
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_hash text := md5(jsonb_build_array(p_sale_date, p_section_id, p_customer_id, p_due_date, p_items, p_discount, p_payments)::text);
  v_payments jsonb := coalesce(p_payments, '[]');
  v_items jsonb;
  v_found record;
  v_row record;
  v_total numeric;
  v_paid numeric;
  v_cost bigint;
  v_costs bigint := 0;
  v_moves jsonb := '[]';
  v_lines jsonb;
  v_memo text;
  v_entry uuid;
  v_sale uuid;
begin
  if public.my_role() is null then
    raise exception 'You do not have permission to record sales' using errcode = '42501';
  end if;
  if p_request_id is null or p_sale_date is null then
    raise exception 'Choose a date';
  end if;

  -- A retry of the same request returns the first sale.
  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text, 0));
  select e.created_by, s.id, s.request_hash into v_found
    from public.journal_entries e left join public.sales s on s.entry_id = e.id
    where e.request_id = p_request_id;
  if found then
    if v_found.created_by = auth.uid() and v_found.request_hash = v_hash then return v_found.id; end if;
    raise exception 'This request was already used for a different entry';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'A sale needs at least one item';
  end if;
  if jsonb_array_length(p_items) not between 1 and 100 then
    raise exception 'A sale needs between 1 and 100 items';
  end if;
  select jsonb_agg(case when i.item ->> 'product_id' is null then i.item
      else i.item || jsonb_build_object('description', p.name) end order by i.n)
    into v_items
    from jsonb_array_elements(p_items) with ordinality as i (item, n)
    left join public.products p on p.id = (i.item ->> 'product_id')::uuid and p.active;
  if exists (
    select 1 from jsonb_to_recordset(v_items) as x (product_id uuid, description text)
    where x.product_id is not null and x.description is null
  ) then
    raise exception 'Choose an active product';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(v_items) as x (description text, quantity numeric, unit_price numeric)
    where btrim(coalesce(x.description, '')) = ''
      or x.quantity is null or x.quantity <= 0 or x.quantity <> round(x.quantity, 3)
      or x.unit_price is null or x.unit_price <= 0 or x.unit_price <> trunc(x.unit_price)
      or round(x.quantity * x.unit_price) < 1
  ) then
    raise exception 'Every item needs a name, a quantity (up to 3 decimals) and a price';
  end if;
  select sum(round(x.quantity * x.unit_price)) - coalesce(p_discount, 0) into v_total
    from jsonb_to_recordset(v_items) as x (quantity numeric, unit_price numeric);
  if p_discount < 0 or v_total < 1 then
    raise exception 'The discount must be less than the total';
  end if;

  if jsonb_typeof(v_payments) <> 'array' then raise exception 'Enter the money received'; end if;
  if exists (
    select 1 from jsonb_to_recordset(v_payments) as x (account_id uuid, amount numeric)
    left join public.accounts a on a.id = x.account_id and a.is_money
    where a.id is null or x.amount is null or x.amount <= 0 or x.amount <> trunc(x.amount)
  ) or (select count(*) <> count(distinct x.account_id) from jsonb_to_recordset(v_payments) as x (account_id uuid)) then
    raise exception 'Enter the money received once for each cash, bank or bKash account';
  end if;
  select coalesce(sum(x.amount), 0) into v_paid from jsonb_to_recordset(v_payments) as x (amount numeric);
  if v_paid > v_total then
    raise exception 'The money received is more than the total';
  end if;
  if p_customer_id is null and v_paid < v_total then
    raise exception 'Choose a customer to sell on credit';
  end if;
  if p_due_date < p_sale_date then
    raise exception 'The due date cannot be before the sale date';
  end if;

  -- Goods leave at average cost. The lock keeps the stock still until this sale is saved.
  if exists (select 1 from jsonb_to_recordset(v_items) as x (product_id uuid) where x.product_id is not null) then
    perform public.lock_stock(p_section_id);
  end if;
  for v_row in
    select x.product_id, sum(x.quantity) as quantity, p.name, p.unit, s.on_hand, s.value
    from jsonb_to_recordset(v_items) as x (product_id uuid, quantity numeric)
    join public.products p on p.id = x.product_id
    cross join lateral (
      select coalesce(sum(m.quantity), 0) as on_hand, coalesce(sum(m.value), 0)::bigint as value
      from public.live_stock_moves m where m.product_id = x.product_id and m.section_id = p_section_id
    ) s
    group by x.product_id, p.name, p.unit, s.on_hand, s.value
  loop
    if v_row.quantity > v_row.on_hand then
      raise exception 'Only % % of "%" in stock in this section. Record the purchase first.',
        trim_scale(v_row.on_hand), v_row.unit, v_row.name;
    end if;
    v_cost := public.stock_cost(v_row.quantity, v_row.on_hand, v_row.value);
    v_costs := v_costs + v_cost;
    v_moves := v_moves || jsonb_build_object('product_id', v_row.product_id, 'quantity', -v_row.quantity, 'value', -v_cost);
  end loop;

  select jsonb_agg(jsonb_build_object('account_id', y.account_id, 'person_id', y.person_id, 'amount', y.amount)) into v_lines
    from (
      select a.id as account_id, case when a.code = '1500' then p_customer_id end as person_id, x.amount
      from (values ('1500', case when p_customer_id is null then 0 else v_total end),
        ('4000', -v_total), ('5010', v_costs), ('1400', -v_costs)) as x (code, amount)
      join public.accounts a on a.code = x.code
      union all
      select x.account_id, null, x.amount
      from jsonb_to_recordset(v_payments) as x (account_id uuid, amount numeric) where p_customer_id is null
    ) as y where y.amount <> 0;
  select left(concat('Sale: ', string_agg(btrim(i.item ->> 'description'), ', ' order by i.n)), 200)
    into v_memo from jsonb_array_elements(v_items) with ordinality as i (item, n);

  v_entry := public.post_entry(p_request_id, p_sale_date, p_section_id, v_memo, v_lines);
  insert into public.sales (entry_id, customer_id, discount, due_date, request_hash)
    values (v_entry, p_customer_id, coalesce(p_discount, 0), case when v_paid < v_total then p_due_date end, v_hash)
    returning id into v_sale;
  insert into public.sale_items (sale_id, product_id, description, quantity, unit_price)
    select v_sale, (i.item ->> 'product_id')::uuid, btrim(i.item ->> 'description'),
      (i.item ->> 'quantity')::numeric, (i.item ->> 'unit_price')::numeric::bigint
    from jsonb_array_elements(v_items) with ordinality as i (item, n) order by i.n;
  insert into public.stock_moves (entry_id, product_id, quantity, value)
    select v_entry, x.product_id, x.quantity, x.value
    from jsonb_to_recordset(v_moves) as x (product_id uuid, quantity numeric, value bigint);

  if p_customer_id is not null then
    perform public.receive_payment(gen_random_uuid(), v_sale, p_sale_date, x.account_id, x.amount)
      from jsonb_to_recordset(v_payments) as x (account_id uuid, amount bigint);
  end if;
  return v_sale;
end $$;

-- Keeping sales and the ledger in step -----------------------------------------------------

-- A sale with receipts cannot be cancelled: the money would be left without a sale.
create function public.check_sale_cancel() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.sales where entry_id = new.reverses_id for update;
  if exists (
    select 1 from public.sales s join public.sale_receipts r on r.sale_id = s.id
    where s.entry_id = new.reverses_id
      and not exists (select 1 from public.journal_entries v where v.reverses_id = r.entry_id)
  ) then
    raise exception 'This sale has received money. Cancel the receipts first.';
  end if;
  return new;
end $$;
create trigger journal_entries_sale_cancel before insert on public.journal_entries
  for each row when (new.reverses_id is not null) execute function public.check_sale_cancel();

-- Money from a customer outside the Sales screen may only cover dues that are not on a sale.
-- Otherwise the sale would still show as unpaid and could be collected twice.
create function public.check_customer_receipt() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_open numeric;
  v_due numeric;
begin
  if new.account_id <> (select id from public.accounts where code = '1500')
    or exists (select 1 from public.sale_receipts where entry_id = new.entry_id)
    or exists (select 1 from public.journal_entries where id = new.entry_id and reverses_id is not null)
  then
    return null;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('customer:' || new.person_id, 0));
  select coalesce(sum(remaining), 0) into v_open from public.sale_list where customer_id = new.person_id;
  select coalesce(sum(amount), 0) into v_due from public.live_lines
    where account_id = new.account_id and person_id = new.person_id;
  if v_open > 0 and v_due < v_open then
    raise exception 'This customer has unpaid sales. Receive the money on the Sales screen.';
  end if;
  return null;
end $$;
-- Deferred, because a receipt is linked to its sale just after its lines are written.
create constraint trigger journal_lines_customer_receipt after insert on public.journal_lines
  deferrable initially deferred for each row when (new.amount < 0)
  execute function public.check_customer_receipt();

-- Access --------------------------------------------------------------------------------------

alter table public.sales enable row level security;
alter table public.sale_items enable row level security;
alter table public.sale_receipts enable row level security;
revoke all on public.sales, public.sale_items, public.sale_receipts, public.sale_list from anon, authenticated;
grant select on public.sales, public.sale_items, public.sale_receipts, public.sale_list to authenticated;

create policy read_sales on public.sales for select to authenticated using (public.my_role() is not null);
create policy read_sale_items on public.sale_items for select to authenticated using (public.my_role() is not null);
create policy read_sale_receipts on public.sale_receipts for select to authenticated using (public.my_role() is not null);

revoke execute on function
  public.create_sale(uuid, date, uuid, uuid, date, jsonb, bigint, jsonb),
  public.receive_payment(uuid, uuid, date, uuid, bigint),
  public.check_sale_cancel(), public.check_customer_receipt()
  from public, anon, authenticated;
grant execute on function
  public.create_sale(uuid, date, uuid, uuid, date, jsonb, bigint, jsonb),
  public.receive_payment(uuid, uuid, date, uuid, bigint)
  to authenticated;
