import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const sqliteSchema = `
  CREATE TABLE IF NOT EXISTS elections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    organization TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'open', 'closed')),
    starts_at TEXT NOT NULL,
    screening_url TEXT NOT NULL,
    registration_open INTEGER NOT NULL DEFAULT 1,
    registration_closes_at TEXT,
    voting_starts_at TEXT,
    voting_closes_at TEXT,
    opened_at TEXT,
    closed_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS candidates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    election_id INTEGER NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
    office TEXT NOT NULL,
    name TEXT NOT NULL,
    sort_order INTEGER NOT NULL,
    screening_status TEXT NOT NULL DEFAULT 'pending'
      CHECK (screening_status IN ('pending', 'cleared', 'disqualified')),
    UNIQUE (election_id, office, name)
  );
  CREATE INDEX IF NOT EXISTS ix_candidates_order ON candidates(election_id, sort_order);
  CREATE TABLE IF NOT EXISTS admins (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS admin_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    revoked_at TEXT
  );
  CREATE TABLE IF NOT EXISTS voters (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    election_id INTEGER NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    matric_hash TEXT NOT NULL,
    voter_key_hash TEXT NOT NULL UNIQUE,
    access_hash TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    registration_status TEXT NOT NULL DEFAULT 'approved'
      CHECK (registration_status IN ('pending', 'approved', 'rejected')),
    email TEXT NOT NULL DEFAULT '',
    matric_ciphertext TEXT NOT NULL DEFAULT '',
    created_by INTEGER REFERENCES admins(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (election_id, matric_hash)
  );
  CREATE INDEX IF NOT EXISTS ix_voters_election ON voters(election_id, is_active);
  CREATE TABLE IF NOT EXISTS voter_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    voter_id INTEGER NOT NULL REFERENCES voters(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    revoked_at TEXT
  );
  CREATE TABLE IF NOT EXISTS participation (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    election_id INTEGER NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
    voter_id INTEGER NOT NULL REFERENCES voters(id) ON DELETE CASCADE,
    UNIQUE (election_id, voter_id)
  );
  CREATE TABLE IF NOT EXISTS ballots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    election_id INTEGER NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
    choices_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS ix_ballots_election ON ballots(election_id);
  CREATE TABLE IF NOT EXISTS login_attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    identifier TEXT NOT NULL,
    ip TEXT NOT NULL,
    success INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ix_login_attempts_identifier ON login_attempts(identifier, success, created_at);
  CREATE INDEX IF NOT EXISTS ix_login_attempts_ip ON login_attempts(ip, success, created_at);
  CREATE TABLE IF NOT EXISTS registration_attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ip TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ix_registration_attempts_ip ON registration_attempts(ip, created_at);
  CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    admin_id INTEGER REFERENCES admins(id) ON DELETE SET NULL,
    action TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`;

export async function createDatabase({ dataDir }) {
  fs.mkdirSync(dataDir, { recursive: true });
  const databasePath = path.join(dataDir, 'ivssu-election.sqlite');
  const sqlite = new DatabaseSync(databasePath);
  sqlite.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  sqlite.exec(sqliteSchema);

  for (const [table, column, definition] of [
    ['elections', 'registration_open', 'INTEGER NOT NULL DEFAULT 1'],
    ['elections', 'registration_closes_at', 'TEXT'],
    ['elections', 'voting_starts_at', 'TEXT'],
    ['elections', 'voting_closes_at', 'TEXT'],
    ['voters', 'registration_status', "TEXT NOT NULL DEFAULT 'approved'"],
    ['voters', 'email', "TEXT NOT NULL DEFAULT ''"],
    ['voters', 'matric_ciphertext', "TEXT NOT NULL DEFAULT ''"],
  ]) {
    const columns = sqlite.prepare(`PRAGMA table_info(${table})`).all().map((item) => item.name);
    if (!columns.includes(column)) sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }

  sqlite.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS ix_voters_election_email
      ON voters(election_id, email COLLATE NOCASE) WHERE email <> '';
  `);

  let transactionQueue = Promise.resolve();

  async function get(sql, params = []) {
    return sqlite.prepare(sql).get(...params);
  }

  async function all(sql, params = []) {
    return sqlite.prepare(sql).all(...params);
  }

  async function run(sql, params = []) {
    return sqlite.prepare(sql).run(...params);
  }

  async function transaction(callback) {
    const task = transactionQueue.then(async () => {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const result = await callback();
        sqlite.exec('COMMIT');
        return result;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    });
    transactionQueue = task.then(() => undefined, () => undefined);
    return task;
  }

  async function close() {
    await transactionQueue;
    sqlite.close();
  }

  return { all, close, databasePath, get, run, transaction };
}
