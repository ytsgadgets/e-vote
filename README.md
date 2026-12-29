# IVSSU E-Voting System

Standalone e-voting project for the Ife Varsity Saki Students' Union (IVSSU)
Central Executives Council election. This project lives independently of the
Vyrinth website.

## Run locally

Requires Node.js 22.5 or newer. No npm packages are required; the server uses
Node's built-in HTTP, crypto, and SQLite modules.

```powershell
Set-Location "C:\Users\Vyrinth C.E.O\Desktop\Vyrinth-Workspace\IVSSU-EVoting-System"
Copy-Item .env.example .env
```

Edit `.env` and set `ELECTION_ROSTER_SECRET` to a generated random value:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Keep the roster secret private and stable for the election. The server stores
student numbers as keyed hashes to prevent registering the same student twice.
They are also encrypted with this secret so the committee can verify applicants.
Losing or changing it prevents duplicate detection against the existing roster
and decryption of stored student numbers.

Start the app:

```powershell
npm.cmd start
```

Open <http://localhost:4170>. The public voter portal is `/`; the committee
dashboard is `/admin`. On first setup, `/admin` asks for the committee name,
email, and a strong password. Enter the one-time setup code printed in the
server startup logs. The code expires after 30 minutes and is consumed when
used. To recover a forgotten admin password, restart the service and use the
new one-time recovery code from its startup logs. Restrict access to those logs.

The app uses SQLite under `DATA_DIR` (by default, `./data`) and does not clear
the database during startup. It no longer connects to PostgreSQL. The
dashboard's test-data reset is a separate manual action that requires the admin
password and explicit confirmation.

### Shared-host deployment (including LyHosting)

Before deploying, confirm that your hosting plan supports long-running Node.js
applications and provides **Node.js 22.9.0 or newer**. The app uses Node's
built-in SQLite module. A PHP-only plan or an older Node.js version cannot run
this app unmodified.

Set the app's `DATA_DIR` to an absolute, writable directory that persists across
app restarts and deployments. Prefer a private directory outside the public
website/document root, for example `/home/CPANEL_USERNAME/ivssu-data`; replace
the example username with the path shown in your hosting control panel. Keep
the app's `ELECTION_ROSTER_SECRET` stable and private as well. Configure the
hosting panel's Node.js application to start `server.js` and use its assigned
`PORT`. The exact panel steps vary by provider and plan.

The SQLite database and election records persist only while the configured
storage directory is retained by the host. Back it up regularly and verify
those backups. This SQLite-only build refuses to start on Render to avoid
silently creating an ephemeral database there.

Members can register from the voter portal while registration is open. Each
applicant receives their email and a cryptographically generated 5-digit
numeric password once, but remains pending until the committee verifies their
details against the union-member list and approves them in the dashboard. The
committee can also add candidates, edit their positions using the official post
dropdown, record screening decisions, and issue email/password credentials
directly. Members with credentials issued before this update can still use the
secondary existing-credentials sign-in option. Multiple aspirants may be added
for the same post.

In the dashboard, set the registration close time and optional voting start and
close times. The server enforces these deadlines on every request; a background
scheduler is not needed. Voting can also be opened or closed manually. Results
are published when voting closes, including at a scheduled close time.

To clear test data, use **Danger zone → Clear test election data** in the admin
dashboard. It requires the current admin password and the exact phrase
`RESET ELECTION`. This permanently removes registrations, voters, ballots,
schedules, screening changes, and candidate edits, then restores the original
seven candidates. Admin accounts and sessions are retained; the reset is
recorded in the audit log.

## Included election data

The app starts with aspirants from the supplied notice, all marked **Pending
screening**:

- Olayiwola Peace — President
- Adedokun Charity Adesewa — Vice President
- Balogun Ibrahim — General Secretary
- Soliu Muhammed Olayide — Assistant General Secretary
- Fehintola Ebenezer — Financial Secretary
- AbdulRaheem Mahmud Ayomide — Treasurer
- Oyewoade Isaac Tolulope — Public Relations Officer

Screening is scheduled for 7:00 PM WAT on Tuesday, 29 December 2026. The election
can be scheduled from the dashboard. A scheduled start only activates after all
candidate screening is complete and at least one approved voter is eligible;
otherwise the election remains in draft for the committee to resolve.

## Security and operational limits

- Student/matric numbers are HMAC-hashed for duplicate detection and encrypted
  for committee review. Voter passwords are generated with cryptographic
  randomness; only password hashes are stored.
- Login attempts are rate-limited. Admin and voter sessions use separate,
  short-lived `HttpOnly`, `SameSite=Strict` cookies.
- A database uniqueness constraint and one transaction enforce at most one
  recorded ballot per voter credential. Screening and the voter register lock
  when voting opens. Results are withheld until the election is closed.
- Voter participation and ballot choices are separate database records; the
  admin UI reports aggregate turnout rather than which individual voted.

This is a standalone election workflow, not a certified end-to-end verifiable
voting system. Ballot/participation separation is not cryptographic
unlinkability: a privileged server or database operator may correlate metadata.
The committee must verify the official student roster and distribute each
credential privately. Use HTTPS in production, protect and back up the database
and roster secret, and obtain an independent security review before using this
for a binding election.

Run the focused API integration checks with:

```powershell
npm.cmd test
```
