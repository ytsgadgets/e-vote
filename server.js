import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDatabase } from './database.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(root, 'public');
const dataDir = path.resolve(root, process.env.DATA_DIR || './data');
const databaseUrl = String(process.env.DATABASE_URL || '').trim();
if (process.env.RENDER_SERVICE_ID && !databaseUrl) {
  throw new Error('DATABASE_URL is required on Render. Refusing to create a new ephemeral SQLite database.');
}
const database = await createDatabase({ databaseUrl, dataDir });
const { all, get, run, transaction } = database;
const databasePath = database.databasePath || 'Supabase PostgreSQL (DATABASE_URL)';
const port = Number(process.env.PORT || 4170);
const host = process.env.HOST || '127.0.0.1';
const cookieSecure = process.env.COOKIE_SECURE === 'true' || /^https:/i.test(process.env.PUBLIC_URL || '');
const electionSlug = 'ivssu-central-executives-2026';
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

await run(
  `INSERT OR IGNORE INTO elections (slug, title, organization, status, starts_at, screening_url)
   VALUES (?, ?, ?, 'draft', ?, ?)`,
  [
    electionSlug,
    'Central Executives Council Elections',
    "Ife Varsity Saki Students' Union (IVSSU)",
    '2026-12-29T19:00:00+01:00',
    'https://meet.google.com/ywu-opgk-pnd',
  ],
);

const electionId = (await get('SELECT id FROM elections WHERE slug = ?', [electionSlug])).id;
const initialCandidates = [
  ['President', 'Olayiwola Peace'],
  ['Vice President', 'Adedokun Charity Adesewa'],
  ['General Secretary', 'Balogun Ibrahim'],
  ['Assistant General Secretary', 'Soliu Muhammed Olayide'],
  ['Financial Secretary', 'Fehintola Ebenezer'],
  ['Treasurer', 'AbdulRaheem Mahmud Ayomide'],
  ['Public Relations Officer', 'Oyewoade Isaac Tolulope'],
];
const officialOffices = [...new Set(initialCandidates.map(([office]) => office))];
for (const [index, [office, name]] of initialCandidates.entries()) {
  await run(
    'INSERT OR IGNORE INTO candidates (election_id, office, name, sort_order) VALUES (?, ?, ?, ?)',
    [electionId, office, name, index + 1],
  );
}

const adminRecoveryWindowMs = 30 * 60 * 1000;
const adminRecoveryCode = crypto.randomBytes(32).toString('base64url');
const adminRecoveryCodeHash = crypto.createHash('sha256').update(adminRecoveryCode).digest('hex');
const adminRecoveryExpiresAt = Date.now() + adminRecoveryWindowMs;
let adminRecoveryAttempts = 0;
let adminRecoveryUsed = false;
console.warn(
  `[setup] One-time admin setup/recovery code (valid for 30 minutes): ${adminRecoveryCode}`,
);

class ApiError extends Error {
  constructor(status, message, code = 'error') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function passwordProblems(password) {
  const problems = [];
  if (password.length < 12) problems.push('at least 12 characters');
  if (!/[a-z]/.test(password)) problems.push('a lowercase letter');
  if (!/[A-Z]/.test(password)) problems.push('an uppercase letter');
  if (!/[0-9]/.test(password)) problems.push('a number');
  return problems;
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(password), salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

function verifyPassword(password, stored) {
  if (!stored) return false;
  const [scheme, salt, expected] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !expected) return false;
  const actual = crypto.scryptSync(String(password), Buffer.from(salt, 'hex'), 64, {
    N: 16384,
    r: 8,
    p: 1,
  });
  const wanted = Buffer.from(expected, 'hex');
  return actual.length === wanted.length && crypto.timingSafeEqual(actual, wanted);
}

function validateAdminCredentials(body) {
  const name = validateName(body.name, 'Administrator name');
  const email = String(body.email || '').trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    fail(400, 'Enter a valid committee email address.', 'bad_request');
  }
  const password = String(body.password || '');
  if (password.length > 256) fail(400, 'Password is too long.', 'bad_request');
  const problems = passwordProblems(password);
  if (problems.length) fail(400, `Password must include ${problems.join(', ')}.`, 'bad_request');
  if (password !== String(body.confirm_password || '')) {
    fail(400, 'The password confirmation does not match.', 'bad_request');
  }
  return { name, email, password };
}

function consumeAdminRecoveryCode(value) {
  if (adminRecoveryUsed || Date.now() >= adminRecoveryExpiresAt || adminRecoveryAttempts >= 5) {
    fail(410, 'This setup code has expired or has already been used. Redeploy to generate a new one.', 'setup_code_expired');
  }
  const actual = Buffer.from(sha256(String(value || '')), 'hex');
  const expected = Buffer.from(adminRecoveryCodeHash, 'hex');
  if (!crypto.timingSafeEqual(actual, expected)) {
    adminRecoveryAttempts += 1;
    fail(401, 'The setup/recovery code is incorrect.', 'invalid_setup_code');
  }
  adminRecoveryUsed = true;
}

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function matricHash(matricNumber) {
  const secret = process.env.ELECTION_ROSTER_SECRET || '';
  if (Buffer.byteLength(secret) < 32) {
    throw new ApiError(
      503,
      'Set ELECTION_ROSTER_SECRET to a stable random secret of at least 32 characters before issuing voter credentials.',
      'election_setup',
    );
  }
  return crypto.createHmac('sha256', secret).update(matricNumber.trim().toUpperCase()).digest('hex');
}

function encryptMatric(matricNumber) {
  const secret = process.env.ELECTION_ROSTER_SECRET || '';
  if (Buffer.byteLength(secret) < 32) {
    throw new ApiError(503, 'Registration is temporarily unavailable. Please contact the committee.', 'registration_setup');
  }
  const key = crypto.createHash('sha256').update(secret).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(matricNumber.trim().toUpperCase(), 'utf8'),
    cipher.final(),
  ]);
  return [iv, cipher.getAuthTag(), ciphertext].map((part) => part.toString('base64url')).join('.');
}

