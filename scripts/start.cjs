'use strict';

const { spawn } = require('node:child_process');
const { migrateFromEnvironment } = require('./migrate.cjs');

async function start() {
  if (!process.env.FIELD_KEYRING?.trim()) process.env.FIELD_KEYRING_FILE ||= '/run/secrets/field_keyring';
  await migrateFromEnvironment();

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
