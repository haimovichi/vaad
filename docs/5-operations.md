# Running the app for other people: backups, sign-in email, go-live checklist

Written for the owner of the service. Nothing here contains real names, accounts or keys.

## 1. Backups (three layers)

| Layer | What it covers | Who runs it | How often |
|---|---|---|---|
| Supabase daily backups | the whole database | Supabase (needs the **Pro** plan; the free plan has none) | daily, kept 7 days |
| `scripts/backup-db.ps1` | the whole database, to a folder you choose (your own storage, outside Supabase) | you (Task Scheduler) | daily or weekly |
| **עוד → גיבוי** in the app | one building, as a JSON file the committee can keep | the building's committee | monthly, after the bank update |

The first two protect you from losing everything (a mistake, a bad migration, a Supabase incident). The third lets each building keep its own copy and is also the way to move one building to another database.

### Setting up the full backup

1. Install the PostgreSQL client tools: `winget install PostgreSQL.PostgreSQL` (only the command-line tools are needed).
2. In Supabase: Project Settings → Database → Connection string → *URI*. Put it in the environment of the shell, never in a file in the repository:
   `$env:VAAD_DB_URL = 'postgresql://postgres:<password>@db.<project>.supabase.co:5432/postgres'`
3. Run it once by hand and look at the file it makes: `.\scripts\backup-db.ps1 -To 'G:\My Drive\vaad-backups' -Keep 30`
4. Schedule it (Task Scheduler → Create Task → Action: `pwsh -File <path>\scripts\backup-db.ps1 -To '<folder>'`; the connection string can be stored as a user environment variable for the task).
5. The folder holds personal data: private folder only, never in the repository.

### Restoring (practise this once, on an empty scratch project, before you need it)

1. Create a new empty Supabase project (the free plan is enough for a rehearsal).
2. Apply `supabase/schema.sql` in its SQL editor (this creates the tables, functions and rules).
3. Restore the data only: `pg_restore --data-only --disable-triggers --no-owner -d "<scratch connection string>" vaad-db-<date>.dump`
4. Check: the number of rows per table equals the production one, the app signs in against the scratch project (change `app/config.js` locally, do not commit it).

For one building only, use the in-app backup file with `npm run restore` (see the README); `npm run test:backup` proves it restores every row.

## 2. Sign-in email (Supabase → Authentication)

People sign in with a one-time code sent by email. The built-in Supabase sender is limited to a few emails an hour and is meant for testing only. Before other people use the app:

1. **Own sender.** Create an account with an email provider (Resend, Brevo or similar), verify your domain there (it gives you DNS records: SPF, DKIM), then Supabase → Project Settings → Authentication → SMTP Settings → enable custom SMTP with the provider's host, port, user, password and a sender address on your domain.
2. **Template.** Authentication → Email Templates → *Magic Link* (this is the one `signInWithOtp` sends). The app asks for the code, so the message must show it:
   ```html
   <h2>קוד הכניסה שלך לועד הבית</h2>
   <p>הקוד: <strong>{{ .Token }}</strong></p>
   <p>הקוד תקף לזמן קצר. אם לא ביקשת להיכנס, אפשר להתעלם מהמייל.</p>
   ```
3. **URLs.** Authentication → URL Configuration: *Site URL* = the address of the app; *Redirect URLs* = the same address with `index.html`.
4. **Limits.** Authentication → Rate Limits: leave the per-hour email limit at what your provider allows; keep the code lifetime short (the default of an hour is acceptable; 15 minutes is better).
5. **Test.** Sign in with an address that is not yours (a second mailbox), check it arrives in the inbox and not in spam, and that the code works.

Note: the app asks Supabase to create an account for any address that asks for a code (`shouldCreateUser`). That account has no access to anything: data is open only to people recorded as a member, manager or tenant of a building. It does mean strangers can make the service send emails to an address; the rate limits above are what stops abuse.

## 3. Before strangers use it: what is in the code and what is yours

| Item | Status |
|---|---|
| Rules in the database for every table and function; tests for each role | in the code (`npm test`, 900+ checks) |
| The staff cannot write the people tables directly; only through the checked functions | in the code |
| One save of a person is one transaction | in the code |
| Scripts only from the app itself (CSP), libraries hosted with the app, no unpatched xlsx | in the code |
| Privacy policy and terms of use shown in the app, agreement recorded at first sign-in | drafted in the code; **needs a lawyer's review** |
| Full backups outside Supabase, restore tried once | script and guide here; **you run and rehearse it** |
| Supabase Pro plan | **you** (Organization → Billing) |
| Own email sender and template | **you**, steps above |
| Business registration (עוסק) and invoicing | **you** |
| Privacy law: is the database registrable, who is the data controller, how long data is kept, how people ask for deletion | **you with a lawyer** |
