'use strict';
const { before, after } = require('node:test');
const { createSandbox } = require('./mysql-sandbox.cjs');
const { getDatabase, checkDatabase } = require('../lib/mysql.ts');

const db = getDatabase();
let sandbox;
before(async () => {
  sandbox = await createSandbox();
  Object.assign(process.env, sandbox.config);
  await checkDatabase();
});
after(async () => {
  try { await db.close(); }
  finally { await sandbox?.dispose(); }
});
module.exports = { db, resetDatabase: () => sandbox.reset() };
