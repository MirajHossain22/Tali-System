-- Bills: goods purchases, office purchases, rent, electricity and so on.
-- A bill is an ordinary entry (items to Supplier Due) plus its item details.
-- A payment is an ordinary entry (Supplier Due to cash or bank) linked to its bill.
-- What is paid and what remains is always calculated from those entries.

create table public.bills (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null unique references public.journal_entries (id),
  supplier_id uuid not null references public.people (id),
  bill_ref text check (btrim(bill_ref) <> ''), -- the number printed on the supplier's bill
  due_date date,
  request_hash text not null                   -- recognises a retry of the same request
);
create index bills_supplier on public.bills (supplier_id);

create table public.bill_items (
  id bigint generated always as identity primary key,
  bill_id uuid not null references public.bills (id),
  account_id uuid not null references public.accounts (id),
  description text not null check (btrim(description) <> ''),
  quantity numeric(12, 3) not null check (quantity > 0),
  unit_price bigint not null check (unit_price > 0),
  amount bigint not null generated always as (round(quantity * unit_price)::bigint) stored check (amount > 0)
);
create index bill_items_bill on public.bill_items (bill_id);

create table public.bill_payments (
  entry_id uuid primary key references public.journal_entries (id),
  bill_id uuid not null references public.bills (id)
);
create index bill_payments_bill on public.bill_payments (bill_id);

create trigger bills_locked before update or delete on public.bills
  for each row execute function public.forbid_change();
create trigger bill_items_locked before update or delete on public.bill_items
  for each row execute function public.forbid_change();
create trigger bill_payments_locked before update or delete on public.bill_payments
  for each row execute function public.forbid_change();
create trigger bills_no_truncate before truncate on public.bills
  for each statement execute function public.forbid_change();
create trigger bill_items_no_truncate before truncate on public.bill_items
  for each statement execute function public.forbid_change();
create trigger bill_payments_no_truncate before truncate on public.bill_payments
  for each statement execute function public.forbid_change();

-- Read models -----------------------------------------------------------------

