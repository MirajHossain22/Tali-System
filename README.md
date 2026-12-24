# Tali System

Accounts, sales, stock, salary and meals for Rtmart: one web app that installs on Windows and Android.

- App: React + TypeScript (`src/`), installable (PWA). Needs internet.
- Data: Supabase/Postgres. All money rules are in `supabase/migrations/`.
- Creating logins: one server function, `supabase/functions/manage-users/`.
- Technical standard and what is still open: [docs/PRODUCTION.md](docs/PRODUCTION.md).
- Scope and open decisions: [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md). Daily use is explained in the app under **Help**.

## Run on your PC

Needs Node.js 24 or newer and Docker Desktop.

```
npm install
npx supabase start
```

`start` prints the API URL and the publishable key. Copy `.env.example` to `.env`, put those two values in it, then:

```
npm run dev
```

Local ports are 553xx, so this can run beside other Supabase projects.

## Create the first owner

Public sign-up is off, so the first owner is made by hand. In Supabase Studio (local: http://127.0.0.1:55323) add a user under Authentication, then run in the SQL editor:

```sql
insert into public.profiles (user_id, full_name, role)
select id, 'Your Name', 'owner' from auth.users where email = 'you@company.com';
```

The owner adds everyone else in the app under **Users**. Make a second owner early: if the only owner forgets the password, it has to be reset in the Supabase dashboard.

## Tests

| Command | What it checks | Needs |
|---|---|---|
| `npm run check` | Database rules, amounts, types, production build | Node only |
| `npm run test:e2e` | Permissions and money flows through the real API | `npm run test:db` first |
| `npm run test:ui` | The whole app in Chrome or Edge, as owner, accountant and staff | `npm run test:db` first |

`npm run test:db` starts a second, separate Supabase (ports 563xx) with an empty database, or empties it again. The tests never touch the database you work with. Remove it with `npm run test:db stop`. GitHub runs `npm run check` on every push.

If every test file fails to load with `reading 'config'`, the terminal opened the folder as `d:\`. Run `cd "D:\Project\Tali System"` with a capital D and try again.

## Go live

Use accounts that belong to the company, not to one person, and turn on two-step login for them.

**Database (Supabase)**

1. Create a project. Use a paid plan: the free plan has no backups and pauses after a week without use.
2. `npx supabase login`, `npx supabase link`, `npx supabase db push --remote`, then `npx supabase functions deploy manage-users`. Without `--remote`, `db push` changes the database on this PC and not the live one.
3. Under Authentication, turn **off** "Allow new users to sign up" and set the minimum password length to 10. On the paid plan, also turn on leaked password protection. Under Rate Limits, sign-ins must have a limit (150 in 5 minutes is the default).
4. Create the owner as above.
5. Only for a project made before October 2025: under Settings > JWT Keys, migrate the JWT secret and rotate to the new signing key. Without it, adding users in the app is refused.

**App (Cloudflare Workers, or any host for static files)**

6. In Cloudflare: Workers & Pages > Create application > connect this GitHub repository. Build command `npm run build`. The settings are in `wrangler.jsonc`; the Worker must be called `tali-system`.
7. Under Settings > Build > Build variables, add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (the publishable key).
8. Open the site and sign in. **Help** in the app shows how to install it on Windows and Android.
9. Make the first backup and let it run every day (see "Backup and restore").

Never put a secret key (`sb_secret_...` or `service_role`) in the app or in `.env`. Another host must also send the headers in `public/_headers`.

## Change the database

Never edit a migration that has reached the live database. Add a new file with the next number (`0013_...sql`), add tests, run all tests, run `npm run backup`, then `npx supabase db push --remote`. Push the database first and the app second, because an open app may still be the old version. To bring your own PC up to date without losing data: `npx supabase migration up`.

If an update goes wrong: put the previous app version back in Cloudflare (Deployments > Rollback). Migrations are not undone; correct them with a new one, or restore the backup made before the update.

## Backup and restore

```
npm run backup
```

This saves the live data in `backups/`, which Git ignores, and then proves that the file works: it is loaded into the empty test database and compared, which takes about half a minute. Only a last line that says "is complete and can be restored" is a good result. Needs Docker Desktop. `npm run backup -- --local` does the same with the database on this PC.

The paid Supabase plan also makes a backup every day and keeps it for 7 days, but those are gone if the project itself is deleted. So keep your own as well, and copy them to a private place away from this PC. A backup holds password hashes and all financial data: never upload it to GitHub or send it by chat.

To run it every day on an office PC where Docker Desktop is running, make one backup by hand first, then enter this once in PowerShell:

```powershell
$run = New-ScheduledTaskAction -Execute cmd -Argument '/c npm run backup > backups\last-run.txt 2>&1' -WorkingDirectory 'D:\Project\Tali System'
$when = New-ScheduledTaskTrigger -Daily -At 18:00
Register-ScheduledTask 'Tali backup' -Action $run -Trigger $when -Settings (New-ScheduledTaskSettingsSet -StartWhenAvailable)
```

Look at the last line of `backups/last-run.txt` every week.

To restore, for example after a damaged update:

1. Look at the first line of the backup. It names the migration it was made with. If `supabase/migrations` has newer files, move those out of the folder for now.
2. Create a new Supabase project, with a database password of letters and digits only. Then `npx supabase link` and `npx supabase db push --remote`.
3. `npm run restore -- backups/<file>.sql`, and paste the address of the new database. It loads everything or, after any error, nothing. It refuses a database that already holds data.
4. Do the rest of "Go live" for the new project, from `functions deploy` on. Everyone signs in again with their own password.
5. Put the newer migrations back, if you moved any, and push again.

This was tested on local databases only. Practise it once on a spare hosted project before real use.
