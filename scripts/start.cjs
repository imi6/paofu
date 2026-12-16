'use strict';

const { spawn } = require('node:child_process');
const { migrateFromEnvironment } = require('./migrate.cjs');

async function start() {
  await migrateFromEnvironment();

  // 迁移完成后移除高权限凭据，避免传给长期运行的网站进程。
  delete process.env.MYSQL_MIGRATION_USER;
  delete process.env.MYSQL_MIGRATION_PASSWORD;

  const server = spawn(process.execPath, ['server.js'], {
    env: process.env,
    stdio: 'inherit',
  });

  const forwardSignal = signal => {
    if (server.exitCode === null && server.signalCode === null) server.kill(signal);
  };
  const onSigint = () => forwardSignal('SIGINT');
  const onSigterm = () => forwardSignal('SIGTERM');

  process.on('SIGINT', onSigint);
  process.on('SIGTERM', onSigterm);

  server.once('error', error => {
    console.error('Application server failed to start:', error.message);
    process.exitCode = 1;
  });
  server.once('exit', (code, signal) => {
    process.removeListener('SIGINT', onSigint);
    process.removeListener('SIGTERM', onSigterm);
    process.exitCode = signal ? 1 : (code ?? 1);
  });
}

start().catch(error => {
  console.error('Application startup stopped:', error.code || error.message);
  process.exitCode = 1;
});
