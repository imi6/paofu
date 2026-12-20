"use strict";
const { createHash } = require('node:crypto');
const { readdirSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const mysql = require('mysql2/promise');
const { connectionOptions, schemaVersion, isSupportedMysqlVersion } = require('../lib/mysql-config.cjs');

// 兼容旧版本已经执行过的迁移。当前 SQL 只做了 MySQL 5.7 兼容调整，
// 旧库的结构仍然有效，不能因为文件校验值变化而阻止启动。
const legacyChecksums = new Map(Object.entries({
  '01-core.sql': '2c52318835dedbfec65114b7a1515cfa1dd3b42f90bf3a7c89708a954a63d64b',
  '02-members.sql': '6622077b84b93083116a6a080546cd728cf52126f0e0375987f74e98a3dd6a30',
  '03-inventory.sql': '94aa07b8676b641cc9503aff8c5fae4ca51aa02a99242989f72c64d64f763257',
  '04-billing.sql': '1aab2b058f59ef15d6a3742cf3d8a5acee00df88e4acf2d3e868a220bcc729c7',
  '05-market.sql': 'e308e8476a4f031a0315b4dcbcbfca4b5d6aad2ad75f4dc024cb7b0827f4ccf0',
  '06-telegram.sql': '83439be1369234b37f558b77ed8be666b0260651029256bc5e3bf1ce425b38e2',
  '07-notifications.sql': '6964f10b74315a7e6f116922ecde8d3d9878e99729c8702c1e67229944f1b022',
  '08-admin.sql': '6b0a4b9e494fb7ddfa156f367eb54d0883fa1494ee3d5ac167deff5a2d82ae7f',
  '09-member-mfa.sql': 'c1faf8ca76cb9b3b1d914f668274f29ffb7b5a65cb59534324c612186e83fc2d',
  '10-login.sql': '7d73169e385e51121048704a487086bd9fbaa343977d6a7c314dbbf92f470a59',
  '11-protected.sql': 'd088b44f73e337b9b049fbd8effac17132313d93ca14c6a2360368f579d2f6c8',
  '12-receipts.sql': 'a79fef1d6f5dbcfb2eec93c0fc965f8f861dc34a6ad8001ad0967f4c8328f781',
  '13-events.sql': 'b6f02e683f7d466ad4247db987c3481d184f57619093869db1876574d763404e',
  '14-guards.sql': '05f49cc245ca191367d01abe8c17bd4d42508130a990250b469164a4ee8f1c9a',
  '15-usage.sql': 'fc4d5953577b61486f824333606e6c041aae48f4de9f3fc6fc030246127860b2',
  '16-admin-security.sql': '4aa642374bab6be4ba8e51aa777bcb9fced027aa5ac7ce33cac4711fa5b4ca68'
}));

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
    const checksumValid = file && (file.checksum === row.checksum || legacyChecksums.get(file.name) === row.checksum);
    if (file?.version !== row.version || file.name !== row.name || !checksumValid) {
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
  if (!db || !isSupportedMysqlVersion(version)) {
    throw new Error('MySQL 5.7 或 8.x，并且必须选择数据库');
  }
  const lock = 'paofu:migrate:' + createHash('sha256').update(db).digest('hex').slice(0, 32);
  const [[{ acquired }]] = await conn.execute('SELECT GET_LOCK(?, 30) AS acquired', [lock]);
  if (acquired !== 1) throw new Error('Migration already running');
  try {
    await conn.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version INT UNSIGNED NOT NULL PRIMARY KEY, name VARCHAR(128) NOT NULL,
      checksum CHAR(64) NOT NULL, applied_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`);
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
  const options = connectionOptions(env);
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
module.exports = { migrate, migrations, migrateFromEnvironment, checkedHistory };
