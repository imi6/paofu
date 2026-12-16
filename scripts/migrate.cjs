"use strict";
const { createHash } = require('node:crypto');
const { readdirSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const mysql = require('mysql2/promise');
const { connectionOptions, schemaVersion } = require('../lib/mysql-config.cjs');

function migrations() {
  const folder = join(__dirname, '..', 'mysql', 'schema');
  const names = readdirSync(folder).filter(name => name.endsWith('.sql')).sort();
  if (names.length !== schemaVersion) throw new Error('Incomplete migration set');
  return names.map((name, index) => {
    if (!/^\d{2}-[a-z0-9-]+\.sql$/.test(name) || Number(name.slice(0, 2)) !== index + 1) throw new Error('Invalid migration order');
    const sql = readFileSync(join(folder, name), 'utf8').replace(/\r\n/g, '\n');
    const statements = sql.replace(/^\s*--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean);
    if (!statements.length || statements.some(s => !/^CREATE TABLE IF NOT EXISTS\s/i.test(s))) throw new Error(`Invalid DDL in ${name}`);
    return { version: index + 1, name, checksum: createHash('sha256').update(sql).digest('hex'), statements };
  });
}

async function checkedHistory(conn, files, complete) {
  const [history] = await conn.query('SELECT version, name, checksum FROM schema_migrations ORDER BY version');
  for (const [index, row] of history.entries()) {
    const file = files[index];
    if (file?.version !== row.version || file.name !== row.name || file.checksum !== row.checksum) {
      throw new Error(`Unexpected migration history at version ${index + 1}`);
    }
  }
  if (complete && history.length !== files.length) throw new Error('Pending database migrations');
  const [rows] = await conn.query(`SELECT table_name AS tbl FROM information_schema.tables
    WHERE table_schema = DATABASE() AND engine = 'InnoDB'`);
  const tables = new Set(rows.map(row => row.tbl));
  for (const file of files.slice(0, history.length)) {
    for (const sql of file.statements) {
      const name = /^CREATE TABLE IF NOT EXISTS\s+`?(\w+)`?/i.exec(sql)?.[1];
      if (!name || !tables.has(name)) throw new Error(`Missing InnoDB table for ${file.name}`);
    }
  }
  return history.length;
}

// MySQL DDL commits implicitly. Every step is restartable, and the completion
// record is written only after all statements in its file have succeeded.
async function migrate(conn) {
  const files = migrations();
  const [[{ db, version }]] = await conn.query('SELECT DATABASE() AS db, VERSION() AS version');
  if (!db || !/^8\.4\./.test(version)) throw new Error('MySQL 8.4 and a selected database are required');
  const lock = 'paofu:migrate:' + createHash('sha256').update(db).digest('hex').slice(0, 32);
  const [[{ acquired }]] = await conn.execute('SELECT GET_LOCK(?, 30) AS acquired', [lock]);
  if (acquired !== 1) throw new Error('Migration already running');
  try {
    await conn.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version INT UNSIGNED NOT NULL PRIMARY KEY, name VARCHAR(128) NOT NULL,
      checksum CHAR(64) NOT NULL, applied_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin`);
    const applied = await checkedHistory(conn, files, false);
    for (const { version, name, checksum, statements } of files.slice(applied)) {
      for (const sql of statements) await conn.query(sql);
      await conn.execute('INSERT INTO schema_migrations (version, name, checksum) VALUES (?, ?, ?)', [version, name, checksum]);
    }
    await checkedHistory(conn, files, true);
    return files.length - applied;
  } finally {
    await conn.execute('SELECT RELEASE_LOCK(?)', [lock]);
  }
}

async function migrateFromEnvironment(env = process.env) {
  const { MYSQL_MIGRATION_USER: user, MYSQL_MIGRATION_PASSWORD: password } = env;
  if (!user || !password || user.trim() === env.MYSQL_USER?.trim()) throw new Error('Configure a separate MYSQL_MIGRATION_USER and MYSQL_MIGRATION_PASSWORD');
  const options = connectionOptions({ ...env, MYSQL_USER: user, MYSQL_PASSWORD: password });
  const conn = await mysql.createConnection(options);
  try { console.log(`MySQL schema v${schemaVersion}: ${await migrate(conn)} migration(s) applied.`); }
  finally { await conn.end(); }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--check') {
    const conn = await mysql.createConnection(connectionOptions(process.env));
    try {
      await checkedHistory(conn, migrations(), true);
      console.log(`MySQL schema v${schemaVersion}: checksums and InnoDB tables verified.`);
    } finally { await conn.end(); }
    return;
  }
  if (args.length) throw new Error('Usage: npm run db:migrate [-- --check]');
  await migrateFromEnvironment();
}
if (require.main === module) main().catch(error => {
  console.error('Migration stopped:', error.code || error.message);
  process.exitCode = 1;
});
module.exports = { migrate, migrations, migrateFromEnvironment };