create view public.bill_list with (security_invoker = true) as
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
      jsonb_agg(jsonb_build_object('account_id', x.account_id, 'description', x.description,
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

-- Office expenses (codes 5200-5299) per day, without cancelled entries.
create view public.office_expense_days with (security_invoker = true) as
  select e.entry_date, e.section_id, sum(l.amount)::bigint as total
  from public.journal_entries e
  join public.journal_lines l on l.entry_id = e.id
  join public.accounts a on a.id = l.account_id
  where a.code between '5200' and '5299'
    and e.reverses_id is null
    and not exists (select 1 from public.journal_entries r where r.reverses_id = e.id)
  group by e.entry_date, e.section_id;
create index journal_entries_date on public.journal_entries (entry_date);

-- Recording and paying ----------------------------------------------------------

create function public.pay_bill(
  p_request_id uuid,
  p_bill_id uuid,
  p_entry_date date,
  p_money_account_id uuid,
  p_amount bigint
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_bill public.bill_list;
  v_retry boolean;
  v_id uuid;
begin
  if public.my_role() is null then
    raise exception 'You do not have permission to pay bills' using errcode = '42501';
  end if;
  -- One payment at a time per bill, so two people cannot pay the same amount together.
  perform 1 from public.bills where id = p_bill_id for update;
  if not found then raise exception 'Bill not found'; end if;
  select * into v_bill from public.bill_list where id = p_bill_id;

  v_retry := exists (select 1 from public.journal_entries where request_id = p_request_id);
  if not v_retry then
    if v_bill.cancelled then raise exception 'This bill is cancelled'; end if;
    if p_amount is null or p_amount <= 0 then raise exception 'Enter an amount to pay'; end if;
    if p_amount > v_bill.remaining then raise exception 'The payment is more than what remains on this bill'; end if;
    if not exists (select 1 from public.accounts where id = p_money_account_id and is_money) then
      raise exception 'Choose the cash, bank or bKash account that paid';
    end if;
  end if;

  -- On a retry post_entry returns the first payment, or refuses if the details differ.
  v_id := public.post_entry(p_request_id, p_entry_date, v_bill.section_id,
    concat('Payment for bill #', v_bill.entry_no, ' (' || v_bill.bill_ref || ')'),
    jsonb_build_array(
      jsonb_build_object('account_id', (select id from public.accounts where code = '2000'),
        'person_id', v_bill.supplier_id, 'amount', p_amount),
      jsonb_build_object('account_id', p_money_account_id, 'person_id', null, 'amount', -p_amount)));
  if v_retry then
    if not exists (select 1 from public.bill_payments where entry_id = v_id and bill_id = p_bill_id) then
      raise exception 'This request was already used for a different entry';
    end if;
  else
    insert into public.bill_payments (entry_id, bill_id) values (v_id, p_bill_id);
  end if;
  return v_id;
end $$;

create function public.create_bill(
  p_request_id uuid,
  p_bill_date date,
  p_section_id uuid,
  p_supplier_id uuid,
  p_bill_ref text,
  p_due_date date,
  p_items jsonb, -- [{ "account_id": uuid, "description": text, "quantity": number, "unit_price": paisa }]
  p_paid bigint, -- paid on the bill date; 0 when all of it is due
  p_money_account_id uuid
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_ref text := nullif(btrim(coalesce(p_bill_ref, '')), '');
  v_hash text := md5(jsonb_build_array(p_bill_date, p_section_id, p_supplier_id, p_bill_ref, p_due_date,
    p_items, p_paid, p_money_account_id)::text);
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
  if exists (
    select 1 from jsonb_to_recordset(p_items) as x (description text, quantity numeric, unit_price numeric)
    where btrim(coalesce(x.description, '')) = ''
      or x.quantity is null or x.quantity <= 0 or x.quantity <> round(x.quantity, 3)
      or x.unit_price is null or x.unit_price <= 0 or x.unit_price <> trunc(x.unit_price)
      or round(x.quantity * x.unit_price) < 1
  ) then
    raise exception 'Every item needs a name, a quantity (up to 3 decimals) and a price';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_items) as x (account_id uuid)
    left join public.accounts a on a.id = x.account_id
    where a.id is null or a.requires_person or not (a.type = 'expense' or a.code = '1300')
  ) then
    raise exception 'Every item needs a purchase, expense or equipment category';
  end if;
  if p_due_date < p_bill_date then
    raise exception 'The due date cannot be before the bill date';
  end if;

  select sum(round(x.quantity * x.unit_price)) into v_total
    from jsonb_to_recordset(p_items) as x (quantity numeric, unit_price numeric);
  if coalesce(p_paid, 0) not between 0 and v_total then
    raise exception 'The amount paid is more than the bill';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('supplier:' || p_supplier_id, 0));
  if exists (
    select 1 from public.bill_list
    where supplier_id = p_supplier_id and lower(bill_ref) = lower(v_ref) and not cancelled
  ) then
    raise exception 'Bill number % from this supplier is already recorded', v_ref;
  end if;

  select jsonb_agg(line) into v_lines from (
    select jsonb_build_object('account_id', x.account_id, 'person_id', null,
      'amount', sum(round(x.quantity * x.unit_price))) as line
    from jsonb_to_recordset(p_items) as x (account_id uuid, quantity numeric, unit_price numeric)
    group by x.account_id
    union all
    select jsonb_build_object('account_id', (select id from public.accounts where code = '2000'),
      'person_id', p_supplier_id, 'amount', -v_total)
  ) as lines;
  select left(concat('Bill', ' ' || v_ref, ': ', string_agg(btrim(i.item ->> 'description'), ', ' order by i.n)), 200)
    into v_memo from jsonb_array_elements(p_items) with ordinality as i (item, n);

  v_entry := public.post_entry(p_request_id, p_bill_date, p_section_id, v_memo, v_lines);
  insert into public.bills (entry_id, supplier_id, bill_ref, due_date, request_hash)
    values (v_entry, p_supplier_id, v_ref, p_due_date, v_hash) returning id into v_bill;
  insert into public.bill_items (bill_id, account_id, description, quantity, unit_price)
    select v_bill, (i.item ->> 'account_id')::uuid, btrim(i.item ->> 'description'),
      (i.item ->> 'quantity')::numeric, (i.item ->> 'unit_price')::numeric::bigint
    from jsonb_array_elements(p_items) with ordinality as i (item, n) order by i.n;

  if p_paid > 0 then
    perform public.pay_bill(gen_random_uuid(), v_bill, p_bill_date, p_money_account_id, p_paid);
  end if;
  return v_bill;
end $$;

-- Keeping bills and the ledger in step --------------------------------------------

-- A bill with payments cannot be cancelled: the payments would be left without a bill.
create function public.check_bill_cancel() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.bills where entry_id = new.reverses_id for update;
  if exists (select 1 from public.bill_list where entry_id = new.reverses_id and paid > 0) then
    raise exception 'This bill has payments. Cancel the payments first.';
  end if;
  return new;
end $$;

create trigger journal_entries_bill_cancel before insert on public.journal_entries
  for each row when (new.reverses_id is not null) execute function public.check_bill_cancel();

-- Money paid to a supplier outside the Bills screen may only cover dues that are not on
-- a bill. Otherwise the bill would still show as unpaid and could be paid twice.
create function public.check_supplier_payment() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_open numeric;
  v_due numeric;
begin
  if new.account_id <> (select id from public.accounts where code = '2000')
    or exists (select 1 from public.bill_payments where entry_id = new.entry_id)
    or exists (select 1 from public.journal_entries where id = new.entry_id and reverses_id is not null)
  then
    return null;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('supplier:' || new.person_id, 0));
  select coalesce(sum(remaining), 0) into v_open from public.bill_list where supplier_id = new.person_id;
  select coalesce(-sum(amount), 0) into v_due from public.live_lines
    where account_id = new.account_id and person_id = new.person_id;
  if v_open > 0 and v_due < v_open then
    raise exception 'This supplier has unpaid bills. Pay them from the Bills screen.';
  end if;
  return null;
