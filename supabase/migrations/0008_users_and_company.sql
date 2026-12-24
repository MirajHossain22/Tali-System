-- Owners manage logins from the app, and the company's own details.

-- Logins --------------------------------------------------------------------------
-- Creating a login and setting a password need the server key, so the manage-users function does that.
-- Names, roles and access are ordinary changes to profiles, made by an owner and logged like any other.

grant insert (user_id, full_name, role, person_id), update (full_name, role, person_id, active)
  on public.profiles to authenticated;
create policy owner_add_profiles on public.profiles for insert to authenticated
  with check (public.my_role() = 'owner');
create policy owner_edit_profiles on public.profiles for update to authenticated
  using (public.my_role() = 'owner') with check (public.my_role() = 'owner');

-- The app chooses the id, so saving again after a lost connection adds nobody twice.
grant insert (id) on public.people to authenticated;

-- Without an active owner nobody could ever give access again.
create function public.check_owner_remains() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- One at a time, so two owners cannot remove each other together.
  perform pg_advisory_xact_lock(hashtextextended('owners', 0));
  if not exists (select 1 from public.profiles where role = 'owner' and active) then
    raise exception 'At least one owner must stay active';
  end if;
  return null;
end $$;
create trigger profiles_owner_remains after update on public.profiles
  for each statement execute function public.check_owner_remains();

create function public.list_users()
returns table (
  user_id uuid, email text, full_name text, role public.app_role, person_id uuid, active boolean, last_sign_in_at timestamptz
)
language sql stable security definer set search_path = '' as $$
  select p.user_id, u.email::text, p.full_name, p.role, p.person_id, p.active, u.last_sign_in_at
  from public.profiles p join auth.users u on u.id = p.user_id
  where public.my_role() = 'owner'
  order by p.active desc, p.role, p.full_name
$$;

-- Called before a password is set for someone else: checks the caller and leaves a record.
create function public.log_password_reset(p_user_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if public.my_role() is distinct from 'owner' then
    raise exception 'Only the owner can manage users' using errcode = '42501';
  end if;
  insert into public.audit_log (table_name, row_id, action, new_row, changed_by)
    select 'profiles', p.user_id, 'PASSWORD', to_jsonb(p), auth.uid() from public.profiles p where p.user_id = p_user_id;
  if not found then raise exception 'User not found'; end if;
end $$;

-- Company details, printed on invoices, salary sheets and reports --------------------

create table public.company (
  id boolean primary key default true check (id), -- there is only one row
  name text not null check (btrim(name) <> ''),
  address text,
  phone text
);
insert into public.company (name) values ('Rtmart');
create trigger company_audit after insert or update on public.company
  for each row execute function public.write_audit();

alter table public.company enable row level security;
revoke all on public.company from anon, authenticated;
grant select, update (name, address, phone) on public.company to authenticated;
create policy read_company on public.company for select to authenticated using (public.my_role() is not null);
create policy owner_edit_company on public.company for update to authenticated
  using (public.my_role() = 'owner') with check (public.my_role() = 'owner');

-- The app posts to these accounts by itself, so switching one off would break a screen.
create function public.check_account_needed() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.active and not new.active and new.code in (
    '1100', '1200', '1300', '1400', '1500', '2000', '2100', '2200', '2300', '2400', '3000', '3100', '3200', '3900',
    '4000', '5010', '5020', '5400', '5410', '5420', '5430', '5500'
  ) then
    raise exception 'The app needs the account "%". It cannot be switched off.', old.name;
  end if;
  return new;
end $$;
create trigger accounts_needed before update on public.accounts
  for each row execute function public.check_account_needed();

revoke execute on function public.check_owner_remains(), public.list_users(), public.log_password_reset(uuid),
  public.check_account_needed() from public, anon, authenticated;
grant execute on function public.list_users(), public.log_password_reset(uuid) to authenticated;
