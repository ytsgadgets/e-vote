import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import pg from 'pg';

const { Pool, types } = pg;
types.setTypeParser(20, Number);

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

const postgresSchema = `
  CREATE TABLE IF NOT EXISTS elections (
    id BIGSERIAL PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    organization TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'open', 'closed')),
    starts_at TIMESTAMPTZ NOT NULL,
    screening_url TEXT NOT NULL,
    registration_open INTEGER NOT NULL DEFAULT 1,
    registration_closes_at TIMESTAMPTZ,
    voting_starts_at TIMESTAMPTZ,
    voting_closes_at TIMESTAMPTZ,
    opened_at TIMESTAMPTZ,
    closed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS candidates (
    id BIGSERIAL PRIMARY KEY,
    election_id BIGINT NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
    office TEXT NOT NULL,
    name TEXT NOT NULL,
    sort_order INTEGER NOT NULL,
    screening_status TEXT NOT NULL DEFAULT 'pending'
      CHECK (screening_status IN ('pending', 'cleared', 'disqualified')),
    UNIQUE (election_id, office, name)
  );
  CREATE INDEX IF NOT EXISTS ix_candidates_order ON candidates(election_id, sort_order);
  CREATE TABLE IF NOT EXISTS admins (
    id BIGSERIAL PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE UNIQUE INDEX IF NOT EXISTS ix_single_admin ON admins ((1));
  CREATE TABLE IF NOT EXISTS admin_sessions (
    id BIGSERIAL PRIMARY KEY,
    admin_id BIGINT NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ
  );
  CREATE TABLE IF NOT EXISTS voters (
    id BIGSERIAL PRIMARY KEY,
    election_id BIGINT NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    matric_hash TEXT NOT NULL,
    voter_key_hash TEXT NOT NULL UNIQUE,
    access_hash TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    registration_status TEXT NOT NULL DEFAULT 'approved'
      CHECK (registration_status IN ('pending', 'approved', 'rejected')),
    email TEXT NOT NULL DEFAULT '',
    matric_ciphertext TEXT NOT NULL DEFAULT '',
    created_by BIGINT REFERENCES admins(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (election_id, matric_hash)
  );
  CREATE INDEX IF NOT EXISTS ix_voters_election ON voters(election_id, is_active);
  CREATE UNIQUE INDEX IF NOT EXISTS ix_voters_election_email
    ON voters (election_id, lower(email)) WHERE email <> '';
  CREATE TABLE IF NOT EXISTS voter_sessions (
    id BIGSERIAL PRIMARY KEY,
    voter_id BIGINT NOT NULL REFERENCES voters(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ
  );
  CREATE TABLE IF NOT EXISTS participation (
    id BIGSERIAL PRIMARY KEY,
    election_id BIGINT NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
    voter_id BIGINT NOT NULL REFERENCES voters(id) ON DELETE CASCADE,
    UNIQUE (election_id, voter_id)
  );
  CREATE TABLE IF NOT EXISTS ballots (
    id BIGSERIAL PRIMARY KEY,
    election_id BIGINT NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
    choices_json TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS ix_ballots_election ON ballots(election_id);
  CREATE TABLE IF NOT EXISTS login_attempts (
    id BIGSERIAL PRIMARY KEY,
    identifier TEXT NOT NULL,
    ip TEXT NOT NULL,
    success INTEGER NOT NULL,
    created_at BIGINT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ix_login_attempts_identifier ON login_attempts(identifier, success, created_at);
  CREATE INDEX IF NOT EXISTS ix_login_attempts_ip ON login_attempts(ip, success, created_at);
  CREATE TABLE IF NOT EXISTS registration_attempts (
    id BIGSERIAL PRIMARY KEY,
    ip TEXT NOT NULL,
    created_at BIGINT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ix_registration_attempts_ip ON registration_attempts(ip, created_at);
  CREATE TABLE IF NOT EXISTS audit_log (
    id BIGSERIAL PRIMARY KEY,
    admin_id BIGINT REFERENCES admins(id) ON DELETE SET NULL,
    action TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`;

