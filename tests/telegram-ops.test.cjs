const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readTelegramConfig, commands } = require('../lib/telegram-config.cjs');
const { getTelegramStatus, handleTelegramUpdate, recordTelegramLogin } = require('../lib/telegram-ops.ts');
const { getDatabase } = require('../lib/db.ts');
const { POST } = require('../app/api/telegram/webhook/route.ts');

const config = {
  TELEGRAM_BOT_USERNAME: '@PortalTestBot', TELEGRAM_PUBLIC_URL: 'https://portal.example.com/',
  TELEGRAM_WEBHOOK_SECRET: 'not-a-real-webhook-secret_'.repeat(2),
};
Object.assign(process.env, config);
assert.ok(getDatabase().memory);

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

test('事务失败可重新投递，乱序回调各自只处理一次，聚合窗口和保留期相互独立', t => {
  const start = Date.UTC(2026,10,1);
  const clock = t.mock.method(Date, 'now', () => start);
  const handle = () => ({outcome:'handled',body:{run:true}});
  const deliver = (id, fn=handle) => handleTelegramUpdate('PortalTestBot', id, fn);
  assert.throws(() => deliver(301, () => {throw new Error('abort')}),/abort/);
  assert.equal(getTelegramStatus().lastUpdateAt,null);
  assert.deepEqual(deliver(301), {run:true});
  assert.deepEqual(deliver(300), {run:true});
  assert.deepEqual(deliver(301), {ok:true});
  recordTelegramLogin('PortalTestBot');
  assert.equal(getTelegramStatus().processed,2);
  assert.equal(getTelegramStatus().duplicates,1);
  clock.mock.mockImplementation(() => start + 25*3600000);
  assert.equal(getTelegramStatus().logins,0);
  assert.equal(getTelegramStatus().processed,0);
  assert.equal(getTelegramStatus().lastLoginAt,new Date(start).toISOString());
  assert.deepEqual(deliver(301), {ok:true});
  assert.deepEqual(handleTelegramUpdate('OtherTestBot',301,handle),{run:true});
  clock.mock.mockImplementation(() => start + 49*3600000);
  assert.deepEqual(deliver(301), {run:true});
});

test('格式错误的回调不进入处理统计，返回禁止缓存', async () => {
  const before = getTelegramStatus();
  for (const [data, expected] of [['{}',400],['{',400],['{"update_id":-1}',400],['{"update_id":"2020"}',400]]) {
    const res = await POST(new Request('https://portal.example.com/api/telegram/webhook', {
      method:'POST',headers:{'content-type':'application/json','x-telegram-bot-api-secret-token':config.TELEGRAM_WEBHOOK_SECRET},body:data,
    }));
    assert.equal(res.status, expected);
    assert.equal(res.headers.get('cache-control'),'no-store');
  }
  assert.deepEqual(getTelegramStatus(),before);
});