function decryptMatric(value) {
  const secret = process.env.ELECTION_ROSTER_SECRET || '';
  if (Buffer.byteLength(secret) < 32 || !value) return '';
  const [ivValue, tagValue, ciphertextValue] = value.split('.');
  if (!ivValue || !tagValue || !ciphertextValue) return '';
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    crypto.createHash('sha256').update(secret).digest(),
    Buffer.from(ivValue, 'base64url'),
  );
  decipher.setAuthTag(Buffer.from(tagValue, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertextValue, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}

function randomCode(prefix, groups = 3, width = 4) {
  const count = groups * width;
  let chars = '';
  while (chars.length < count) {
    for (const byte of crypto.randomBytes(count)) {
      if (byte < 224) chars += alphabet[byte % alphabet.length];
      if (chars.length === count) break;
    }
  }
  const parts = [];
  for (let index = 0; index < groups; index += 1) {
    parts.push(chars.slice(index * width, (index + 1) * width));
  }
  return `${prefix}-${parts.join('-')}`;
}

function randomVoterPassword() {
  return String(crypto.randomInt(0, 100_000)).padStart(5, '0');
}

function parseCookies(header = '') {
  const cookies = {};
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    try {
      cookies[part.slice(0, separator).trim()] = decodeURIComponent(part.slice(separator + 1).trim());
    } catch {
      continue;
    }
  }
  return cookies;
}

