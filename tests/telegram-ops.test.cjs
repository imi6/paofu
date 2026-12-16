const { test } = require('node:test');
const assert = require('node:assert/strict');
const { db, resetDatabase } = require('./mysql-fixture.cjs');
const { readTelegramConfig, commands } = require('../lib/telegram-config.cjs');
const { getTelegramStatus, handleTelegramUpdate, recordTelegramLogin } = require('../lib/telegram-ops.ts');
const { POST } = require('../app/api/telegram/webhook/route.ts');

const config = {
  TELEGRAM_BOT_USERNAME: '@PortalTestBot', TELEGRAM_PUBLIC_URL: 'https://portal.example.com/',
  TELEGRAM_WEBHOOK_SECRET: 'not-a-real-webhook-secret_'.repeat(2),
};
Object.assign(process.env, config);
test.beforeEach(async () => { await resetDatabase(); });

test('服务端与运维脚本共享地址和命令规范，不生成带凭证或路径的按钮', () => {
  const parsed = readTelegramConfig(config);
  assert.equal(parsed.username, 'PortalTestBot');
  assert.equal(parsed.webhookUrl, 'https://portal.example.com/api/telegram/webhook');
  assert.equal(new Set(commands.map(c => c.command)).size, 15);
  for (const key of ['bind','open','progress','guide','language','keyboard']) {
    assert.ok(commands.some(c => c.command === key));
  }
  for (const value of ['http://app.example.org', 'https://localhost', 'https://127.0.0.1', 'https://[::1]',
    'https://portal.example.com/#x', 'https://user:pw@portal.example.com', 'https://example.com?query',
    'https://example.com/aaa', 'https://example.com:3000', 'not a domain']) {
    assert.equal(readTelegramConfig({...config, TELEGRAM_PUBLIC_URL: value}).origin, null, value);
  }
  assert.equal(readTelegramConfig({...config, TELEGRAM_WEBHOOK_SECRET:'short'}).secret, null);
  assert.equal(readTelegramConfig({...config, TELEGRAM_BOT_USERNAME:'notabot!'}).username, null);
});

test('事务失败可重新投递，乱序回调各自只处理一次，聚合窗口和保留期相互独立', async t => {
  const start = Date.UTC(2026,10,1);
  const clock = t.mock.method(Date, 'now', () => start);
  const handle = () => ({outcome:'handled',body:{run:true}});
  const deliver = (id, fn=handle) => handleTelegramUpdate('PortalTestBot', id, fn);
  await assert.rejects(deliver(301, async () => {
    await recordTelegramLogin('PortalTestBot');
    throw new Error('abort');
  }), /abort/);
  const rolledBack = await getTelegramStatus();
  assert.equal(rolledBack.lastUpdateAt, null);
  assert.equal(rolledBack.lastLoginAt, null);
  assert.equal(rolledBack.processed, 0);
  assert.equal(rolledBack.logins, 0);
  assert.deepEqual(await deliver(301), { run: true });
  assert.deepEqual(await deliver(300), { run: true });
  assert.deepEqual(await deliver(301), { ok: true });
  await recordTelegramLogin('PortalTestBot');
  const status = await getTelegramStatus();
  assert.equal(status.processed, 2);
  assert.equal(status.duplicates, 1);
  assert.equal(status.logins, 1);
  clock.mock.mockImplementation(() => start + 25*3600000);
  const nextDay = await getTelegramStatus();
  assert.equal(nextDay.logins, 0);
  assert.equal(nextDay.processed, 0);
  assert.equal(nextDay.lastLoginAt, new Date(start).toISOString());
  assert.deepEqual(await deliver(301), { ok: true });
  assert.deepEqual(await handleTelegramUpdate('OtherTestBot', 301, handle), { run: true });
  clock.mock.mockImplementation(() => start + 49*3600000);
  assert.deepEqual(await deliver(301), { run: true });
});

test('并发重投同一个更新只运行一次异步业务逻辑，回执不存储回复', async () => {
  let calls = 0;
  const handle = async () => {
    calls++;
    assert.equal(db.inTransaction, true);
    await db.prepare("INSERT INTO telegram_bot_locales (telegram_id, locale) VALUES (?, 'en')").run('910000000001');
    return { outcome: 'handled', body: { text: 'private-response' } };
  };
  const replies = await Promise.all(['PortalTestBot', 'portaltestbot', 'PORTALTESTBOT'].map(bot =>
    handleTelegramUpdate(bot, 500, handle)));
  assert.equal(calls, 1);
  assert.equal(replies.filter(reply => reply.text === 'private-response').length, 1);
  assert.equal(replies.filter(reply => reply.ok).length, 2);
  const status = await getTelegramStatus();
  assert.equal(status.processed, 1);
  assert.equal(status.ignored, 0);
  assert.equal(status.duplicates, 2);
  const receipts = await db.prepare('SELECT * FROM telegram_receipts').all();
  assert.doesNotMatch(JSON.stringify(receipts), /private-response|910000000001/);
});

test('格式错误的回调不进入处理统计，返回禁止缓存', async () => {
  const before = await getTelegramStatus();
  for (const [data, expected] of [['{}',400],['{',400],['{"update_id":-1}',400],['{"update_id":"2020"}',400]]) {
    const res = await POST(new Request('https://portal.example.com/api/telegram/webhook', {
      method:'POST',headers:{'content-type':'application/json','x-telegram-bot-api-secret-token':config.TELEGRAM_WEBHOOK_SECRET},body:data,
    }));
    assert.equal(res.status, expected);
    assert.equal(res.headers.get('cache-control'),'no-store');
    assert.equal(await res.text(), '');
  }
  assert.deepEqual(await getTelegramStatus(), before);
});
