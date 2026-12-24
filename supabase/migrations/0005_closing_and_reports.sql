-- Staff access, month closing and the read models used by reports.

-- Staff ---------------------------------------------------------------------------
-- A staff login is tied to one person and may only call my_summary() (0007).
-- my_role() stays null for staff, so every existing rule keeps them out of the books.

alter table public.profiles add column person_id uuid references public.people (id);
alter table public.profiles add constraint profiles_staff_person check (role <> 'staff' or person_id is not null);

create or replace function public.my_role() returns public.app_role
language sql stable security definer set search_path = '' as $$
  select role from public.profiles where user_id = auth.uid() and active and role <> 'staff'
$$;

-- Month closing ---------------------------------------------------------------------

create table public.book_closings (
  id bigint generated always as identity primary key,
  closed_through date, -- null: all months are open again
  closed_by uuid not null references auth.users (id),
  closed_at timestamptz not null default now()
);
create trigger book_closings_locked before update or delete on public.book_closings
  for each row execute function public.forbid_change();
create trigger book_closings_no_truncate before truncate on public.book_closings
  for each statement execute function public.forbid_change();

create function public.books_closed_through() returns date
language sql stable security definer set search_path = '' as $$
  select closed_through from public.book_closings order by id desc limit 1
$$;

-- Closes every month up to a month end. An earlier date, or null, reopens later months.
create function public.close_books(p_through date) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if public.my_role() is distinct from 'owner' then
    raise exception 'Only the owner can close or reopen months' using errcode = '42501';
  end if;
  if extract(day from p_through + 1) <> 1 then
    raise exception 'Books are closed up to the last day of a month';
  end if;
  if p_through >= (now() at time zone 'Asia/Dhaka')::date then
    raise exception 'Only a finished month can be closed';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('books', 0));
  insert into public.book_closings (closed_through, closed_by) values (p_through, auth.uid());
end $$;

create function public.check_books_open() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_closed date;
begin
  -- Shared: entries do not wait for each other, only for a closing in progress.
  perform pg_advisory_xact_lock_shared(hashtextextended('books', 0));
  v_closed := public.books_closed_through();
  if new.entry_date <= v_closed then
    raise exception 'The books are closed up to %. Use a later date or ask the owner to reopen the month.', v_closed;
  end if;
  -- A cancelled entry disappears from its own month, so that month must be open too.
  if exists (select 1 from public.journal_entries where id = new.reverses_id and entry_date <= v_closed) then
    raise exception 'This entry is in a closed month (up to %). Record a correction instead, or ask the owner to reopen the month.', v_closed;
  end if;
  return new;
end $$;

create trigger journal_entries_books_open before insert on public.journal_entries
  for each row execute function public.check_books_open();

-- Reports ---------------------------------------------------------------------------

-- Movement of each account in a period, and its balance before the period (+ debit, - credit).
create function public.account_totals(p_from date, p_to date, p_section_id uuid)
returns table (account_id uuid, before bigint, debit bigint, credit bigint)
language sql stable set search_path = '' as $$
  select l.account_id,
    coalesce(sum(l.amount) filter (where e.entry_date < p_from), 0)::bigint,
    coalesce(sum(l.amount) filter (where e.entry_date >= p_from and l.amount > 0), 0)::bigint,
    coalesce(-sum(l.amount) filter (where e.entry_date >= p_from and l.amount < 0), 0)::bigint
  from public.journal_entries e
  join public.journal_lines l on l.entry_id = e.id
  where e.entry_date <= p_to
    and (p_section_id is null or e.section_id = p_section_id)
    and e.reverses_id is null
    and not exists (select 1 from public.journal_entries r where r.reverses_id = e.id)
  group by l.account_id
$$;

create view public.person_statement with (security_invoker = true) as
  select l.id, l.person_id, l.account_id, l.amount, e.id as entry_id, e.entry_no, e.entry_date, e.section_id, e.memo
  from public.journal_lines l
  join public.journal_entries e on e.id = l.entry_id
  where l.person_id is not null
    and e.reverses_id is null
    and not exists (select 1 from public.journal_entries r where r.reverses_id = e.id);

-- Access ------------------------------------------------------------------------------

alter table public.book_closings enable row level security;
revoke all on public.book_closings, public.person_statement from anon, authenticated;
grant select on public.book_closings, public.person_statement to authenticated;
create policy read_closings on public.book_closings for select to authenticated using (public.my_role() is not null);

revoke execute on function public.books_closed_through(), public.close_books(date), public.check_books_open(),
  public.account_totals(date, date, uuid) from public, anon, authenticated;
grant execute on function public.close_books(date), public.account_totals(date, date, uuid) to authenticated;