function cookie(name, value, { maxAge, clear = false } = {}) {
  const parts = [`${name}=${clear ? '' : encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Strict'];
  if (cookieSecure) parts.push('Secure');
  if (clear) parts.push('Max-Age=0');
  else if (maxAge != null) parts.push(`Max-Age=${maxAge}`);
  return parts.join('; ');
}

async function createAdminSession(res, admin) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + 4 * 60 * 60 * 1000).toISOString();
  await run('INSERT INTO admin_sessions (admin_id, token_hash, expires_at) VALUES (?, ?, ?)', [
    admin.id,
    sha256(token),
    expires,
  ]);
  res.setHeader('Set-Cookie', cookie('ivssu_admin', token, { maxAge: 4 * 60 * 60 }));
}

async function identifySession(req, type) {
  const cookieName = type === 'admin' ? 'ivssu_admin' : 'ivssu_voter';
  const token = parseCookies(req.headers.cookie)[cookieName];
  if (!token) return null;
  const table = type === 'admin' ? 'admin_sessions' : 'voter_sessions';
  const identity = type === 'admin' ? 'admin_id' : 'voter_id';
  const user = await get(
    `SELECT s.id AS session_id, s.${identity} AS user_id, s.expires_at
       FROM ${table} s
      WHERE s.token_hash = ? AND s.revoked_at IS NULL`,
    [sha256(token)],
  );
  if (!user || Date.parse(user.expires_at) <= Date.now()) return null;
  return user;
}

async function requireAdmin(req) {
  const session = await identifySession(req, 'admin');
  if (!session) throw new ApiError(401, 'Sign in to the committee dashboard.');
  req.admin = await get('SELECT id, email, name FROM admins WHERE id = ?', [session.user_id]);
  if (!req.admin) throw new ApiError(401, 'Sign in to the committee dashboard.');
}

async function requireVoter(req) {
  const session = await identifySession(req, 'voter');
  if (!session) throw new ApiError(401, 'Sign in with your voter credentials to continue.');
  const voter = await get(
    'SELECT id, name, election_id, is_active, registration_status FROM voters WHERE id = ?',
    [session.user_id],
  );
  if (
    !voter ||
    !voter.is_active ||
    voter.registration_status !== 'approved' ||
    voter.election_id !== electionId
  ) {
    throw new ApiError(401, 'Your voter session has expired. Sign in again.');
  }
  req.voter = voter;
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 64 * 1024) throw new ApiError(413, 'Request body is too large.', 'too_large');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  let value;
  try {
    value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new ApiError(400, 'Request body is not valid JSON.', 'bad_json');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ApiError(400, 'Request body must be a JSON object.', 'bad_json');
  }
  return value;
}

function sendJson(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}

function fail(status, message, code) {
  throw new ApiError(status, message, code);
}

async function election() {
  const row = await get('SELECT * FROM elections WHERE id = ?', [electionId]);
  if (!row) fail(404, 'Election not found.', 'not_found');
  return row;
}

async function electionStatus(row, now = Date.now()) {
  if (row.status === 'closed') return 'closed';
  if (row.status === 'open') {
    if (row.voting_closes_at && now >= Date.parse(row.voting_closes_at)) {
      await run("UPDATE elections SET status = 'closed', closed_at = datetime('now') WHERE id = ?", [row.id]);
      row.status = 'closed';
      return 'closed';
    }
    return 'open';
  }
  if (
    row.voting_starts_at &&
    now >= Date.parse(row.voting_starts_at) &&
    (!row.voting_closes_at || now < Date.parse(row.voting_closes_at)) &&
    !(await electionReadinessError())
  ) {
    await run(
      `UPDATE elections SET status = 'open', opened_at = ? WHERE id = ?`,
      [row.voting_starts_at, row.id],
    );
    row.status = 'open';
    return 'open';
  }
  return 'draft';
}

async function registrationIsOpen(row, now = Date.now()) {
  return (
    Boolean(row.registration_open) &&
    (await electionStatus(row, now)) === 'draft' &&
    (!row.voting_starts_at || now < Date.parse(row.voting_starts_at)) &&
    (!row.registration_closes_at || now < Date.parse(row.registration_closes_at))
  );
}

async function electionReadinessError() {
  const pending = (await get(
    "SELECT COUNT(*) AS count FROM candidates WHERE election_id = ? AND screening_status = 'pending'",
    [electionId],
  )).count;
  if (pending) return 'Complete screening for every aspirant before opening the election.';
  const missingOffice = await get(
    `SELECT office FROM candidates WHERE election_id = ? GROUP BY office
      HAVING SUM(CASE WHEN screening_status = 'cleared' THEN 1 ELSE 0 END) = 0 LIMIT 1`,
    [electionId],
  );
  if (missingOffice) return `At least one candidate for ${missingOffice.office} must be cleared.`;
  const eligible = (await get(
    `SELECT COUNT(*) AS count FROM voters
      WHERE election_id = ? AND is_active = 1 AND registration_status = 'approved'`,
    [electionId],
  )).count;
  if (!eligible) return 'Issue voter credentials before opening the election.';
  return '';
}

async function publicElection(row, includeResults = true) {
  const status = await electionStatus(row);
  const screeningFilter = status === 'draft' ? '' : "AND screening_status = 'cleared'";
  const candidates = await all(
    `SELECT id, office, name, sort_order, screening_status
       FROM candidates WHERE election_id = ? ${screeningFilter}
      ORDER BY sort_order`,
    [row.id],
  );
  return {
    slug: row.slug,
    title: row.title,
    organization: row.organization,
    status,
    starts_at: row.starts_at,
    screening_url: row.screening_url,
    registration_open: await registrationIsOpen(row),
    registration_closes_at: row.registration_closes_at,
    voting_starts_at: row.voting_starts_at,
    voting_closes_at: row.voting_closes_at,
    candidates,
    results: includeResults && status === 'closed' ? await electionResults(row.id) : null,
  };
}

async function electionResults(id) {
  const candidates = await all(
    `SELECT id, office, name, sort_order
       FROM candidates WHERE election_id = ? AND screening_status = 'cleared'
      ORDER BY sort_order`,
    [id],
  );
  const ballots = await all('SELECT choices_json FROM ballots WHERE election_id = ?', [id]);
  const offices = new Map();
  for (const candidate of candidates) {
    if (!offices.has(candidate.office)) {
      offices.set(candidate.office, { office: candidate.office, candidates: [], abstentions: 0 });
    }
    offices.get(candidate.office).candidates.push({ id: candidate.id, name: candidate.name, votes: 0 });
  }
  for (const ballot of ballots) {
    const choices = JSON.parse(ballot.choices_json);
    for (const [office, candidateId] of Object.entries(choices)) {
      const result = offices.get(office);
      if (!result) continue;
      if (candidateId === null) {
        result.abstentions += 1;
      } else {
        const tally = result.candidates.find((candidate) => candidate.id === candidateId);
        if (tally) tally.votes += 1;
      }
    }
  }
  return {
    ballots: ballots.length,
    offices: [...offices.values()].map((office) => ({
      ...office,
      candidates: office.candidates.map(({ name, votes }) => ({ name, votes })),
    })),
  };
}

function validateName(value, field) {
  const name = String(value || '').trim();
  if (!name || name.length > 120) fail(400, `${field} is required and must be under 120 characters.`, 'bad_request');
  return name;
}

function validateEmail(value) {
  const email = String(value || '').trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    fail(400, 'Enter a valid email address.', 'bad_request');
  }
  return email;
}

function normalizeLegacyVoterCode(value, field) {
  const code = String(value || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!code || code.length > 80 || !/^[A-Z0-9-]+$/.test(code)) {
    fail(400, `${field} is required.`, 'bad_request');
  }
  return code;
}

async function validateCandidateOffice(value) {
  const office = validateName(value, 'Position');
  const officialOffice = officialOffices.find((candidateOffice) => candidateOffice.toLowerCase() === office.toLowerCase());
  if (officialOffice) return officialOffice;
  const existingOffice = await get(
    'SELECT office FROM candidates WHERE election_id = ? AND lower(office) = lower(?) LIMIT 1',
    [electionId, office],
  );
  if (!existingOffice) fail(400, 'Choose one of the listed election positions.', 'bad_request');
  return existingOffice.office;
}

function validateMatric(value) {
  const matric = String(value || '').trim();
  if (matric.length < 3 || matric.length > 40 || !/^[a-z0-9/-]+$/i.test(matric)) {
    fail(400, 'Enter a valid student/matric number (3–40 letters, numbers, dashes or slashes).', 'bad_request');
  }
  return matric;
}

function parseScheduleTime(value, field) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || value.length > 40) {
    fail(400, `${field} is invalid.`, 'bad_request');
  }
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) fail(400, `${field} is invalid.`, 'bad_request');
  return new Date(timestamp).toISOString();
}

async function recordLogin(identifier, ip, success) {
  await run('INSERT INTO login_attempts (identifier, ip, success, created_at) VALUES (?, ?, ?, ?)', [
    identifier,
    ip,
    success ? 1 : 0,
    Date.now(),
  ]);
  await run('DELETE FROM login_attempts WHERE created_at < ?', [Date.now() - 30 * 24 * 60 * 60 * 1000]);
}

async function checkLoginLimit(identifier, ip) {
  const cutoff = Date.now() - 15 * 60 * 1000;
  const accountCount = (await get(
    'SELECT COUNT(*) AS count FROM login_attempts WHERE identifier = ? AND success = 0 AND created_at > ?',
    [identifier, cutoff],
  )).count;
  const ipCount = (await get(
    'SELECT COUNT(*) AS count FROM login_attempts WHERE ip = ? AND success = 0 AND created_at > ?',
    [ip, cutoff],
  )).count;
  if (accountCount >= 8 || ipCount >= 32) fail(429, 'Too many sign-in attempts. Wait 15 minutes and try again.', 'rate_limited');
}

async function checkRegistrationLimit(ip) {
  const cutoff = Date.now() - 60 * 60 * 1000;
  const attempts = (await get(
    'SELECT COUNT(*) AS count FROM registration_attempts WHERE ip = ? AND created_at > ?',
    [ip, cutoff],
  )).count;
  if (attempts >= 12) fail(429, 'Too many registration attempts. Please try again later.', 'rate_limited');
  await run('INSERT INTO registration_attempts (ip, created_at) VALUES (?, ?)', [ip, Date.now()]);
  await run('DELETE FROM registration_attempts WHERE created_at < ?', [Date.now() - 24 * 60 * 60 * 1000]);
}

async function audit(adminId, action, detail = '') {
  await run('INSERT INTO audit_log (admin_id, action, detail) VALUES (?, ?, ?)', [
    adminId,
    action.slice(0, 80),
    detail.slice(0, 500),
  ]);
}

function assertSameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return;
  let parsed;
  try {
    parsed = new URL(origin);
  } catch {
    fail(403, 'Cross-origin requests are not allowed.', 'forbidden');
  }
  if (parsed.host !== req.headers.host) fail(403, 'Cross-origin requests are not allowed.', 'forbidden');
}

async function handleApi(req, res, url) {
  const { pathname } = url;
  const method = req.method;
  if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(method)) assertSameOrigin(req);

  if (method === 'GET' && pathname === '/api/health') {
    sendJson(res, 200, { ok: true, service: 'ivssu-election' });
    return;
  }

  if (method === 'GET' && pathname === '/api/admin/setup-status') {
    sendJson(res, 200, {
      setup_required: !(await get('SELECT id FROM admins LIMIT 1')),
      recovery_available:
        !adminRecoveryUsed && Date.now() < adminRecoveryExpiresAt && adminRecoveryAttempts < 5,
    });
    return;
  }

  if (method === 'GET' && pathname === '/api/election') {
    sendJson(res, 200, { election: await publicElection(await election()) });
    return;
  }

  if (method === 'POST' && pathname === '/api/voter/register') {
    const current = await election();
    if (!(await registrationIsOpen(current))) {
      fail(409, 'Voter registration is closed. Contact the electoral committee if you need help.', 'registration_closed');
    }
    const body = await readJson(req);
    const name = validateName(body.name, 'Full name');
    const email = validateEmail(body.email);
    const matric = validateMatric(body.matric_number);
    const ip = req.socket.remoteAddress || '';
    await checkRegistrationLimit(ip);
    const identityHash = matricHash(matric);
    const voterId = randomCode('IVSSU');
    const password = randomVoterPassword();
    const created = await transaction(async () => {
      if (await get('SELECT id FROM voters WHERE election_id = ? AND lower(email) = lower(?)', [electionId, email])) {
        fail(409, 'An account already exists for this email address. Contact the committee if you need help.', 'email_registered');
      }
      return run(
        `INSERT OR IGNORE INTO voters
          (election_id, name, email, matric_hash, matric_ciphertext,
           voter_key_hash, access_hash, registration_status, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 1)`,
        [
          electionId,
          name,
          email,
          identityHash,
          encryptMatric(matric),
          sha256(voterId),
          sha256(password),
        ],
      );
    });
    if (!created.changes) {
      fail(409, 'A registration already exists for this student number. Contact the committee if you need help.', 'already_registered');
    }
    sendJson(res, 201, {
      status: 'pending',
      message: 'Your registration is awaiting committee approval. Save your email and 5-digit password; the password is shown only once.',
      credentials: { email, password },
    });
    return;
  }

  if (method === 'POST' && pathname === '/api/voter/login') {
    const body = await readJson(req);
    const ip = req.socket.remoteAddress || '';
    const legacyLogin = body.voter_id !== undefined || body.access_code !== undefined;
    let identifier;
    let voter;
    let valid;
    if (legacyLogin) {
      const voterId = normalizeLegacyVoterCode(body.voter_id, 'Voter ID');
      const accessCode = normalizeLegacyVoterCode(body.access_code, 'Access code');
      identifier = `voter:${sha256(voterId)}`;
      await checkLoginLimit(identifier, ip);
      voter = await get(
        'SELECT * FROM voters WHERE election_id = ? AND voter_key_hash = ?',
        [electionId, sha256(voterId)],
      );
      const actual = Buffer.from(sha256(accessCode));
      const expected = Buffer.from(voter?.access_hash || sha256('invalid-access-code'));
      valid = Boolean(voter?.is_active && crypto.timingSafeEqual(actual, expected));
    } else {
      const email = validateEmail(body.email);
      const password = String(body.password || '').trim();
      if (password.length > 128) fail(400, 'The password is invalid.', 'bad_request');
      identifier = `voter:${sha256(email)}`;
      await checkLoginLimit(identifier, ip);
      const matchingVoters = await all(
        'SELECT * FROM voters WHERE election_id = ? AND lower(email) = lower(?)',
        [electionId, email],
      );
      voter = matchingVoters.length === 1 ? matchingVoters[0] : null;
      const passwordFormatValid = /^\d{5}$/.test(password);
      const actual = Buffer.from(sha256(password));
      const expected = Buffer.from(voter?.access_hash || sha256('invalid-voter-password'));
      const passwordMatches = crypto.timingSafeEqual(actual, expected);
      valid = Boolean(voter?.is_active && passwordFormatValid && passwordMatches);
    }
    await recordLogin(identifier, ip, valid);
    if (!valid) fail(401, 'Those voter credentials are not valid.', 'unauthorized');
    if (voter.registration_status === 'pending') {
      fail(403, 'Your registration is awaiting committee approval. Your credentials will work after approval.', 'registration_pending');
    }
    if (voter.registration_status !== 'approved') {
      fail(403, 'This voter registration was not approved. Contact the electoral committee.', 'registration_rejected');
    }

    const token = crypto.randomBytes(32).toString('base64url');
    const expires = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    await run('INSERT INTO voter_sessions (voter_id, token_hash, expires_at) VALUES (?, ?, ?)', [
      voter.id,
      sha256(token),
      expires,
    ]);
    await run('DELETE FROM voter_sessions WHERE julianday(expires_at) < julianday(?) OR revoked_at IS NOT NULL', [
      new Date().toISOString(),
    ]);
    res.setHeader('Set-Cookie', cookie('ivssu_voter', token, { maxAge: 30 * 60 }));
    sendJson(res, 200, { ok: true });
    return;
  }

  if (method === 'GET' && pathname === '/api/voter/session') {
    const session = await identifySession(req, 'voter');
    const voter = session
      ? await get(
          'SELECT id, name, election_id, is_active, registration_status FROM voters WHERE id = ?',
          [session.user_id],
        )
      : null;
    if (
      !voter ||
      !voter.is_active ||
      voter.registration_status !== 'approved' ||
      voter.election_id !== electionId
    ) {
      if (parseCookies(req.headers.cookie).ivssu_voter) {
        res.setHeader('Set-Cookie', cookie('ivssu_voter', '', { clear: true }));
      }
      sendJson(res, 200, { voter: null });
      return;
    }
    req.voter = voter;
    const current = await election();
    const hasVoted = Boolean(
      await get('SELECT id FROM participation WHERE election_id = ? AND voter_id = ?', [electionId, req.voter.id]),
    );
    sendJson(res, 200, {
      election: await publicElection(current, false),
      voter: { name: req.voter.name, has_voted: hasVoted },
    });
    return;
  }

  if (method === 'POST' && pathname === '/api/voter/ballot') {
    await requireVoter(req);
    const body = await readJson(req);
    const current = await election();
    if ((await electionStatus(current)) !== 'open') fail(409, 'Voting is not open.', 'conflict');
    const candidates = await all(
      `SELECT id, office FROM candidates
        WHERE election_id = ? AND screening_status = 'cleared'`,
      [electionId],
    );
    const offices = [...new Set(candidates.map((candidate) => candidate.office))];
    if (!Array.isArray(body.choices) || body.choices.length !== offices.length) {
      fail(400, 'Choose a candidate or abstain for every position.', 'bad_request');
    }
    const choices = {};
    for (const choice of body.choices) {
      if (!choice || typeof choice.office !== 'string' || !offices.includes(choice.office)) {
        fail(400, 'The ballot contains an invalid position.', 'bad_request');
      }
      if (Object.hasOwn(choices, choice.office)) fail(400, 'Each position can only be selected once.', 'bad_request');
      const candidateId = choice.candidate_id == null ? null : Number(choice.candidate_id);
      if (
        candidateId !== null &&
        (!Number.isSafeInteger(candidateId) ||
          !candidates.some((candidate) => candidate.id === candidateId && candidate.office === choice.office))
      ) {
        fail(400, 'Choose a listed candidate for each position.', 'bad_request');
      }
      choices[choice.office] = candidateId;
    }
    if (Object.keys(choices).length !== offices.length) fail(400, 'Choose a candidate or abstain for every position.', 'bad_request');

    await transaction(async () => {
      const inserted = await run(
        'INSERT OR IGNORE INTO participation (election_id, voter_id) VALUES (?, ?)',
        [electionId, req.voter.id],
      );
      if (!inserted.changes) fail(409, 'A ballot has already been recorded for this voter.', 'conflict');
      await run('INSERT INTO ballots (election_id, choices_json) VALUES (?, ?)', [
        electionId,
        JSON.stringify(choices),
      ]);
    });
    sendJson(res, 200, { ok: true });
    return;
  }

  if (method === 'POST' && pathname === '/api/voter/logout') {
    const token = parseCookies(req.headers.cookie).ivssu_voter;
    if (token) await run("UPDATE voter_sessions SET revoked_at = datetime('now') WHERE token_hash = ?", [sha256(token)]);
    res.setHeader('Set-Cookie', cookie('ivssu_voter', '', { clear: true }));
    sendJson(res, 200, { ok: true });
    return;
  }

  if (method === 'POST' && pathname === '/api/admin/login') {
    const body = await readJson(req);
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!email || !password) fail(400, 'Enter your committee email and password.', 'bad_request');
    const ip = req.socket.remoteAddress || '';
    const identifier = `admin:${sha256(email)}`;
    await checkLoginLimit(identifier, ip);
    const admin = await get('SELECT * FROM admins WHERE lower(email) = lower(?)', [email]);
    const valid = Boolean(admin && verifyPassword(password, admin.password_hash));
    await recordLogin(identifier, ip, valid);
    if (!valid) {
      if (!(await get('SELECT id FROM admins LIMIT 1'))) {
        fail(503, 'No admin account exists yet. Complete the committee account setup.', 'admin_setup');
      }
      fail(401, 'Those credentials are not right.', 'unauthorized');
    }
    await createAdminSession(res, admin);
    sendJson(res, 200, { admin: { name: admin.name, email: admin.email } });
    return;
  }

  if (method === 'POST' && pathname === '/api/admin/setup') {
    const body = await readJson(req);
    if (await get('SELECT id FROM admins LIMIT 1')) {
      fail(409, 'An admin account already exists. Use the recovery form instead.', 'already_setup');
    }
    const account = validateAdminCredentials(body);
    consumeAdminRecoveryCode(body.setup_code);
    const passwordHash = hashPassword(account.password);
    const admin = await transaction(async () => {
      if (await get('SELECT id FROM admins LIMIT 1')) {
        fail(409, 'An admin account already exists. Use the recovery form instead.', 'already_setup');
      }
      const result = await run(
        'INSERT INTO admins (email, name, password_hash) VALUES (?, ?, ?)',
        [account.email, account.name, passwordHash],
      );
      return get('SELECT id, email, name FROM admins WHERE id = ?', [Number(result.lastInsertRowid)]);
    });
    await audit(admin.id, 'admin_setup', 'initial committee account created');
    await createAdminSession(res, admin);
    sendJson(res, 201, { admin: { email: admin.email, name: admin.name } });
    return;
  }

  if (method === 'POST' && pathname === '/api/admin/recover') {
    const body = await readJson(req);
    const account = validateAdminCredentials(body);
    consumeAdminRecoveryCode(body.setup_code);
    const passwordHash = hashPassword(account.password);
    const admin = await transaction(async () => {
      const existing = await get('SELECT id FROM admins ORDER BY id LIMIT 1');
      if (!existing) fail(409, 'No admin account exists. Use the initial setup form instead.', 'not_setup');
      const conflictingEmail = await get('SELECT id FROM admins WHERE lower(email) = lower(?) AND id <> ?', [
        account.email,
        existing.id,
      ]);
      if (conflictingEmail) fail(409, 'That email address belongs to another admin account.', 'email_in_use');
      await run('UPDATE admins SET email = ?, name = ?, password_hash = ? WHERE id = ?', [
        account.email,
        account.name,
        passwordHash,
        existing.id,
      ]);
      await run(
        "UPDATE admin_sessions SET revoked_at = datetime('now') WHERE admin_id = ? AND revoked_at IS NULL",
        [existing.id],
      );
      return get('SELECT id, email, name FROM admins WHERE id = ?', [existing.id]);
    });
    await audit(admin.id, 'admin_recovery', 'committee account credentials reset');
    await createAdminSession(res, admin);
    sendJson(res, 200, { admin: { email: admin.email, name: admin.name } });
    return;
  }

  if (method === 'GET' && pathname === '/api/admin/session') {
    const session = await identifySession(req, 'admin');
    const admin = session ? await get('SELECT id, email, name FROM admins WHERE id = ?', [session.user_id]) : null;
    sendJson(res, 200, { admin });
    return;
  }

  if (method === 'POST' && pathname === '/api/admin/logout') {
    const token = parseCookies(req.headers.cookie).ivssu_admin;
    if (token) await run("UPDATE admin_sessions SET revoked_at = datetime('now') WHERE token_hash = ?", [sha256(token)]);
    res.setHeader('Set-Cookie', cookie('ivssu_admin', '', { clear: true }));
    sendJson(res, 200, { ok: true });
    return;
  }

  if (pathname.startsWith('/api/admin/')) await requireAdmin(req);

  if (method === 'GET' && pathname === '/api/admin/election') {
    const current = await election();
    const approved = (await get(
      "SELECT COUNT(*) AS count FROM voters WHERE election_id = ? AND is_active = 1 AND registration_status = 'approved'",
      [electionId],
    )).count;
    const registrations = (await get(
      'SELECT COUNT(*) AS count FROM voters WHERE election_id = ?',
      [electionId],
    )).count;
    const voted = (await get('SELECT COUNT(*) AS count FROM participation WHERE election_id = ?', [electionId])).count;
    const effectiveStatus = await electionStatus(current);
    const candidates = await all(
      'SELECT id, office, name, sort_order, screening_status FROM candidates WHERE election_id = ? ORDER BY sort_order',
      [electionId],
    );
    const extraOffices = await all(
      'SELECT DISTINCT office FROM candidates WHERE election_id = ? ORDER BY office',
      [electionId],
    );
    const voters = await all(
      `SELECT id, name, email, matric_ciphertext, registration_status, is_active, created_at
         FROM voters WHERE election_id = ? ORDER BY id DESC`,
      [electionId],
    );
    const pending = (await get(
      "SELECT COUNT(*) AS count FROM voters WHERE election_id = ? AND registration_status = 'pending'",
      [electionId],
    )).count;
    const results = effectiveStatus === 'closed' ? await electionResults(electionId) : null;
    sendJson(res, 200, {
      admin: req.admin,
      election: {
        slug: current.slug,
        title: current.title,
        organization: current.organization,
        status: effectiveStatus,
        starts_at: current.starts_at,
        registration_open: await registrationIsOpen(current),
        registration_closes_at: current.registration_closes_at,
        voting_starts_at: current.voting_starts_at,
        voting_closes_at: current.voting_closes_at,
      },
      candidates,
      offices: [...new Set([...officialOffices, ...extraOffices.map((candidate) => candidate.office)])],
      voters: voters.map((voter) => ({
        ...voter,
        matric_number: decryptMatric(voter.matric_ciphertext),
        matric_ciphertext: undefined,
        is_active: Boolean(voter.is_active),
      })),
      stats: {
        eligible: approved,
        registrations,
        pending,
        voted,
        turnout: approved ? Math.round((voted / approved) * 1000) / 10 : 0,
      },
      results,
    });
    return;
  }

  if (method === 'POST' && pathname === '/api/admin/election/reset') {
    const body = await readJson(req);
    if (body.confirmation !== 'RESET ELECTION') {
      fail(400, 'Type RESET ELECTION exactly to confirm the reset.', 'confirmation_required');
    }
    const admin = await get('SELECT password_hash FROM admins WHERE id = ?', [req.admin.id]);
    if (!admin || !verifyPassword(body.password, admin.password_hash)) {
      fail(401, 'The committee password is incorrect.', 'unauthorized');
    }
    const current = await election();
    if ((await electionStatus(current)) === 'open') {
      fail(409, 'Election data cannot be reset while voting is open.', 'conflict');
    }
    await transaction(async () => {
      await run('DELETE FROM ballots WHERE election_id = ?', [electionId]);
      await run('DELETE FROM participation WHERE election_id = ?', [electionId]);
      await run('DELETE FROM voter_sessions WHERE voter_id IN (SELECT id FROM voters WHERE election_id = ?)', [
        electionId,
      ]);
      await run('DELETE FROM voters WHERE election_id = ?', [electionId]);
      await run('DELETE FROM candidates WHERE election_id = ?', [electionId]);
      for (const [index, [office, name]] of initialCandidates.entries()) {
        await run(
          'INSERT INTO candidates (election_id, office, name, sort_order, screening_status) VALUES (?, ?, ?, ?, ?)',
          [electionId, office, name, index + 1, 'pending'],
        );
      }
      await run('DELETE FROM login_attempts');
      await run('DELETE FROM registration_attempts');
      await run('DELETE FROM audit_log');
      await run(
        `UPDATE elections
            SET status = 'draft', registration_open = 1, registration_closes_at = NULL,
                voting_starts_at = NULL, voting_closes_at = NULL, opened_at = NULL, closed_at = NULL
          WHERE id = ?`,
        [electionId],
      );
      await audit(req.admin.id, 'election_reset', 'test/election data cleared; admin accounts and sessions retained');
    });
    sendJson(res, 200, { ok: true, status: 'draft', candidates_restored: initialCandidates.length });
    return;
  }

  if (method === 'PATCH' && pathname === '/api/admin/election/schedule') {
    const body = await readJson(req);
    const current = await election();
    if ((await electionStatus(current)) !== 'draft') {
      fail(409, 'Election timing cannot be changed after voting begins or closes.', 'conflict');
    }
    if (current.status === 'closed') fail(409, 'A closed election cannot be changed.', 'conflict');
    if (typeof body.registration_open !== 'boolean') {
      fail(400, 'Choose whether voter registration is open or closed.', 'bad_request');
    }
    const registrationClosesAt = parseScheduleTime(body.registration_closes_at, 'Registration close time');
    const votingStartsAt = parseScheduleTime(body.voting_starts_at, 'Voting start time');
    const votingClosesAt = parseScheduleTime(body.voting_closes_at, 'Voting close time');
    const now = Date.now();
    if (registrationClosesAt && Date.parse(registrationClosesAt) <= now) {
      fail(400, 'Registration close time must be in the future.', 'bad_request');
    }
    if (votingStartsAt && Date.parse(votingStartsAt) <= now) {
      fail(400, 'Voting start time must be in the future. Use Open voting to start immediately.', 'bad_request');
    }
    if (votingClosesAt && !votingStartsAt) {
      fail(400, 'Set a voting start time before setting its close time.', 'bad_request');
    }
    if (votingStartsAt && votingClosesAt && Date.parse(votingClosesAt) <= Date.parse(votingStartsAt)) {
      fail(400, 'Voting close time must be after its start time.', 'bad_request');
    }
    if (
      registrationClosesAt &&
      votingStartsAt &&
      Date.parse(registrationClosesAt) > Date.parse(votingStartsAt)
    ) {
      fail(400, 'Registration must close before voting starts.', 'bad_request');
    }
    await run(
      `UPDATE elections
          SET registration_open = ?, registration_closes_at = ?,
              voting_starts_at = ?, voting_closes_at = ?
        WHERE id = ?`,
      [
        body.registration_open ? 1 : 0,
        registrationClosesAt,
        votingStartsAt,
        votingClosesAt,
        electionId,
      ],
    );
    await audit(req.admin.id, 'election_schedule', 'election and registration schedule updated');
    sendJson(res, 200, {
      ok: true,
      registration_open: Boolean(body.registration_open),
      registration_closes_at: registrationClosesAt,
      voting_starts_at: votingStartsAt,
      voting_closes_at: votingClosesAt,
    });
    return;
  }

  if (method === 'POST' && pathname === '/api/admin/candidates') {
    const current = await election();
    if ((await electionStatus(current)) !== 'draft') {
      fail(409, 'Candidates cannot be changed after voting begins.', 'conflict');
    }
    const body = await readJson(req);
    const name = validateName(body.name, 'Candidate name');
    const office = await validateCandidateOffice(body.office);
    if (await get('SELECT id FROM candidates WHERE election_id = ? AND office = ? AND lower(name) = lower(?)', [
      electionId,
      office,
      name,
    ])) {
      fail(409, 'That candidate is already listed for this position.', 'conflict');
    }
    const order = (await get('SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM candidates WHERE election_id = ?', [
      electionId,
    ])).next;
    const result = await run(
      'INSERT INTO candidates (election_id, office, name, sort_order, screening_status) VALUES (?, ?, ?, ?, ?)',
      [electionId, office, name, order, 'pending'],
    );
    await audit(req.admin.id, 'candidate_added', `${name} nominated for ${office}`);
    sendJson(res, 201, {
      candidate: {
        id: Number(result.lastInsertRowid),
        office,
        name,
        sort_order: order,
        screening_status: 'pending',
      },
    });
    return;
  }

  const candidateMatch = pathname.match(/^\/api\/admin\/candidates\/(\d+)$/);
  if (candidateMatch && method === 'PATCH') {
    const current = await election();
    if ((await electionStatus(current)) !== 'draft') {
      fail(409, 'Candidates cannot be changed after voting begins.', 'conflict');
    }
    const body = await readJson(req);
    const candidateId = Number(candidateMatch[1]);
    const candidate = await get('SELECT id FROM candidates WHERE id = ? AND election_id = ?', [
      candidateId,
      electionId,
    ]);
    if (!candidate) fail(404, 'Candidate not found.', 'not_found');
    const name = validateName(body.name, 'Candidate name');
    const office = await validateCandidateOffice(body.office);
    if (await get(
      `SELECT id FROM candidates
        WHERE election_id = ? AND office = ? AND lower(name) = lower(?) AND id <> ?`,
      [electionId, office, name, candidateId],
    )) {
      fail(409, 'That candidate is already listed for this position.', 'conflict');
    }
    await run('UPDATE candidates SET office = ?, name = ? WHERE id = ?', [office, name, candidateId]);
    await audit(req.admin.id, 'candidate_updated', `candidate ${candidateId} updated`);
    sendJson(res, 200, { ok: true });
    return;
  }

  if (candidateMatch && method === 'DELETE') {
    const current = await election();
    if ((await electionStatus(current)) !== 'draft') {
      fail(409, 'Candidates cannot be changed after voting begins.', 'conflict');
    }
    const candidateId = Number(candidateMatch[1]);
    const removed = await run('DELETE FROM candidates WHERE id = ? AND election_id = ?', [candidateId, electionId]);
    if (!removed.changes) fail(404, 'Candidate not found.', 'not_found');
    await audit(req.admin.id, 'candidate_removed', `candidate ${candidateId} removed`);
    sendJson(res, 200, { ok: true });
    return;
  }

  const approvalMatch = pathname.match(/^\/api\/admin\/voters\/(\d+)\/approval$/);
  if (approvalMatch && method === 'PATCH') {
    if ((await electionStatus(await election())) !== 'draft') {
      fail(409, 'Registration approvals close when voting begins.', 'conflict');
    }
    const body = await readJson(req);
    if (!['approved', 'rejected'].includes(body.status)) {
      fail(400, 'Choose approved or rejected.', 'bad_request');
    }
    const voterId = Number(approvalMatch[1]);
    const changed = await run(
      `UPDATE voters SET registration_status = ?, is_active = ?
        WHERE id = ? AND election_id = ? AND registration_status = 'pending'`,
      [body.status, body.status === 'approved' ? 1 : 0, voterId, electionId],
    );
    if (!changed.changes) fail(404, 'Pending registration not found.', 'not_found');
    await audit(req.admin.id, `voter_registration_${body.status}`, `registration ${voterId}`);
    sendJson(res, 200, { ok: true, status: body.status });
    return;
  }

  if (method === 'POST' && pathname === '/api/admin/voters') {
    const body = await readJson(req);
    if ((await electionStatus(await election())) !== 'draft') fail(409, 'The voter register is locked after voting opens.', 'conflict');
    if (!Array.isArray(body.members) || !body.members.length || body.members.length > 250) {
      fail(400, 'Enter between 1 and 250 eligible members.', 'bad_request');
    }
    const members = body.members.map((member) => ({
      name: validateName(member?.name, 'Member name'),
      email: validateEmail(member?.email),
      matric: validateMatric(member?.matric_number),
    })).map((member) => ({ ...member, hash: matricHash(member.matric) }));
    if (new Set(members.map((member) => member.hash)).size !== members.length) {
      fail(409, 'A student number appears more than once in this batch.', 'conflict');
    }
    if (new Set(members.map((member) => member.email)).size !== members.length) {
      fail(409, 'An email address appears more than once in this batch.', 'conflict');
    }
    const credentials = [];
    await transaction(async () => {
      for (const member of members) {
        if (await get('SELECT id FROM voters WHERE election_id = ? AND lower(email) = lower(?)', [electionId, member.email])) {
          fail(409, 'An account already exists for an email address in this list.', 'email_registered');
        }
        const password = randomVoterPassword();
        const result = await run(
          `INSERT OR IGNORE INTO voters
            (election_id, name, email, matric_hash, matric_ciphertext,
             voter_key_hash, access_hash, registration_status, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'approved', ?)`,
          [
            electionId,
            member.name,
            member.email,
            member.hash,
            encryptMatric(member.matric),
            sha256(randomCode('IVSSU')),
            sha256(password),
            req.admin.id,
          ],
        );
        if (!result.changes) fail(409, 'A student number already has election credentials.', 'conflict');
        credentials.push({ name: member.name, email: member.email, password });
      }
    });
    await audit(req.admin.id, 'voters_issued', `${credentials.length} voter credential(s)`);
    sendJson(res, 201, { credentials });
    return;
  }

  const screeningMatch = pathname.match(/^\/api\/admin\/candidates\/(\d+)\/screening$/);
  if (method === 'PATCH' && screeningMatch) {
    const body = await readJson(req);
    if ((await electionStatus(await election())) !== 'draft') fail(409, 'Screening is locked after voting opens.', 'conflict');
    if (!['pending', 'cleared', 'disqualified'].includes(body.status)) {
      fail(400, 'Choose pending, cleared, or disqualified.', 'bad_request');
    }
    const changed = await run(
      'UPDATE candidates SET screening_status = ? WHERE id = ? AND election_id = ?',
      [body.status, Number(screeningMatch[1]), electionId],
    );
    if (!changed.changes) fail(404, 'Candidate not found.', 'not_found');
    await audit(req.admin.id, 'candidate_screening', `candidate ${screeningMatch[1]}: ${body.status}`);
    sendJson(res, 200, { ok: true, status: body.status });
    return;
  }

  const voterMatch = pathname.match(/^\/api\/admin\/voters\/(\d+)$/);
  if (method === 'PATCH' && voterMatch) {
    const body = await readJson(req);
    if ((await electionStatus(await election())) !== 'draft') fail(409, 'The voter register is locked after voting opens.', 'conflict');
    if (typeof body.active !== 'boolean') fail(400, 'Active must be true or false.', 'bad_request');
    const changed = await run(
      'UPDATE voters SET is_active = ? WHERE id = ? AND election_id = ?',
      [body.active ? 1 : 0, Number(voterMatch[1]), electionId],
    );
    if (!changed.changes) fail(404, 'Voter not found.', 'not_found');
    await audit(req.admin.id, 'voter_status', `credential ${voterMatch[1]} ${body.active ? 'enabled' : 'revoked'}`);
    sendJson(res, 200, { ok: true, active: body.active });
    return;
  }

  if (method === 'PATCH' && pathname === '/api/admin/election/status') {
    const body = await readJson(req);
    const current = await election();
    if (body.status === 'open') {
      if ((await electionStatus(current)) !== 'draft') fail(409, 'Only a draft election can be opened.', 'conflict');
      const readinessError = await electionReadinessError();
      if (readinessError) fail(409, readinessError, 'conflict');
      const closesAt = current.voting_closes_at;
      if (closesAt && Date.parse(closesAt) <= Date.now()) {
        fail(409, 'The scheduled voting close time has passed.', 'conflict');
      }
      await run(
        `UPDATE elections
            SET status = 'open', voting_starts_at = ?, opened_at = datetime('now')
          WHERE id = ?`,
        [new Date().toISOString(), electionId],
      );
    } else if (body.status === 'closed') {
      if ((await electionStatus(current)) !== 'open') fail(409, 'Only an open election can be closed.', 'conflict');
      await run("UPDATE elections SET status = 'closed', closed_at = datetime('now') WHERE id = ?", [electionId]);
    } else {
      fail(400, 'Election status must be open or closed.', 'bad_request');
    }
    await audit(req.admin.id, 'election_status', `election ${body.status}`);
    sendJson(res, 200, { ok: true, status: body.status });
    return;
  }

  fail(404, 'No such API endpoint.', 'not_found');
}

function serveStatic(req, res, pathname) {
  let requestPath = pathname === '/admin' || pathname === '/admin/' ? '/index.html' : pathname;
  if (requestPath === '/') requestPath = '/index.html';
  let decoded;
  try {
    decoded = decodeURIComponent(requestPath);
  } catch {
    fail(400, 'Invalid URL path.', 'bad_request');
  }
  const filePath = path.resolve(publicDir, `.${decoded}`);
  if (!filePath.startsWith(`${publicDir}${path.sep}`)) fail(403, 'Not allowed.', 'forbidden');
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) fail(404, 'File not found.', 'not_found');
  const types = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
  };
  res.writeHead(200, {
    'Content-Type': types[path.extname(filePath)] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
  });
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'self'; frame-ancestors 'none'",
  );
  if (cookieSecure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');

  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') fail(405, 'Method not allowed.', 'method_not_allowed');
    serveStatic(req, res, url.pathname);
  } catch (error) {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    const databaseConflict = error?.code === '23505';
    const status = error instanceof ApiError ? error.status : databaseConflict ? 409 : 500;
    if (status >= 500) console.error('[server]', error);
    sendJson(res, status, {
      error: status >= 500
        ? 'Something went wrong on the server.'
        : error instanceof ApiError
          ? error.message
          : 'That record already exists.',
      code: databaseConflict ? 'conflict' : error.code || 'server_error',
    });
  }
});

server.listen(port, host, () => {
  console.log(`IVSSU E-Voting System listening on http://${host}:${port}`);
  console.log(`Database: ${databasePath}`);
  if (database.databasePath) {
    console.warn(`Persistence warning: ${databasePath} survives restarts only when stored on a persistent disk or volume.`);
  } else {
    console.log('Persistence: using external PostgreSQL configured by DATABASE_URL.');
  }
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(async () => {
      await database.close();
      process.exit(0);
    });
  });
}
