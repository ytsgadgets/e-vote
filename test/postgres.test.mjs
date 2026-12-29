import assert from 'node:assert/strict';
import test from 'node:test';
import { newDb } from 'pg-mem';
import { createDatabase } from '../database.js';

test('PostgreSQL schema, SQL adapter, and transaction commit', async () => {
  const memoryDatabase = newDb();
  const { Pool } = memoryDatabase.adapters.createPg();
  const database = await createDatabase({
    databaseUrl: 'postgresql://test:password@localhost/test',
    dataDir: '',
    postgresPoolFactory: () => new Pool(),
  });

  try {
    const createdElection = await database.run(
      `INSERT OR IGNORE INTO elections
        (slug, title, organization, status, starts_at, screening_url)
       VALUES (?, ?, ?, 'draft', ?, ?)`,
      ['test-election', 'Test election', 'IVSSU', '2026-12-29T19:00:00+01:00', 'https://example.test'],
    );
    assert.equal(createdElection.changes, 1);
    assert.ok(createdElection.lastInsertRowid);

    const duplicateElection = await database.run(
      `INSERT OR IGNORE INTO elections
        (slug, title, organization, status, starts_at, screening_url)
       VALUES (?, ?, ?, 'draft', ?, ?)`,
      ['test-election', 'Duplicate election', 'IVSSU', '2026-12-29T19:00:00+01:00', 'https://example.test'],
    );
    assert.equal(duplicateElection.changes, 0);

    const storedElection = await database.get('SELECT id, status FROM elections WHERE slug = ?', ['test-election']);
    assert.equal(storedElection.id, createdElection.lastInsertRowid);
    assert.equal(storedElection.status, 'draft');

    await database.run(
      "UPDATE elections SET status = 'closed', closed_at = datetime('now') WHERE id = ?",
      [storedElection.id],
    );
    assert.equal((await database.get('SELECT status FROM elections WHERE id = ?', [storedElection.id])).status, 'closed');

    await database.transaction(async () => {
      await database.run(
        'INSERT INTO admins (email, name, password_hash) VALUES (?, ?, ?)',
        ['committee@example.test', 'Committee', 'hash'],
      );
    });
    const admin = await database.get('SELECT id FROM admins WHERE email = ?', ['committee@example.test']);
    assert.ok(admin);
    await assert.rejects(database.run(
      'INSERT INTO admins (email, name, password_hash) VALUES (?, ?, ?)',
      ['second@example.test', 'Second', 'hash'],
    ));

    const voterResult = await database.run(
      `INSERT OR IGNORE INTO voters
        (election_id, name, email, matric_hash, voter_key_hash, access_hash, registration_status)
       VALUES (?, ?, ?, ?, ?, ?, 'approved')`,
      [storedElection.id, 'Member', 'member@example.test', 'matric-hash', 'voter-key-hash', 'access-hash'],
    );
    assert.equal(voterResult.changes, 1);
    const voter = await database.get('SELECT id FROM voters WHERE email = ?', ['member@example.test']);
    const duplicateEmail = await database.run(
      `INSERT OR IGNORE INTO voters
        (election_id, name, email, matric_hash, voter_key_hash, access_hash, registration_status)
       VALUES (?, ?, ?, ?, ?, ?, 'approved')`,
      [storedElection.id, 'Duplicate', 'MEMBER@example.test', 'other-matric-hash', 'other-voter-key', 'other-access'],
    );
    assert.equal(duplicateEmail.changes, 0);

    const participation = await database.run(
      'INSERT OR IGNORE INTO participation (election_id, voter_id) VALUES (?, ?)',
      [storedElection.id, voter.id],
    );
    assert.equal(participation.changes, 1);
    const duplicateParticipation = await database.run(
      'INSERT OR IGNORE INTO participation (election_id, voter_id) VALUES (?, ?)',
      [storedElection.id, voter.id],
    );
    assert.equal(duplicateParticipation.changes, 0);

    await database.run(
      'INSERT INTO voter_sessions (voter_id, token_hash, expires_at) VALUES (?, ?, ?)',
      [voter.id, 'expired-token-hash', '2000-01-01T00:00:00.000Z'],
    );
    await database.run(
      'DELETE FROM voter_sessions WHERE julianday(expires_at) < julianday(?) OR revoked_at IS NOT NULL',
      [new Date().toISOString()],
    );
    assert.equal(await database.get('SELECT id FROM voter_sessions WHERE token_hash = ?', ['expired-token-hash']), undefined);
  } finally {
    await database.close();
  }
});
