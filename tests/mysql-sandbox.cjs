'use strict';
const { randomBytes } = require('node:crypto');
const mysql = require('mysql2/promise');
const { connectionOptions } = require('../lib/mysql-config.cjs');
const { migrate } = require('../scripts/migrate.cjs');

// No argument accepts a database name. Only schemas created here can be reset or dropped.
async function createSandbox() {
  const env = process.env;
  const database = 'paofutest' + randomBytes(12).toString('hex');
  if (!['127.0.0.1', 'localhost', '::1'].includes(env.TEST_MYSQL_HOST) || env.TEST_MYSQL_USER !== 'paofutest') {
    throw new Error('Configure a loopback-only paofutest account in .env.test (see .env.test.example).');
  }
  const config = {
    MYSQL_DATABASE: database, MYSQL_HOST: env.TEST_MYSQL_HOST, MYSQL_PORT: env.TEST_MYSQL_PORT || '3306',
    MYSQL_USER: env.TEST_MYSQL_USER, MYSQL_PASSWORD: env.TEST_MYSQL_PASSWORD,
    MYSQL_TLS: 'local', MYSQL_PUBLIC_KEY_FILE: env.TEST_MYSQL_PUBLIC_KEY_FILE || '',
    MYSQL_SOCKET: env.TEST_MYSQL_SOCKET || '', MYSQL_POOL_SIZE: '5',
  };
  const options = connectionOptions(config);
  const conn = await mysql.createConnection({ ...options, database: undefined });
  const name = mysql.escapeId(database);
  let created = false;
  async function dispose() {
    try {
      if (created) await conn.query(`DROP DATABASE ${name}`);
      created = false;
    } finally { await conn.end(); }
  }
  try {
    await conn.query(`CREATE DATABASE ${name} CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin`);
    created = true;
    await conn.query(`USE ${name}`);
    await migrate(conn);
    const [rows] = await conn.query(`SELECT table_name AS tbl FROM information_schema.tables
      WHERE table_schema = DATABASE() AND table_name <> 'schema_migrations'`);
    const [keys] = await conn.query(`SELECT table_name AS child, referenced_table_name AS parent
      FROM information_schema.key_column_usage WHERE table_schema = DATABASE() AND referenced_table_name IS NOT NULL`);
    const tables = new Set(rows.map(row => row.tbl));
    const order = [];
    while (tables.size) {
      const leaves = [...tables].filter(table => !keys.some(k => k.parent === table && tables.has(k.child)));
      if (!leaves.length) throw new Error('Unexpected circular fixture dependency');
      for (const table of leaves) { tables.delete(table); order.push(mysql.escapeId(table)); }
    }
    async function reset() {
      if (!created) throw new Error('Inactive sandbox');
      await conn.beginTransaction();
      try {
        for (const table of order) await conn.query(`DELETE FROM ${name}.${table}`);
        await conn.commit();
      } catch (error) { await conn.rollback(); throw error; }
    }
    return { config, reset, dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
}
module.exports = { createSandbox };
