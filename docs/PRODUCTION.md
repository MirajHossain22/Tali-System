# Production standard

32 points, in three phases. A phase starts when the one before it is finished, so the system stays as small as it can be.
Checked on 25 December 2026.

| Phase | When | State |
|---|---|---|
| 1. Foundation | Before anyone uses it for real | Built. Two exceptions to approve; three points to check on the live project |
| 2. Speed and polish | Before launch and in the first months | Next. Five points open |
| 3. Scale | Only when the number of users demands it | Not started, on purpose |

## Phase 1: foundation

| # | Point | State | How it is done here |
|---|---|---|---|
| 1 | Passwords hashed with Argon2id | **Exception** | Supabase stores them with bcrypt, and that cannot be changed. See below |
| 2 | Secrets only on the server | Done | The app holds only the publishable key, and a build with a secret key in it stops. The server key is used only inside Supabase, by `manage-users` |
| 3 | Access by role | Done | Owner, accountant, staff. The database checks the role at every read and write, not just the screen |
| 4 | No SQL injection | Done | The app sends values, never SQL. No database function builds SQL from what someone types |
| 5 | Rate limits | Check when live | Supabase limits sign-ins for each internet address, 150 in 5 minutes by default, and wrong passwords count. A visitor who is not signed in can read nothing. The Supabase on your PC has no limit |
| 6 | Secure cookies | **Exception** | The app has no cookies. See below |
| 7 | Automatic backups, tested restore | Check when live | Daily on the paid Supabase plan. `npm run backup` makes our own copy and restores it into a test database every time |
| 8 | Time limits | Done | App 20 seconds, login function 6 seconds for each step, database 8 seconds for each query. A save without an answer can be repeated and is stored once |
| 9 | Structured logs | Check when live | Money and changes: ledger and `audit_log`, with who and when. Mistakes in the app: History > App errors, kept 90 days. Login function: one JSON line for each request. Supabase keeps its own logs for 1 day (free) or 7 days (Pro) |

### The two exceptions

**1. bcrypt instead of Argon2id.** bcrypt is older but still a sound choice for passwords. Argon2id would mean replacing Supabase's login with one of our own, and a home-made login is a bigger risk than bcrypt. Instead: passwords have at least 10 characters, nobody can sign up alone, and the paid plan refuses passwords that are known to be leaked.

**6. No HttpOnly cookies.** Supabase keeps the sign-in in the browser's own storage. A script on the page could read it there, which an HttpOnly cookie prevents. That would need a server of our own between the app and Supabase. Instead: the site runs only its own scripts (`public/_headers`), a sign-in key works for one hour before it is renewed, and removing someone's access works at once.

Approved by: ____________________ Date: ____________

## Phase 2: speed and polish

| # | Point | State | Notes |
|---|---|---|---|
| 10 | Redis cache | Not needed now | People, products and accounts are read once after sign-in and kept in memory. The app has no server of its own where Redis could run |
| 11 | Debounce search | Done | Only the Ledger search asks the server, 0.3 seconds after the last key. The others search what is already loaded |
| 12 | Lazy images | Not needed now | There are no photos. Comes with photos of receipts, if Rtmart wants them |
| 13 | WebP photos | Not needed now | The same |
| 14 | Pages for long lists | Done | 50 at a time with "Show older", or one day, month or person at a time |
| 15 | No repeated queries | **Open**, small | The dashboard asks once for each section, which is fine for two. 12 links between tables have no index yet |
| 16 | Brotli | Check when live | Cloudflare does this by itself. The app is 893 KB, or 194 KB with Brotli |
| 17 | Skeleton loaders | **Open** | Now the text "Loading…" |
| 18 | Optimistic updates | Not for money | "Saved" may only appear when the server has really saved it |
| 19 | No layout jumps | **Open** | Comes with 17 |
| 20 | Every screen size | Done | Computer and phone are tested automatically. Tablet sizes were checked once, on 25 December 2026 |
| 21 | Helpful empty screens | **Open**, small | Every list says when it is empty; some do not say what to do next |
| 22 | Light transitions | **Open** | None yet |

## Phase 3: scale

| # | Point | State | Start when |
|---|---|---|---|
| 23 | Stateless servers | Already so | The app is only files, and Supabase does the rest |
| 24 | Job queue | No | Something takes longer than a user can wait, for example sending many emails |
| 25 | Idempotency keys | Already so | Built early, because money must never be saved twice |
| 26 | More instances | No | Cloudflare serves the files worldwide. A bigger Supabase plan comes first |
| 27 | Load balancing | No | The same |
| 28 | Circuit breakers | No | There is an outside service besides Supabase |
| 29 | OpenTelemetry tracing | No | Requests pass through more than one service of our own |
| 30 | Tests of whole journeys | Already so | `npm run test:e2e` and `npm run test:ui` |
| 31 | Automatic rollback | No | Updates come more often than one person can watch. By hand now: Cloudflare > Deployments > Rollback |
| 32 | p95 speed and alerts | No | Screens feel slow, or many people depend on it at the same time |

## Rules for changes

- Say which phase and which points a change belongs to before writing it.
- Nothing from phase 3 before its "Start when".
- A problem with security, backups or correct data goes before everything else.