end $$;

-- Deferred, because a bill payment is linked to its bill just after its lines are written.
create constraint trigger journal_lines_supplier_payment after insert on public.journal_lines
  deferrable initially deferred for each row when (new.amount > 0)
  execute function public.check_supplier_payment();

-- Access ------------------------------------------------------------------------

alter table public.bills enable row level security;
alter table public.bill_items enable row level security;
alter table public.bill_payments enable row level security;

revoke all on public.bills, public.bill_items, public.bill_payments, public.bill_list, public.office_expense_days
  from anon, authenticated;
grant select on public.bills, public.bill_items, public.bill_payments, public.bill_list, public.office_expense_days
  to authenticated;

create policy read_bills on public.bills for select to authenticated using (public.my_role() is not null);
create policy read_bill_items on public.bill_items for select to authenticated using (public.my_role() is not null);
create policy read_bill_payments on public.bill_payments for select to authenticated using (public.my_role() is not null);

revoke execute on function
  public.create_bill(uuid, date, uuid, uuid, text, date, jsonb, bigint, uuid),
  public.pay_bill(uuid, uuid, date, uuid, bigint),
  public.check_bill_cancel(), public.check_supplier_payment()
  from public, anon, authenticated;
grant execute on function
  public.create_bill(uuid, date, uuid, uuid, text, date, jsonb, bigint, uuid),
  public.pay_bill(uuid, uuid, date, uuid, bigint)
  to authenticated;
