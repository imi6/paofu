'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { mkdtempDisposableSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const mysql = require('mysql2/promise');
const { seal } = require('../lib/field-vault.cjs');
const { readTelegramEnvironment } = require('../lib/runtime-settings.cjs');
const { run } = require('../scripts/telegram.cjs');
const { readTelegramConfig, commands, commandsEn } = require('../lib/telegram-config.cjs');

const env = {
  TELEGRAM_BOT_TOKEN: '123456789:OFFLINE_ONLY_0123456789_abcdefghijk',
  TELEGRAM_BOT_USERNAME: 'ExampleTestBot',
  TELEGRAM_PUBLIC_URL: 'https://bot.example.com',
  TELEGRAM_WEBHOOK_SECRET: 'offline_secret_0123456789_abcdefghijk',
};
const { webhookUrl } = readTelegramConfig(env);
const scope = { type: 'all_private_chats' };
const webhookInfo = {
  url: webhookUrl, allowed_updates: ['callback_query', 'message'], pending_update_count: 7,
  last_error_date: 1700000000, last_error_message: 'REMOTE_TEXT',
};
const results = {
  getMe: { username: 'exampletestbot' }, getWebhookInfo: webhookInfo, getMyCommands: commands,
  setWebhook: true, setMyCommands: true,
};

async function invoke(args, { config = env, replies = {}, respond } = {}) {
  const calls = [];
  const lines = [];
  const print = line => lines.push(line);
  const fetchImpl = async (url, init) => {
    const method = url.split('/').at(-1);
    calls.push({ url, init, method, body: JSON.parse(init.body) });
    if (respond) return respond(url);
    const lang = method === 'getMyCommands' && JSON.parse(init.body).language_code;
    const result = lang === 'en' ? (replies.commandsEn ?? commandsEn) : { ...results, ...replies }[method];
    return Response.json({ ok: true, result });
  };
  const code = await run(args, { env: config, fetchImpl, log: print, error: print });
  const text = lines.join('\n');
  for (const value of [env.TELEGRAM_BOT_TOKEN, env.TELEGRAM_WEBHOOK_SECRET, 'api.telegram.org', 'REMOTE_TEXT']) {
    assert.ok(!text.includes(value), 'output must not expose credentials, request URL or remote text');
  }
  return { code, text, calls, methods: calls.map(c => c.method) };
}

const dbEnv = {
  ...env, MYSQL_HOST: 'localhost', MYSQL_DATABASE: 'offline_test',
  MYSQL_USER: 'offline_cli', MYSQL_PASSWORD: 'offline_only_dummy_password',
};
const dbRow = { telegram_public_url: 'https://saved.example.com', telegram_bot_username: 'SavedTestBot' };

function stubSettings(t, rows) {
  const execute = t.mock.fn(async () => [rows]);
  const end = t.mock.fn(async () => {});
  t.mock.method(mysql, 'createConnection', async () => ({ execute, end }));
  return { execute, end };
}

function encryptedSettings(t) {
  const key = randomBytes(16).toString('hex');
  const secret = randomBytes(24).toString('hex');
  const dir = mkdtempDisposableSync(join(tmpdir(), 'telegram-cli-'));
  t.after(() => dir.remove());
  const file = join(dir.path, 'offline-key');
  writeFileSync(file, `${key}\n`, { mode: 0o600 });
  t.mock.property(process, 'env', { FIELD_ENCRYPTION_KEY: key });
  const box = seal(secret, 'runtime-settings:telegram-webhook-secret');
  const db = stubSettings(t, [{ ...dbRow, telegram_webhook_secret_box: box }]);
  return { ...db, key, file, secret };
}

test('file-only setup uses the saved webhook and preserves inline key support', async t => {
  const { key, file, secret, execute, end } = encryptedSettings(t);
  delete process.env.FIELD_ENCRYPTION_KEY;
  process.env.FIELD_ENCRYPTION_KEY_FILE = file;
  const url = `${dbRow.telegram_public_url}/api/telegram/webhook`;
  const result = await invoke(['setup', '--apply'], {
    config: { ...dbEnv, FIELD_ENCRYPTION_KEY_FILE: file },
    replies: { getMe: { username: dbRow.telegram_bot_username }, getWebhookInfo: { ...webhookInfo, url } },
  });
  assert.equal(result.code, 0);
  assert.equal(result.calls[1].body.url, url);
  assert.equal(result.calls[1].body.secret_token, secret);
  for (const value of [key, file, secret, dbEnv.MYSQL_PASSWORD]) assert.ok(!result.text.includes(value));
  assert.equal(execute.mock.callCount(), 1);
  assert.equal(end.mock.callCount(), 1);
  assert.equal(process.env.FIELD_ENCRYPTION_KEY, undefined);
  delete process.env.FIELD_ENCRYPTION_KEY_FILE;
  process.env.FIELD_ENCRYPTION_KEY = key;
  const inline = await readTelegramEnvironment({ ...dbEnv, FIELD_ENCRYPTION_KEY: key });
  assert.equal(inline.TELEGRAM_WEBHOOK_SECRET, secret);
});

