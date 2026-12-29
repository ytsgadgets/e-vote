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

Edit `.env` and set `ADMIN_PASSWORD` to a strong password and
`ELECTION_ROSTER_SECRET` to a generated random value:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Keep the roster secret private and stable for the election. The server stores
student numbers as keyed hashes to prevent registering the same student twice.
Losing or changing the secret prevents duplicate detection against the existing
roster.

Start the app:

```powershell
npm.cmd start
```

Open <http://localhost:4170>. The public voter portal is `/`; the committee
dashboard is `/admin`. The first admin account is created from the `.env`
values only when the database has no admin account. Voting starts in **Draft**;
the committee must record screening decisions and explicitly open the election.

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
is not automatically opened, and the committee must confirm eligibility after
screening.

## Security and operational limits

- Student/matric numbers are HMAC-hashed and unique per election. Voter IDs and
  one-time access codes are cryptographically random; only hashes are stored.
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
