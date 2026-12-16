const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { getDatabase } = require('../lib/db.ts');
const {
  notificationsConfigured, notificationsEnabled, setNotifications,
  queueTelegramNotification: queue, flushTelegramNotifications: flush,
} = require('../lib/telegram-notifications.ts');

assert.equal(process.env.DATABASE_PATH, ':memory:');
const db = getDatabase();
assert.ok(db.memory);
const env = {
  TELEGRAM_PUBLIC_URL: 'https://portal.example.org/', TELEGRAM_BOT_USERNAME: '@OfflineTestBot',
  TELEGRAM_WEBHOOK_SECRET: 'offline-secret-for-testing-only_'.repeat(2),
  TELEGRAM_NOTIFY_TOKEN: '123456789:OFFLINE_ONLY_0123456789_abcdefghijk',
  TELEGRAM_BOT_TOKEN: '987654321:CLI_ONLY_0123456789_abcdefghijk',
};
const ok = () => Response.json({ ok: true });
const member = 'private-member';
const chat = '4912345678901';

beforeEach(t => {
  Object.assign(process.env, env);
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected global fetch'); });
  t.after(() => assert.equal(globalThis.fetch.mock.callCount(), 0));
});

function fixture() {
  require('../lib/members.ts').listMembers();
  setNotifications(member, false);
  db.exec('DELETE FROM members; DELETE FROM telegram_subscriptions; DELETE FROM telegram_notification_outbox;');
  const insert = db.prepare('INSERT INTO members (id, name, telegram_id, last_active_at) VALUES (?, ?, ?, ?)');
  insert.run(member, 'PrivateName', chat, new Date().toISOString());
  require('../lib/telegram-workbench.ts').setBotLocale(chat, 'zh-CN');
  return id => insert.run('other', 'OtherName', id, new Date().toISOString());
}