test('encrypted settings reject missing, wrong, unreadable or conflicting keys without fallback or leaks', async t => {
  const { key, file, secret, execute, end } = encryptedSettings(t);
  // Even a matching process key and a valid env webhook must not mask the supplied configuration.
  await assert.rejects(readTelegramEnvironment(dbEnv));
  const wrong = randomBytes(16).toString('hex');
  const cases = [
    {}, { FIELD_ENCRYPTION_KEY: wrong }, { FIELD_ENCRYPTION_KEY_FILE: `${file}.missing` },
    { FIELD_ENCRYPTION_KEY: key, FIELD_ENCRYPTION_KEY_FILE: file },
  ];
  for (const fields of cases) {
    delete process.env.FIELD_ENCRYPTION_KEY;
    delete process.env.FIELD_ENCRYPTION_KEY_FILE;
    Object.assign(process.env, fields);
    const config = { ...dbEnv, ...fields };
    await assert.rejects(readTelegramEnvironment(config), err => {
      for (const value of [key, wrong, file, secret, dbEnv.MYSQL_PASSWORD, env.TELEGRAM_WEBHOOK_SECRET]) {
        assert.ok(!err.message.includes(value));
      }
      return true;
    });
    const result = await invoke(['setup', '--apply'], { config });
    assert.notEqual(result.code, 0);
    assert.deepEqual(result.calls, []);
    for (const value of [key, wrong, file, secret, dbEnv.MYSQL_PASSWORD]) assert.ok(!result.text.includes(value));
  }
  assert.equal(execute.mock.callCount(), 1 + cases.length * 2);
  assert.equal(end.mock.callCount(), execute.mock.callCount());
});

test('offline plan skips MySQL; a complete socket configuration reads settings even without a key', async t => {
  const rows = [];
  const { execute, end } = stubSettings(t, rows);
  const plan = await invoke(['plan'], { config: { ...env, FIELD_ENCRYPTION_KEY_FILE: 'unused' } });
  assert.equal(plan.code, 0);
  assert.deepEqual(plan.calls, []);
  assert.equal(execute.mock.callCount(), 0);
  const config = { ...dbEnv, MYSQL_HOST: undefined, MYSQL_SOCKET: '/offline/mysql.sock' };
  assert.equal(await readTelegramEnvironment(config), config);
  rows.push({ ...dbRow, telegram_webhook_secret_box: null });
  const saved = await readTelegramEnvironment(config);
  assert.equal(saved.TELEGRAM_BOT_USERNAME, dbRow.telegram_bot_username);
  assert.equal(saved.TELEGRAM_WEBHOOK_SECRET, '');
  assert.equal(end.mock.callCount(), 2);
});

test('database errors do not expose driver diagnostics or fall back to env', async t => {
  const { execute, end } = stubSettings(t, []);
  execute.mock.mockImplementation(() => { throw new Error(`REMOTE_TEXT ${dbEnv.MYSQL_PASSWORD}`); });
  await assert.rejects(readTelegramEnvironment(dbEnv), err =>
    !err.message.includes(dbEnv.MYSQL_PASSWORD) && !err.message.includes('REMOTE_TEXT'));
  assert.equal(end.mock.callCount(), 1);
});

test('help is the default and plan/setup are identical offline previews without a token', async () => {
  const help = await invoke([], { config: {} });
  assert.equal(help.code, 0);
  assert.match(help.text, /setup --apply/);
  assert.deepEqual(help.calls, []);
  const plan = await invoke(['plan'], { config: { ...env, TELEGRAM_BOT_TOKEN: undefined } });
  assert.equal(plan.code, 0);
  assert.deepEqual(plan.calls, []);
  assert.ok(plan.text.includes(webhookUrl));
  assert.match(plan.text, /"drop_pending_updates":false/);
  assert.match(plan.text, /all_private_chats/);
  assert.ok(plan.text.includes(JSON.stringify(commands)));
  assert.ok(plan.text.includes(JSON.stringify(commandsEn)));
  assert.deepEqual(commands.map(c => c.command), commandsEn.map(c => c.command));
  assert.ok(commandsEn.every(c => /^[\x20-\x7e]+$/.test(c.description)));
  assert.deepEqual(await invoke(['setup']), plan);
});

