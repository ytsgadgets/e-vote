import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ivssu-election-test-'));
const admin = { value: '' };
const firstVoter = { value: '' };
const secondVoter = { value: '' };
const registeredVoter = { value: '' };
const recoveredAdmin = { value: '' };
let serverProcess;

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

async function call(base, pathname, { method = 'GET', body, jar = { value: '' } } = {}) {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(jar.value ? { cookie: jar.value } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  for (const rawCookie of response.headers.getSetCookie?.() || []) {
    const pair = rawCookie.split(';')[0];
    const name = pair.split('=')[0];
    jar.value = jar.value
      .split('; ')
      .filter((item) => item && item.split('=')[0] !== name)
      .concat(pair)
      .join('; ');
  }
  let data = {};
  try {
    data = await response.json();
  } catch {
    data = {};
  }
  return { status: response.status, data, cookieHeader: response.headers.get('set-cookie') || '' };
}

async function waitForServer(base, output) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (serverProcess.exitCode !== null) throw new Error(`Test server exited early:\n${output()}`);
    try {
      const response = await fetch(`${base}/api/health`);
      if (response.ok) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }
  throw new Error(`Test server did not start:\n${output()}`);
}

try {
  const renderGuardDataDir = path.join(temp, 'render-guard-data');
  const renderGuard = spawnSync(process.execPath, ['server.js'], {
    cwd: root,
    env: {
      ...process.env,
      RENDER_SERVICE_ID: 'test-render-service',
      DATABASE_URL: '',
      DATA_DIR: renderGuardDataDir,
    },
    encoding: 'utf8',
  });
  assert.notEqual(renderGuard.status, 0);
  assert.match(renderGuard.stderr, /DATABASE_URL is required on Render/);
  assert.equal(fs.existsSync(renderGuardDataDir), false);
  console.log('PASS — Render refuses to start on ephemeral SQLite without DATABASE_URL');

  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  let log = '';
  serverProcess = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(port),
      PUBLIC_URL: base,
      COOKIE_SECURE: 'false',
      DATA_DIR: path.join(temp, 'data'),
      DATABASE_URL: '',
      RENDER_SERVICE_ID: '',
      ELECTION_ROSTER_SECRET: 'test-only-secret-with-at-least-32-characters',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serverProcess.stdout.on('data', (chunk) => {
    log += chunk.toString();
  });
  serverProcess.stderr.on('data', (chunk) => {
    log += chunk.toString();
  });
  await waitForServer(base, () => log);

  const home = await fetch(base);
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-type'), /text\/html/);
  assert.match(home.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.match(await home.text(), /IVSSU Elections/);
  assert.equal((await fetch(`${base}/admin`)).status, 200);

  const publicStart = await call(base, '/api/election');
  assert.equal(publicStart.status, 200);
  assert.equal(publicStart.data.election.status, 'draft');
  assert.equal(publicStart.data.election.candidates.length, 7);
  assert.equal(publicStart.data.election.results, null);
  assert.equal((await call(base, '/api/voter/session')).data.voter, null);

  const setupStatus = await call(base, '/api/admin/setup-status');
  assert.equal(setupStatus.data.setup_required, true);
  assert.equal(setupStatus.data.recovery_available, true);
  const setupCodeMatch = log.match(/\[setup\] One-time admin setup\/recovery code \(valid for 30 minutes\): ([A-Za-z0-9_-]+)/);
  assert.ok(setupCodeMatch, 'startup logs should contain a one-time admin setup code');
  assert.equal((await call(base, '/api/admin/login', {
    method: 'POST',
    body: { email: 'committee@example.test', password: 'TestAdmin2026!Secure' },
  })).status, 503);
  const rejectedSetup = await call(base, '/api/admin/setup', {
    method: 'POST',
    body: {
      setup_code: 'incorrect-code',
      name: 'IVSSU Test Committee',
      email: 'committee@example.test',
      password: 'TestAdmin2026!Secure',
      confirm_password: 'TestAdmin2026!Secure',
    },
  });
  assert.equal(rejectedSetup.status, 401);
  const createdAdmin = await call(base, '/api/admin/setup', {
    method: 'POST',
    body: {
      setup_code: setupCodeMatch[1],
      name: 'IVSSU Test Committee',
      email: 'committee@example.test',
      password: 'TestAdmin2026!Secure',
      confirm_password: 'TestAdmin2026!Secure',
    },
    jar: admin,
  });
  assert.equal(createdAdmin.status, 201);
  assert.match(createdAdmin.cookieHeader, /HttpOnly/i);
  assert.equal((await call(base, '/api/admin/setup-status')).data.setup_required, false);
  await call(base, '/api/admin/logout', { method: 'POST', body: {}, jar: admin });
  assert.equal((await call(base, '/api/admin/session')).data.admin, null);
  assert.equal((await call(base, '/api/admin/election')).status, 401);
  const login = await call(base, '/api/admin/login', {
    method: 'POST',
    body: { email: 'committee@example.test', password: 'TestAdmin2026!Secure' },
    jar: admin,
  });
  assert.equal(login.status, 200);
  assert.match(login.cookieHeader, /HttpOnly/i);
  assert.match(login.cookieHeader, /SameSite=Strict/i);

  const prematureOpen = await call(base, '/api/admin/election/status', {
    method: 'PATCH',
    body: { status: 'open' },
    jar: admin,
  });
  assert.equal(prematureOpen.status, 409);

  const registration = await call(base, '/api/voter/register', {
    method: 'POST',
    body: {
      name: 'Chika Member',
      email: 'chika@example.test',
      matric_number: 'SSU/2024/003',
    },
  });
  assert.equal(registration.status, 201);
  assert.equal(registration.data.status, 'pending');
  assert.equal(registration.data.credentials.email, 'chika@example.test');
  assert.match(registration.data.credentials.password, /^\d{5}$/);
  const duplicateEmailRegistration = await call(base, '/api/voter/register', {
    method: 'POST',
    body: {
      name: 'Duplicate Email',
      email: 'CHIKA@example.test',
      matric_number: 'SSU/2024/009',
    },
  });
  assert.equal(duplicateEmailRegistration.status, 409);
  const malformedPasswordLogin = await call(base, '/api/voter/login', {
    method: 'POST',
    body: { email: 'chika@example.test', password: '1234' },
  });
  assert.equal(malformedPasswordLogin.status, 401);
  const duplicateRegistration = await call(base, '/api/voter/register', {
    method: 'POST',
    body: {
      name: 'Duplicate Chika',
      email: 'duplicate@example.test',
      matric_number: 'ssu/2024/003',
    },
  });
  assert.equal(duplicateRegistration.status, 409);
  const pendingLogin = await call(base, '/api/voter/login', {
    method: 'POST',
    body: registration.data.credentials,
    jar: registeredVoter,
  });
  assert.equal(pendingLogin.status, 403);

  const now = Date.now();
  const schedule = {
    registration_open: true,
    registration_closes_at: new Date(now + 120_000).toISOString(),
    voting_starts_at: new Date(now + 180_000).toISOString(),
    voting_closes_at: new Date(now + 300_000).toISOString(),
  };
  const invalidSchedule = await call(base, '/api/admin/election/schedule', {
    method: 'PATCH',
    body: { ...schedule, voting_closes_at: new Date(now + 150_000).toISOString() },
    jar: admin,
  });
  assert.equal(invalidSchedule.status, 400);
  const savedSchedule = await call(base, '/api/admin/election/schedule', {
    method: 'PATCH',
    body: schedule,
    jar: admin,
  });
  assert.equal(savedSchedule.status, 200);
  assert.equal(savedSchedule.data.voting_starts_at, schedule.voting_starts_at);
  const closedRegistration = await call(base, '/api/admin/election/schedule', {
    method: 'PATCH',
    body: { ...schedule, registration_open: false },
    jar: admin,
  });
  assert.equal(closedRegistration.status, 200);
  assert.equal(
    (await call(base, '/api/voter/register', {
      method: 'POST',
      body: {
        name: 'Late Applicant',
        email: 'late@example.test',
        matric_number: 'SSU/2024/004',
      },
    })).status,
    409,
  );
  assert.equal((await call(base, '/api/admin/election/schedule', {
    method: 'PATCH',
    body: schedule,
    jar: admin,
  })).status, 200);
  const rejectedRegistration = await call(base, '/api/voter/register', {
    method: 'POST',
    body: {
      name: 'Dayo Applicant',
      email: 'dayo@example.test',
      matric_number: 'SSU/2024/004',
    },
  });
  assert.equal(rejectedRegistration.status, 201);

  const addedCandidate = await call(base, '/api/admin/candidates', {
    method: 'POST',
    body: { name: 'Temporary Candidate', office: 'President' },
    jar: admin,
  });
  assert.equal(addedCandidate.status, 201);
  const addedCandidateId = addedCandidate.data.candidate.id;
  const samePostCandidate = await call(base, '/api/admin/candidates', {
    method: 'POST',
    body: { name: 'Another Temporary Candidate', office: 'President' },
    jar: admin,
  });
  assert.equal(samePostCandidate.status, 201);
  const unknownPost = await call(base, '/api/admin/candidates', {
    method: 'POST',
    body: { name: 'Unlisted Post Candidate', office: 'Welfare Officer' },
    jar: admin,
  });
  assert.equal(unknownPost.status, 400);
  assert.equal((await call(base, `/api/admin/candidates/${addedCandidateId}`, {
    method: 'PATCH',
    body: { name: 'Updated Temporary Candidate', office: 'Treasurer' },
    jar: admin,
  })).status, 200);
  assert.equal((await call(base, `/api/admin/candidates/${addedCandidateId}`, {
    method: 'DELETE',
    jar: admin,
  })).status, 200);
  assert.equal((await call(base, `/api/admin/candidates/${samePostCandidate.data.candidate.id}`, {
    method: 'DELETE',
    jar: admin,
  })).status, 200);

  const issue = await call(base, '/api/admin/voters', {
    method: 'POST',
    body: {
      members: [
        { name: 'Ada Member', matric_number: 'SSU/2024/001', email: 'ada@example.test' },
        { name: 'Bola Member', matric_number: 'SSU/2024/002', email: 'bola@example.test' },
      ],
    },
    jar: admin,
  });
  assert.equal(issue.status, 201, JSON.stringify(issue.data));
  const [ada, bola] = issue.data.credentials;
  assert.equal(ada.email, 'ada@example.test');
  assert.equal(bola.email, 'bola@example.test');
  assert.match(ada.password, /^\d{5}$/);
  assert.match(bola.password, /^\d{5}$/);

  const duplicateMatric = await call(base, '/api/admin/voters', {
    method: 'POST',
    body: { members: [{ name: 'Ada Duplicate', matric_number: 'ssu/2024/001', email: 'ada-duplicate@example.test' }] },
    jar: admin,
  });
  assert.equal(duplicateMatric.status, 409);
  const applicants = await call(base, '/api/admin/election', { jar: admin });
  assert.equal(applicants.data.stats.pending, 2);
  const applicant = applicants.data.voters.find((voter) => voter.name === 'Chika Member');
  assert.equal(applicant.registration_status, 'pending');
  assert.equal(applicant.email, 'chika@example.test');
  assert.equal(applicant.matric_number, 'SSU/2024/003');
  const rejectedApplicant = applicants.data.voters.find((voter) => voter.name === 'Dayo Applicant');
  assert.equal((await call(base, `/api/admin/voters/${rejectedApplicant.id}/approval`, {
    method: 'PATCH',
    body: { status: 'rejected' },
    jar: admin,
  })).status, 200);
  assert.equal((await call(base, '/api/voter/login', {
    method: 'POST',
    body: rejectedRegistration.data.credentials,
  })).status, 401);
  const approvedApplicant = await call(base, `/api/admin/voters/${applicant.id}/approval`, {
    method: 'PATCH',
    body: { status: 'approved' },
    jar: admin,
  });
  assert.equal(approvedApplicant.status, 200);
  const approvedLogin = await call(base, '/api/voter/login', {
    method: 'POST',
    body: registration.data.credentials,
    jar: registeredVoter,
  });
  assert.equal(approvedLogin.status, 200);
  await call(base, '/api/voter/logout', { method: 'POST', body: {}, jar: registeredVoter });

  const roster = await call(base, '/api/admin/election', { jar: admin });
  assert.equal(roster.data.voters.length, 4);
  assert.ok(roster.data.voters.every((voter) => voter.matric_number));
  assert.equal(Object.hasOwn(roster.data.voters[0], 'voter_id'), false);
  assert.equal(Object.hasOwn(roster.data.voters[0], 'has_voted'), false);

  const deniedBallot = await call(base, '/api/voter/ballot', {
    method: 'POST',
    body: { choices: [] },
  });
  assert.equal(deniedBallot.status, 401);

  for (const candidate of roster.data.candidates) {
    const screened = await call(base, `/api/admin/candidates/${candidate.id}/screening`, {
      method: 'PATCH',
      body: { status: 'cleared' },
      jar: admin,
    });
    assert.equal(screened.status, 200);
  }
  const scheduledStart = Date.now() + 5000;
  const liveSchedule = await call(base, '/api/admin/election/schedule', {
    method: 'PATCH',
    body: {
      registration_open: true,
      registration_closes_at: new Date(scheduledStart - 1500).toISOString(),
      voting_starts_at: new Date(scheduledStart).toISOString(),
      voting_closes_at: new Date(scheduledStart + 60_000).toISOString(),
    },
    jar: admin,
  });
  assert.equal(liveSchedule.status, 200);
  const scheduledCandidateId = roster.data.candidates[0].id;
  assert.equal((await call(base, `/api/admin/candidates/${scheduledCandidateId}/screening`, {
    method: 'PATCH',
    body: { status: 'pending' },
    jar: admin,
  })).status, 200);
  const beforeScheduledStart = await call(base, '/api/election');
  assert.equal(beforeScheduledStart.data.election.status, 'draft');
  assert.equal(beforeScheduledStart.data.election.registration_open, true);
  await new Promise((resolve) => setTimeout(resolve, 3700));
  const afterRegistrationClose = await call(base, '/api/election');
  assert.equal(afterRegistrationClose.data.election.status, 'draft');
  assert.equal(afterRegistrationClose.data.election.registration_open, false);
  assert.equal((await call(base, '/api/voter/register', {
    method: 'POST',
    body: {
      name: 'Too Late',
      email: 'late@example.test',
      matric_number: 'SSU/2024/005',
    },
  })).status, 409);
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const heldForScreening = await call(base, '/api/election');
  assert.equal(heldForScreening.data.election.status, 'draft');
  assert.equal(heldForScreening.data.election.registration_open, false);
  assert.equal((await call(base, `/api/admin/candidates/${scheduledCandidateId}/screening`, {
    method: 'PATCH',
    body: { status: 'cleared' },
    jar: admin,
  })).status, 200);
  const scheduledOpen = await call(base, '/api/election');
  assert.equal(scheduledOpen.data.election.status, 'open');
  assert.equal(scheduledOpen.data.election.registration_open, false);

  const voterLogin = await call(base, '/api/voter/login', {
    method: 'POST',
    body: { email: ada.email, password: ada.password },
    jar: firstVoter,
  });
  assert.equal(voterLogin.status, 200);
  assert.match(voterLogin.cookieHeader, /HttpOnly/i);
  assert.match(voterLogin.cookieHeader, /SameSite=Strict/i);
  const voterSession = await call(base, '/api/voter/session', { jar: firstVoter });
  const choices = voterSession.data.election.candidates.map((candidate) => ({
    office: candidate.office,
    candidate_id: candidate.id,
  }));
  const malformed = await call(base, '/api/voter/ballot', {
    method: 'POST',
    body: { choices: [choices[0], choices[0]] },
    jar: firstVoter,
  });
  assert.equal(malformed.status, 400);

  const parallelBallots = await Promise.all([
    call(base, '/api/voter/ballot', { method: 'POST', body: { choices }, jar: firstVoter }),
    call(base, '/api/voter/ballot', { method: 'POST', body: { choices }, jar: firstVoter }),
  ]);
  assert.deepEqual(parallelBallots.map((result) => result.status).sort(), [200, 409]);
  const votedStatus = await call(base, '/api/voter/session', { jar: firstVoter });
  assert.equal(votedStatus.data.voter.has_voted, true);

  const secondLogin = await call(base, '/api/voter/login', {
    method: 'POST',
    body: { email: bola.email, password: bola.password },
    jar: secondVoter,
  });
  assert.equal(secondLogin.status, 200);
  const secondSession = await call(base, '/api/voter/session', { jar: secondVoter });
  const abstentions = [...new Set(secondSession.data.election.candidates.map((candidate) => candidate.office))].map(
    (office) => ({ office, candidate_id: null }),
  );
  assert.equal(
    (
      await call(base, '/api/voter/ballot', {
        method: 'POST',
        body: { choices: abstentions },
        jar: secondVoter,
      })
    ).status,
    200,
  );

  assert.equal(
    (
      await call(base, '/api/admin/election/status', {
        method: 'PATCH',
        body: { status: 'closed' },
        jar: admin,
      })
    ).status,
    200,
  );
  const published = await call(base, '/api/election');
  assert.equal(published.data.election.status, 'closed');
  assert.equal(published.data.election.results.ballots, 2);
  assert.equal(published.data.election.results.offices[0].candidates[0].votes, 1);
  assert.equal(published.data.election.results.offices[0].abstentions, 1);
  assert.equal(
    (
      await call(base, '/api/admin/election/status', {
        method: 'PATCH',
        body: { status: 'open' },
        jar: admin,
      })
    ).status,
    409,
  );
  const legacyVoterId = 'IVSSU-OLD-1234-5678';
  const legacyAccessCode = 'ACCESS-OLD-1234-5678';
  const hashCode = (value) => createHash('sha256').update(value).digest('hex');
  const testDb = new DatabaseSync(path.join(temp, 'data', 'ivssu-election.sqlite'));
  try {
    const legacyUpdate = testDb.prepare(
      'UPDATE voters SET email = ?, voter_key_hash = ?, access_hash = ? WHERE email = ?',
    ).run('', hashCode(legacyVoterId), hashCode(legacyAccessCode), bola.email);
    assert.equal(legacyUpdate.changes, 1);
  } finally {
    testDb.close();
  }
  assert.equal((await call(base, '/api/voter/login', {
    method: 'POST',
    body: { voter_id: legacyVoterId, access_code: legacyAccessCode },
  })).status, 200, 'previously issued voter credentials must remain usable');
  console.log('PASS — previously issued voter credentials remain usable after the auth update');
  const failedReset = await call(base, '/api/admin/election/reset', {
    method: 'POST',
    body: { password: 'WrongPassword2026!', confirmation: 'RESET ELECTION' },
    jar: admin,
  });
  assert.equal(failedReset.status, 401);
  assert.equal((await call(base, '/api/election')).data.election.status, 'closed');
  const reset = await call(base, '/api/admin/election/reset', {
    method: 'POST',
    body: { password: 'TestAdmin2026!Secure', confirmation: 'RESET ELECTION' },
    jar: admin,
  });
  assert.equal(reset.status, 200);
  const resetElection = await call(base, '/api/election');
  assert.equal(resetElection.data.election.status, 'draft');
  assert.equal(resetElection.data.election.registration_open, true);
  assert.equal(resetElection.data.election.voting_starts_at, null);
  assert.equal(resetElection.data.election.results, null);
  assert.equal(resetElection.data.election.candidates.length, 7);
  assert.ok(resetElection.data.election.candidates.every((candidate) => candidate.screening_status === 'pending'));
  const resetAdminData = await call(base, '/api/admin/election', { jar: admin });
  assert.equal(resetAdminData.data.voters.length, 0);
  assert.equal(resetAdminData.data.stats.voted, 0);
  assert.equal((await call(base, '/api/admin/session', { jar: admin })).data.admin.email, 'committee@example.test');
  assert.equal((await call(base, '/api/voter/session', { jar: firstVoter })).data.voter, null);

  console.log('PASS — public election is seeded and held in draft');
  console.log('PASS — first admin setup requires a one-time code and creates a secure session');
  console.log('PASS — self-registration approval, schedules, candidate management and secure sessions');
  console.log('PASS — scheduled registration closure and automatic voting start');
  console.log('PASS — duplicate/invalid ballot refusal and single-ballot database rule');
  console.log('PASS — abstentions, turnout and results publication after close');
  console.log('PASS — guarded data reset removes election data while preserving admin access');

  const previousProcess = serverProcess;
  previousProcess.kill();
  await new Promise((resolve) => previousProcess.once('exit', resolve));

  const recoveryPort = await freePort();
  const recoveryBase = `http://127.0.0.1:${recoveryPort}`;
  let recoveryLog = '';
  serverProcess = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(recoveryPort),
      PUBLIC_URL: recoveryBase,
      COOKIE_SECURE: 'false',
      DATA_DIR: path.join(temp, 'data'),
      DATABASE_URL: '',
      RENDER_SERVICE_ID: '',
      ELECTION_ROSTER_SECRET: 'test-only-secret-with-at-least-32-characters',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serverProcess.stdout.on('data', (chunk) => {
    recoveryLog += chunk.toString();
  });
  serverProcess.stderr.on('data', (chunk) => {
    recoveryLog += chunk.toString();
  });
  await waitForServer(recoveryBase, () => recoveryLog);
  const recoveryCodeMatch = recoveryLog.match(
    /\[setup\] One-time admin setup\/recovery code \(valid for 30 minutes\): ([A-Za-z0-9_-]+)/,
  );
  assert.ok(recoveryCodeMatch, 'restarted server should issue a new recovery code');
  assert.equal((await call(recoveryBase, '/api/admin/setup-status')).data.setup_required, false);
  assert.equal((await call(recoveryBase, '/api/admin/login', {
    method: 'POST',
    body: { email: 'committee@example.test', password: 'TestAdmin2026!Secure' },
  })).status, 200, 'restarting the app must preserve the existing admin account');
  const recovered = await call(recoveryBase, '/api/admin/recover', {
    method: 'POST',
    body: {
      setup_code: recoveryCodeMatch[1],
      name: 'Recovered IVSSU Committee',
      email: 'recovered@example.test',
      password: 'RecoveredAdmin2026!Secure',
      confirm_password: 'RecoveredAdmin2026!Secure',
    },
    jar: recoveredAdmin,
  });
  assert.equal(recovered.status, 200);
  assert.equal((await call(recoveryBase, '/api/admin/session', { jar: recoveredAdmin })).data.admin.email, 'recovered@example.test');
  assert.equal((await call(recoveryBase, '/api/admin/setup-status')).data.recovery_available, false);
  assert.equal((await call(recoveryBase, '/api/admin/login', {
    method: 'POST',
    body: { email: 'committee@example.test', password: 'TestAdmin2026!Secure' },
  })).status, 401);
  assert.equal((await call(recoveryBase, '/api/admin/login', {
    method: 'POST',
    body: { email: 'recovered@example.test', password: 'RecoveredAdmin2026!Secure' },
  })).status, 200);
  console.log('PASS — app restart preserves the existing admin account');
  console.log('PASS — one-time recovery resets the existing admin and revokes prior credentials');
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  if (serverProcess && serverProcess.exitCode === null) {
    serverProcess.kill();
    await new Promise((resolve) => serverProcess.once('exit', resolve));
  }
  fs.rmSync(temp, { recursive: true, force: true });
}