function preparePostgresSql(sql) {
  const ignoreConflicts = /^\s*INSERT\s+OR\s+IGNORE\s+INTO\b/i.test(sql);
  let index = 0;
  let prepared = sql
    .replace(/julianday\(([\w.]+)\)\s*<\s*julianday\(\?\)/i, '$1 < ?')
    .replace(/datetime\('now'\)/gi, 'CURRENT_TIMESTAMP')
    .replace(/\?/g, () => `$${++index}`)
    .replace(/^\s*INSERT\s+OR\s+IGNORE\s+INTO\b/i, 'INSERT INTO');
  if (ignoreConflicts) prepared += ' ON CONFLICT DO NOTHING';
  if (/^\s*INSERT\s+INTO\b/i.test(prepared) && !/\bRETURNING\b/i.test(prepared)) {
    prepared += ' RETURNING id';
  }
  return prepared;
}

export async function createDatabase({ databaseUrl, dataDir, postgresPoolFactory }) {
  const transactionStorage = new AsyncLocalStorage();
  let sqlite;
  let pool;
  let sqliteTransactionQueue = Promise.resolve();
  const usePostgres = Boolean(databaseUrl || postgresPoolFactory);
  const databasePath = usePostgres ? null : path.join(dataDir, 'ivssu-election.sqlite');

  if (usePostgres) {
    pool = postgresPoolFactory
      ? postgresPoolFactory()
      : new Pool({
      connectionString: databaseUrl,
      ssl: { rejectUnauthorized: true },
      max: 8,
      connectionTimeoutMillis: 10_000,
      idleTimeoutMillis: 30_000,
    });
    pool.on('error', (error) => console.error('[database] Unexpected PostgreSQL pool error:', error));
    await pool.query(postgresSchema);
    for (const [table, column, definition] of [
      ['elections', 'registration_open', 'INTEGER NOT NULL DEFAULT 1'],
      ['elections', 'registration_closes_at', 'TIMESTAMPTZ'],
      ['elections', 'voting_starts_at', 'TIMESTAMPTZ'],
      ['elections', 'voting_closes_at', 'TIMESTAMPTZ'],
      ['voters', 'registration_status', "TEXT NOT NULL DEFAULT 'approved'"],
      ['voters', 'email', "TEXT NOT NULL DEFAULT ''"],
      ['voters', 'matric_ciphertext', "TEXT NOT NULL DEFAULT ''"],
    ]) {
      await pool.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${column} ${definition}`);
    }
  } else {
    fs.mkdirSync(dataDir, { recursive: true });
    sqlite = new DatabaseSync(databasePath);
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
  }

  async function query(sql, params = []) {
    if (pool) {
      const client = transactionStorage.getStore() || pool;
      return client.query(preparePostgresSql(sql), params);
    }
    throw new Error('SQLite queries must use their synchronous adapter.');
  }

  async function get(sql, params = []) {
    if (pool) return (await query(sql, params)).rows[0];
    return sqlite.prepare(sql).get(...params);
  }

  async function all(sql, params = []) {
    if (pool) return (await query(sql, params)).rows;
    return sqlite.prepare(sql).all(...params);
  }

  async function run(sql, params = []) {
    if (pool) {
      const result = await query(sql, params);
      return { changes: result.rowCount, lastInsertRowid: result.rows[0]?.id };
    }
    return sqlite.prepare(sql).run(...params);
  }

  async function transaction(callback) {
    if (pool) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await transactionStorage.run(client, callback);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    }

    const task = sqliteTransactionQueue.then(async () => {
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
    sqliteTransactionQueue = task.then(() => undefined, () => undefined);
    return task;
  }

  async function close() {
    if (pool) await pool.end();
    else sqlite.close();
  }

  return { all, close, databasePath, get, run, transaction };
}