test('运行时独立配置；未启用或尚未初始化会员表时不依赖 members', async t => {
  const send = t.mock.fn(ok);
  const members = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'members'");
  assert.equal(members.get(), undefined);
  for (const [key, value] of [
    ['TELEGRAM_NOTIFY_TOKEN', ''], ['TELEGRAM_NOTIFY_TOKEN', `${env.TELEGRAM_NOTIFY_TOKEN}/bad`],
    ['TELEGRAM_WEBHOOK_SECRET', 'short'], ['TELEGRAM_BOT_USERNAME', 'bad!'],
    ['TELEGRAM_PUBLIC_URL', 'https://other.example.org/bad'], ['TELEGRAM_PUBLIC_URL', 'http://localhost'],
  ]) {
    process.env[key] = value;
    assert.equal(notificationsConfigured(), false);
    queue(member, 'bill-paid', 'offline');
    await flush(1, send);
    process.env[key] = env[key];
  }
  assert.equal(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'telegram_notification_outbox'").get(), undefined);
  assert.equal(notificationsConfigured(), true);
  queue(member, 'bill-paid', 'offline');
  assert.equal(notificationsEnabled(member), false);
  await flush(1, send);
  assert.equal(members.get(), undefined);
  assert.equal(send.mock.callCount(), 0);
});

test('仅已绑定的本人主动订阅，默认关闭，群组、无绑定及换绑均不投递', async t => {
  const add = fixture();
  const send = t.mock.fn(ok);
  queue(member, 'bill-created', 'before');
  assert.equal(notificationsEnabled(member), false);
  db.exec(`INSERT INTO members (id, name, local_login, password_salt, password_hash, last_active_at)
    VALUES ('local', 'local', 'local', 'salt', 'hash', 'now')`);
  add('-12345678');
  for (const id of ['local', 'other', 'unknown']) {
    setNotifications(id, true);
    assert.equal(notificationsEnabled(id), false);
    queue(id, 'bill-created', 'private');
  }
  setNotifications(member, true);
  assert.equal(notificationsEnabled(member), true);
  await flush(10, send);
  queue(member, 'opening-rejected', 'after');
  db.prepare('UPDATE members SET telegram_id = ? WHERE id = ?').run('55544433', member);
  assert.equal(notificationsEnabled(member), false);
  await flush(10, send);
  assert.equal(send.mock.callCount(), 0);
});

test('随业务回滚，按会员、状态和事件去重；只给本人发通用双语状态和本站按钮', async t => {
  const add = fixture();
  add('55667788');
  const send = t.mock.fn(ok);
  const event = 'private-bill-81234567-$123.45-private-address';
  setNotifications(member, true);
  setNotifications('other', true);
  assert.throws(db.transaction(() => { queue(member, 'bill-paid', 'rollback'); throw new Error('rollback'); }), /rollback/);
  const kinds = ['opening-approved', 'opening-rejected', 'bill-created', 'bill-verified', 'bill-paid'];
  for (const kind of kinds) {
    db.transaction(() => { queue(member, kind, event); queue(member, kind, event); })();
    queue('other', kind, event);
  }
  setNotifications(member, true);
  require('../lib/telegram-workbench.ts').setBotLocale(chat, 'en');
  await flush(2, send);
  assert.equal(send.mock.callCount(), 2);
  await flush(10, send);
  for (const kind of kinds) queue(member, kind, event);
  await flush(10, send);
  assert.equal(send.mock.callCount(), 10);
  const texts = new Set();
  for (const { arguments: [url, options] } of send.mock.calls) {
    assert.ok(url === `https://api.telegram.org/bot${env.TELEGRAM_NOTIFY_TOKEN}/sendMessage`);
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    const { chat_id, text, reply_markup, protect_content, link_preview_options, ...extra } = JSON.parse(options.body);
    assert.deepEqual(extra, {});
    assert.equal(protect_content, true);
    assert.equal(link_preview_options.is_disabled, true);
    assert.ok([Number(chat), 55667788].includes(chat_id));
    assert.match(text, chat_id === Number(chat) ? /application|bill/i : /申请|账单/);
    const button = reply_markup.inline_keyboard[0][0];
    assert.deepEqual(reply_markup, { inline_keyboard: [[{ text: button.text,
      url: env.TELEGRAM_PUBLIC_URL + (/bill|账单/i.test(text) ? 'bills' : 'me') }]] });
    assert.doesNotMatch(`${text}${button.text}`, /\d|\$|private|name|address|验证码|地址|https?:/i);
    texts.add(text);
  }
  assert.equal(texts.size, 10);
});

test('同一事件仅一个并发投递者；发送中退订及重新订阅不会恢复旧任务', async t => {
  fixture();
  setNotifications(member, true);
  queue(member, 'bill-paid', 'A');
  let done;
  const send = t.mock.fn(() => new Promise(resolve => { done = resolve; }));
  const inFlight = flush(2, send);
  const second = t.mock.fn(ok);
  await flush(2, second);
  assert.equal(send.mock.callCount(), 1);
  assert.equal(second.mock.callCount(), 0);
  queue(member, 'bill-paid', 'B');
  delete process.env.TELEGRAM_NOTIFY_TOKEN;
  setNotifications(member, false);
  assert.equal(notificationsEnabled(member), false);
  process.env.TELEGRAM_NOTIFY_TOKEN = env.TELEGRAM_NOTIFY_TOKEN;
  setNotifications(member, true);
  done(Response.json({ ok: false }));
  await inFlight;
  queue(member, 'bill-paid', 'A');
  queue(member, 'bill-paid', 'B');
  t.mock.method(Date, 'now', () => 9_000_000_000_000);
  await flush(10, second);
  assert.equal(second.mock.callCount(), 0);
});

test('失败退避、尊重 retry_after；配置恢复后继续，不输出或保存请求错误', async t => {
  fixture();
  const logs = ['error', 'warn', 'log'].map(key => t.mock.method(console, key, () => {}));
  let time = Date.now();
  t.mock.method(Date, 'now', () => time);
  setNotifications(member, true);
  queue(member, 'bill-verified', 'private-event');
  const send = t.mock.fn(ok);
  send.mock.mockImplementationOnce(async url => { throw new Error(`network ${url}`); });
  send.mock.mockImplementationOnce(() => Response.json({ ok: false, parameters: { retry_after: 120 } }, { status: 429 }), 1);
  send.mock.mockImplementationOnce(() => Response.json({ ok: false }), 2);
  await flush(10, send);
  await flush(10, send);
  assert.equal(send.mock.callCount(), 1);
  time += 30_000;
  await flush(10, send);
  time += 119_999;
  await flush(10, send);
  assert.equal(send.mock.callCount(), 2);
  time++;
  await flush(10, send);
  time += 120_000;
  delete process.env.TELEGRAM_NOTIFY_TOKEN;
  await flush(10, send);
  assert.equal(send.mock.callCount(), 3);
  process.env.TELEGRAM_NOTIFY_TOKEN = env.TELEGRAM_NOTIFY_TOKEN;
  await flush(10, send);
  time += 3_600_000;
  await flush(10, send);
  assert.equal(send.mock.callCount(), 4);
  assert.ok(logs.every(log => log.mock.callCount() === 0));
  const rows = JSON.stringify(db.prepare('SELECT * FROM telegram_notification_outbox').all());
  assert.doesNotMatch(rows, /private-event|private-member|api\.telegram\.org|OFFLINE_ONLY|network/);
});

test('异常中断的租约超时恢复，旧投递者不能覆盖新结果；单次处理有上限', async t => {
  fixture();
  let time = Date.now();
  t.mock.method(Date, 'now', () => time);
  const send = t.mock.fn(ok);
  setNotifications(member, true);
  queue(member, 'bill-created', 'abandoned');
  let resume;
  const pending = flush(1, () => new Promise(resolve => { resume = resolve; }));
  time += 60_001;
  await flush(1, send);
  resume(Response.json({ ok: false }));
  await pending;
  time += 60_001;
  await flush(1, send);
  assert.equal(send.mock.callCount(), 1);
  for (let i = 0; i < 30; i++) queue(member, 'bill-created', String(i));
  for (const limit of [0, -1, Infinity, NaN]) await flush(limit, send);
  assert.equal(send.mock.callCount(), 1);
  await flush(1000, send);
  assert.equal(send.mock.callCount(), 26);
  await flush(10, send);
  assert.equal(send.mock.callCount(), 31);
});
