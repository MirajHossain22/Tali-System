# Tali System

Accounts for Rtmart: one web app that installs on Windows and Android.

- App: React + TypeScript (`src/`), installable (PWA). Needs internet.
- Data: Supabase/Postgres. All money rules are in `supabase/migrations/`.
- Scope and open decisions: [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md).

## Run on your PC

Needs Node.js and Docker Desktop.

```
npm install
npx supabase start
```

`start` prints the API URL and the anon (publishable) key. Copy `.env.example` to `.env`, put those two values in it, then:

```
npm run dev
```

Local ports are 553xx, so this can run beside other Supabase projects.

## Create the first owner

Public sign-up is off. In Supabase Studio (local: http://127.0.0.1:55323) add a user under Authentication, then run in the SQL editor:

```sql
insert into public.profiles (user_id, full_name, role)
select id, 'Your Name', 'owner' from auth.users where email = 'you@company.com';
```

Add an accountant the same way with `'accountant'`.

For a staff login, first add the person in Setup, then link the login to them. Check that this adds exactly one row; two people with the same name need the person's id instead:

```sql
insert into public.profiles (user_id, full_name, role, person_id)
select u.id, p.name, 'staff', p.id from auth.users u, public.people p
where u.email = 'staff@company.com' and p.name = 'Exact Name';
```

A user without a profile sees nothing. To remove access, set `active = false` on the profile.

## Tests

| Command | What it checks | Needs |
|---|---|---|
| `npm run check` | Database rules, amount parsing, types, production build | Node only |
| `npm run test:e2e` | Permissions and money flows through the real API | `npx supabase start` |

`test:e2e` writes test data and refuses to run against anything but the local database. Clear it with `npx supabase db reset`.

If every test file fails to load with `reading 'config'`, the terminal opened the folder as `d:\`. Run `cd "D:\Project\Tali System"` with a capital D and try again.

## Go live

1. Create a Supabase project.
2. `npx supabase login`, `npx supabase link`, then `npx supabase db push`.
3. In the dashboard, turn **off** "Allow new users to sign up" and set the minimum password length to 10.
4. Create the owner as above.
5. Host the app on any static host (Cloudflare Pages, Netlify, Vercel): build command `npm run build`, output folder `dist`, environment variables `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
6. Open the site: on Windows use the install icon in Chrome or Edge; on Android choose "Add to Home screen" in Chrome.

Never put the `service_role` key in the app or in `.env`.

## Change the database

Never edit a migration that has reached the live database. Add a new file with the next number (`0008_...sql`), add tests, run both test commands, then `npx supabase db push`.

## Backup and restore

Back up daily and keep copies away from this PC. The file contains password hashes and financial data, so store it privately.

```
npx supabase db dump --linked --data-only -f backup.sql
```

To restore into a new, empty project: run `db push`, then load these in **one transaction** with `psql --single-transaction -v ON_ERROR_STOP=1`:

1. `set session_replication_role = replica;`
2. `delete from public.audit_log; delete from public.accounts; delete from public.sections;` (removes the starting data so the backup's copy can load)
3. `backup.sql`

This was tested on the local database only. Practise it once on a spare hosted project before real use.
