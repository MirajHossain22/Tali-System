-- Unexpected errors in the app, sent by the app itself. Without this, nobody could find out later what a colleague saw.
-- Who recorded, changed or cancelled something is already in the ledger and in audit_log.

create table public.app_errors (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid not null references public.profiles (user_id),
  screen text not null,
  code text,
  message text not null,
  detail text,
  device text
);
create index app_errors_user_idx on public.app_errors (user_id, at);

create function public.report_app_error(p_error jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  -- Staff use the app too, so everyone with access may report.
  -- Not more than 20 an hour each: a screen that keeps failing must not fill the database.
  if not exists (select from public.profiles where user_id = auth.uid() and active)
    or (select count(*) from public.app_errors where user_id = auth.uid() and at > now() - interval '1 hour') >= 20
  then
    return;
  end if;

  delete from public.app_errors where at < now() - interval '90 days';
  insert into public.app_errors (user_id, screen, code, message, detail, device)
  values (
    auth.uid(),
    left(coalesce(p_error ->> 'screen', ''), 200),
    left(p_error ->> 'code', 50),
    left(coalesce(p_error ->> 'message', 'Unknown error'), 1000),
    left(p_error ->> 'detail', 4000),
    left(p_error ->> 'device', 300)
  );
end;
$$;

alter table public.app_errors enable row level security;
revoke all on public.app_errors from anon, authenticated;
grant select on public.app_errors to authenticated;
create policy read_app_errors on public.app_errors for select to authenticated
  using ((select public.my_role()) = 'owner');

revoke execute on function public.report_app_error(jsonb) from public, anon, authenticated;
grant execute on function public.report_app_error(jsonb) to authenticated;
