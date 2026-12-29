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

The app does not clear the database during startup. The SQLite database is
stored under `DATA_DIR` (by default, `./data`), so persistence depends on that
directory being on persistent storage. **Render free services have an ephemeral
filesystem and no persistent disk; this SQLite database can be lost on a
restart or redeploy.** Before using the election for real voting, attach a
persistent disk on a supported plan or migrate to an external persistent
database. Keep `DATA_DIR` pointed at the same storage location. The dashboard's
test-data reset is a separate manual action that requires the admin password
and explicit confirmation.

### Render persistent-disk setup

Render's free web service plan does not provide persistent disks. Upgrade the
service to a plan that supports disks, then add a disk in the service's **Disks**
settings with mount path `/var/data`. Set the service environment variable
`DATA_DIR` to exactly `/var/data` and deploy. Confirm the startup log reports
`Database: /var/data/ivssu-election.sqlite` before creating the admin account
or entering election data. Do not change the mount path or remove the disk after
that.

If a previous deploy already lost its ephemeral database and no backup exists,
the former admin account and election data cannot be recovered from the new
empty database. The first start using the new disk will require admin setup
once; subsequent deploys will keep that account and data on the disk.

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
