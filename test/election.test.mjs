import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ivssu-election-test-'));
const admin = { value: '' };
const firstVoter = { value: '' };
const secondVoter = { value: '' };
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
      ADMIN_EMAIL: 'committee@example.test',
      ADMIN_NAME: 'IVSSU Test Committee',
      ADMIN_PASSWORD: 'TestAdmin2026!Secure',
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

  const issue = await call(base, '/api/admin/voters', {
    method: 'POST',
    body: {
      members: [
        { name: 'Ada Member', matric_number: 'SSU/2024/001' },
        { name: 'Bola Member', matric_number: 'SSU/2024/002' },
      ],
    },
    jar: admin,
  });
  assert.equal(issue.status, 201, JSON.stringify(issue.data));
  const [ada, bola] = issue.data.credentials;
  assert.notEqual(ada.voter_id, bola.voter_id);
  assert.notEqual(ada.access_code, bola.access_code);

  const duplicateMatric = await call(base, '/api/admin/voters', {
    method: 'POST',
    body: { members: [{ name: 'Ada Duplicate', matric_number: 'ssu/2024/001' }] },
    jar: admin,
  });
  assert.equal(duplicateMatric.status, 409);
  const roster = await call(base, '/api/admin/election', { jar: admin });
  assert.equal(roster.data.voters.length, 2);
  assert.equal(Object.hasOwn(roster.data.voters[0], 'matric_number'), false);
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
  const opened = await call(base, '/api/admin/election/status', {
    method: 'PATCH',
    body: { status: 'open' },
    jar: admin,
  });
  assert.equal(opened.status, 200);

  const voterLogin = await call(base, '/api/voter/login', {
    method: 'POST',
    body: { voter_id: ada.voter_id, access_code: ada.access_code },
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
    body: { voter_id: bola.voter_id, access_code: bola.access_code },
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

  console.log('PASS — public election is seeded and held in draft');
  console.log('PASS — admin access, screening gate, roster uniqueness and secure sessions');
  console.log('PASS — duplicate/invalid ballot refusal and single-ballot database rule');
  console.log('PASS — abstentions, turnout and results publication after close');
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
