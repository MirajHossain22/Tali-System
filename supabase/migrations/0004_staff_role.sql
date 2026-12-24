-- On its own because Postgres cannot use a new enum value in the transaction that adds it.
alter type public.app_role add value 'staff';
