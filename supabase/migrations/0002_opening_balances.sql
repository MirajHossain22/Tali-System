-- Opening balances: what the company already had and owed on the day it started using Tali.
-- They are ordinary entries against account 3900. What remains in 3900 is past profit or loss.

insert into public.accounts (code, name, type) values ('3900', 'Opening Balance', 'equity');

create function public.check_opening_balance() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_opening uuid := (select id from public.accounts where code = '3900');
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
    where n.account_id <> v_opening
      and o.reverses_id is null
      and exists (select 1 from public.journal_lines x where x.entry_id = o.id and x.account_id = v_opening)
      and not exists (select 1 from public.journal_entries r where r.reverses_id = o.id)
  ) then
    raise exception 'This opening balance is already entered for this section. Cancel the old one first.';
  end if;
  return null;
end $$;

revoke execute on function public.check_opening_balance() from public, anon, authenticated;

create trigger journal_lines_opening after insert on public.journal_lines
  referencing new table as new_lines
  for each statement execute function public.check_opening_balance();
