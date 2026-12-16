'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const mysql = require('mysql2/promise');
const { db, resetDatabase } = require('./mysql-fixture.cjs');
const { migrate } = require('../scripts/migrate.cjs');
const { connectionOptions } = require('../lib/mysql-config.cjs');

const put = id => db.prepare('INSERT INTO telegram_bot_locales (telegram_id, locale) VALUES (?, ?)').run(id, 'en');
const list = () => db.prepare('SELECT telegram_id FROM telegram_bot_locales ORDER BY telegram_id').all();
test.beforeEach(() => resetDatabase());

test('running migrations twice keeps data and detects a changed migration checksum', async () => {
  const conn = await mysql.createConnection(connectionOptions(process.env));
  try {
    await put('101');
    assert.equal(await migrate(conn), 0);
    assert.deepEqual(await list(), [{ telegram_id: '101' }]);
    const [[{ checksum }]] = await conn.query('SELECT checksum FROM schema_migrations WHERE version = 1');
    try {
      await conn.query("UPDATE schema_migrations SET checksum = '' WHERE version = 1");
      await assert.rejects(migrate(conn), /migration history/);
    } finally {
      await conn.execute('UPDATE schema_migrations SET checksum = ? WHERE version = 1', [checksum]);
    }
  } finally { await conn.end(); }
});

test('nested writes roll back independently; an outer failure undoes the released savepoint', async () => {
  assert.equal(db.inTransaction, false);
  await db.transaction(async () => {
    assert.equal(db.inTransaction, true);
    await put('101');
    await assert.rejects(db.transaction(async () => { await put('102'); throw new Error('inner'); }), /inner/);
    assert.deepEqual(await list(), [{ telegram_id: '101' }]);
  });
  await assert.rejects(db.transaction(async () => {
    await db.transaction(() => put('103'));
    throw new Error('outer');
  }), /outer/);
  assert.deepEqual(await list(), [{ telegram_id: '101' }]);
  assert.equal(db.inTransaction, false);
});

test('concurrent transactions do not observe each other’s uncommitted rows', async () => {
  let signal, release;
  const started = new Promise(resolve => { signal = resolve; });
  const blocked = new Promise(resolve => { release = resolve; });
  const writer = db.transaction(async () => {
    await put('101');
    signal();
    await blocked;
  });
  try {
    await Promise.race([started, writer]);
    assert.deepEqual(await db.transaction(list), []);
  } finally { release(); await writer; }
  assert.deepEqual(await list(), [{ telegram_id: '101' }]);
});

test('MySQL errors expose the conflict code but not SQL, table, or bound values', async () => {
  await put('201595');
  await assert.rejects(put('201595'), error => {
    assert.equal(error.code, 'ER_DUP_ENTRY');
    assert.doesNotMatch(String(error.stack) + JSON.stringify(error), /201595|telegram_bot_locales|INSERT INTO/);
    return true;
  });
  const result = await db.prepare('UPDATE telegram_bot_locales SET locale=? WHERE telegram_id=?').run('en', '201595');
  assert.equal(result.changes, 0);
});