test('invalid arguments or missing configuration never make a request', async () => {
  for (const args of [['status', '--apply'], ['setup', '--apply', '--apply'], [env.TELEGRAM_BOT_TOKEN]]) {
    const result = await invoke(args);
    assert.notEqual(result.code, 0);
    assert.deepEqual(result.calls, []);
  }
  for (const key of Object.keys(env)) {
    const config = { ...env, [key]: '' };
    const result = await invoke(['setup', '--apply'], { config });
    assert.notEqual(result.code, 0);
    assert.deepEqual(result.calls, []);
    const offline = await invoke(['plan'], { config });
    assert.equal(offline.code === 0, key === 'TELEGRAM_BOT_TOKEN');
    assert.deepEqual(offline.calls, []);
  }
});

test('status only reads private chat configuration and formats delivery diagnostics', async () => {
  const result = await invoke(['status']);
  assert.equal(result.code, 0);
  assert.deepEqual(result.methods, ['getMe', 'getWebhookInfo', 'getMyCommands', 'getMyCommands']);
  assert.deepEqual(result.calls.map(c => c.body), [{}, {}, { scope }, { scope, language_code: 'en' }]);
  assert.match(result.text, /待投递数：7/);
  assert.match(result.text, /2023-11-14T22:13:20\.000Z/);
});

test('setup --apply validates identity before writing and checks both settings afterward', async () => {
  const result = await invoke(['setup', '--apply']);
  assert.equal(result.code, 0);
  assert.deepEqual(result.methods, ['getMe', 'setWebhook', 'setMyCommands', 'setMyCommands', 'getWebhookInfo', 'getMyCommands', 'getMyCommands']);
  for (const { method, url, init } of result.calls) {
    assert.equal(url, `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`);
    assert.equal(init.method, 'POST');
    assert.equal(init.redirect, 'error');
    assert.ok(init.signal instanceof AbortSignal);
  }
  assert.deepEqual(result.calls[1].body, {
    url: webhookUrl, secret_token: env.TELEGRAM_WEBHOOK_SECRET,
    allowed_updates: ['message', 'callback_query'], drop_pending_updates: false,
  });
  assert.deepEqual(result.calls[2].body, { commands, scope });
  assert.deepEqual(result.calls[3].body, { commands: commandsEn, scope, language_code: 'en' });
  assert.deepEqual(result.calls[5].body, { scope });
  assert.deepEqual(result.calls[6].body, { scope, language_code: 'en' });
  for (const args of [['status'], ['setup', '--apply']]) {
    const mismatch = await invoke(args, { replies: { getMe: { username: 'REMOTE_TEXT' } } });
    assert.notEqual(mismatch.code, 0);
    assert.deepEqual(mismatch.methods, ['getMe']);
  }
});

test('status fails on individual differences and malformed data, without echoing remote values', async () => {
  for (const change of [
    { url: 'https://example.com/REMOTE_TEXT' }, { allowed_updates: ['message'] },
    { pending_update_count: -1 }, { last_error_date: 'REMOTE_TEXT' },
  ]) {
    const result = await invoke(['status'], { replies: { getWebhookInfo: { ...webhookInfo, ...change } } });
    assert.notEqual(result.code, 0);
  }
  const changed = [{ ...commands[0], description: 'REMOTE_TEXT' }, ...commands.slice(1)];
  const result = await invoke(['status'], { replies: { getMyCommands: changed } });
  assert.notEqual(result.code, 0);
  assert.match(result.text, /描述不同/);
  const verify = await invoke(['setup', '--apply'], { replies: { getMyCommands: [] } });
  assert.notEqual(verify.code, 0);
  assert.match(verify.text, /缺少/);
  const missingEnglish = await invoke(['status'], { replies: { commandsEn: [] } });
  assert.notEqual(missingEnglish.code, 0);
  assert.match(missingEnglish.text, /英文：缺少/);
});

test('HTTP, API, JSON, network and write failures stop immediately with safe diagnostics', async () => {
  for (const respond of [
    url => { throw new Error(`REMOTE_TEXT ${url}`); },
    url => new Response(`REMOTE_TEXT ${url}`, { status: 500 }),
    url => new Response(`REMOTE_TEXT ${url}`),
    url => Response.json({ ok: false, description: `REMOTE_TEXT ${url}` }),
  ]) {
    const result = await invoke(['setup', '--apply'], { respond });
    assert.notEqual(result.code, 0);
    assert.deepEqual(result.methods, ['getMe']);
    assert.match(result.text, /getMe/);
  }
  const result = await invoke(['setup', '--apply'], { replies: { setWebhook: false } });
  assert.notEqual(result.code, 0);
  assert.deepEqual(result.methods, ['getMe', 'setWebhook']);
});

test('a request timeout fails closed without printing the request URL', async t => {
  const timer = t.mock.method(AbortSignal, 'timeout', () => AbortSignal.abort());
  const result = await invoke(['status'], { respond: url => { throw new Error(url); } });
  assert.equal(timer.mock.calls[0].arguments[0], 10_000);
  assert.equal(result.calls[0].init.signal.aborted, true);
  assert.notEqual(result.code, 0);
  assert.match(result.text, /getMe 超时/);
});
