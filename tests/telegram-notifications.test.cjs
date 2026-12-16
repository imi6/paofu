const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { db, resetDatabase } = require('./mysql-fixture.cjs');
const {
  notificationsConfigured, notificationsEnabled, setNotifications,
  queueTelegramNotification: queue, flushTelegramNotifications: flush,
} = require('../lib/telegram-notifications.ts');
const { setBotLocale } = require('../lib/telegram-workbench.ts');

const env = {
  TELEGRAM_PUBLIC_URL: 'https://portal.example.org/', TELEGRAM_BOT_USERNAME: '@OfflineTestBot',
  TELEGRAM_WEBHOOK_SECRET: 'offline-secret-for-testing-only_'.repeat(2),
  TELEGRAM_NOTIFY_TOKEN: '123456789:OFFLINE_ONLY_0123456789_abcdefghijk',
  TELEGRAM_BOT_TOKEN: '987654321:CLI_ONLY_0123456789_abcdefghijk',
};
const ok = () => Response.json({ ok: true });
const member = 'private-member';
const chat = '4912345678901';

beforeEach(async t => {
  await resetDatabase();
  Object.assign(process.env, env);
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected global fetch'); });
  t.after(() => assert.equal(globalThis.fetch.mock.callCount(), 0));
});

async function fixture() {
  const insert = db.prepare('INSERT INTO members (id, name, telegram_id, last_active_at) VALUES (?, ?, ?, ?)');
  await insert.run(member, 'PrivateName', chat, new Date().toISOString());
  await setBotLocale(chat, 'zh-CN');
  return id => insert.run('other', 'OtherName', id, new Date().toISOString());
}

// Wait for actual HTTP entry rather than assuming the async claim has completed.
async function pendingDelivery(t, limit) {
  const started = Promise.withResolvers();
  const response = Promise.withResolvers();
  const send = t.mock.fn(() => {
    started.resolve(db.inTransaction);
    return response.promise;
  });
  const inFlight = flush(limit, send);
  assert.equal(await Promise.race([started.promise, inFlight]), false, 'HTTP must start outside the transaction');
  return { send, inFlight, done: response.resolve };
}

test('运行时独立配置；未启用或尚无会员时不产生通知或会员数据', async t => {
  const send = t.mock.fn(ok);
  const members = db.prepare('SELECT 1 FROM members LIMIT 1');
  const outbox = db.prepare('SELECT 1 FROM telegram_notification_outbox LIMIT 1');
  assert.equal(await members.get(), undefined);
  for (const [key, value] of [
    ['TELEGRAM_NOTIFY_TOKEN', ''], ['TELEGRAM_NOTIFY_TOKEN', `${env.TELEGRAM_NOTIFY_TOKEN}/bad`],
    ['TELEGRAM_WEBHOOK_SECRET', 'short'], ['TELEGRAM_BOT_USERNAME', 'bad!'],
    ['TELEGRAM_PUBLIC_URL', 'https://other.example.org/bad'], ['TELEGRAM_PUBLIC_URL', 'http://localhost'],
  ]) {
    process.env[key] = value;
    assert.equal(notificationsConfigured(), false);
    await queue(member, 'bill-paid', 'offline');
    await flush(1, send);
    process.env[key] = env[key];
  }
  assert.equal(await outbox.get(), undefined);
  assert.equal(notificationsConfigured(), true);
  await queue(member, 'bill-paid', 'offline');
  assert.equal(await notificationsEnabled(member), false);
  await flush(1, send);
  assert.equal(await members.get(), undefined);
  assert.equal(await outbox.get(), undefined);
  assert.equal(send.mock.callCount(), 0);
});

test('仅已绑定的本人主动订阅，默认关闭，群组、无绑定及换绑均不投递', async t => {
  const add = await fixture();
  const send = t.mock.fn(ok);
  await queue(member, 'bill-created', 'before');
  assert.equal(await notificationsEnabled(member), false);
  await db.exec(`INSERT INTO members (id, name, local_login, password_salt, password_hash, last_active_at)
    VALUES ('local', 'local', 'local', 'salt', 'hash', 'now')`);
  await add('-12345678');
  for (const id of ['local', 'other', 'unknown']) {
    await setNotifications(id, true);
    assert.equal(await notificationsEnabled(id), false);
    await queue(id, 'bill-created', 'private');
  }
  await setNotifications(member, true);
  assert.equal(await notificationsEnabled(member), true);
  await flush(10, send);
  await queue(member, 'opening-rejected', 'after');
  await db.prepare('UPDATE members SET telegram_id = ? WHERE id = ?').run('55544433', member);
  assert.equal(await notificationsEnabled(member), false);
  await flush(10, send);
  assert.equal(send.mock.callCount(), 0);
});

test('本地会员换绑后重新确认订阅，只向新私聊发送新事件', async t => {
  await db.exec(`INSERT INTO members (id, name, local_login, password_salt, password_hash, last_active_at)
    VALUES ('local', 'local', 'local', 'salt', 'hash', 'now')`);
  await db.prepare('INSERT INTO member_telegram_links (member_id, telegram_id) VALUES (?, ?)').run('local', chat);
  await setNotifications('local', true);
  assert.equal(await notificationsEnabled('local'), true);
  await queue('local', 'bill-paid', 'old');
  await db.prepare('UPDATE member_telegram_links SET telegram_id = ? WHERE member_id = ?').run('55667788', 'local');
  assert.equal(await notificationsEnabled('local'), false);
  await setNotifications('local', true);
  await queue('local', 'bill-paid', 'old');
  await queue('local', 'bill-created', 'new');
  const send = t.mock.fn(ok);
  await flush(10, send);
  assert.equal(send.mock.callCount(), 1);
  const body = JSON.parse(send.mock.calls[0].arguments[1].body);
  assert.equal(body.chat_id, 55667788);
  assert.match(body.text, /新账单/);
});

test('随业务回滚，按会员、状态和事件去重；只给本人发通用双语状态和本站按钮', async t => {
  const add = await fixture();
  await add('55667788');
  const send = t.mock.fn(ok);
  const event = 'private-bill-81234567-$123.45-private-address';
  await setNotifications(member, true);
  await setNotifications('other', true);
  await assert.rejects(db.transaction(async () => {
    await queue(member, 'bill-paid', 'rollback');
    await flush(1, send);
    throw new Error('rollback');
  }), /rollback/);
  assert.equal(send.mock.callCount(), 0);
  assert.equal(await db.prepare('SELECT 1 FROM telegram_notification_outbox LIMIT 1').get(), undefined);
  const kinds = ['opening-approved', 'opening-rejected', 'bill-created', 'bill-verified', 'bill-paid'];
  for (const kind of kinds) {
    await db.transaction(async () => {
      await queue(member, kind, event);
      await queue(member, kind, event);
    });
    await queue('other', kind, event);
  }
  await setNotifications(member, true);
  await setBotLocale(chat, 'en');
  await flush(2, send);
  assert.equal(send.mock.callCount(), 2);
  await flush(10, send);
  for (const kind of kinds) await queue(member, kind, event);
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

test('并发首次订阅、重复入队和多投递者竞争时，每个事件只发送一次', async t => {
  await fixture();
  await Promise.all([setNotifications(member, true), setNotifications(member, true)]);
  const kinds = ['bill-paid', 'opening-approved', 'bill-verified', 'bill-created'];
  await Promise.all(kinds.flatMap(kind => [queue(member, kind, 'A'), queue(member, kind, 'A')]));
  const send = t.mock.fn(ok);
  await Promise.all([flush(10, send), flush(10, send), flush(10, send)]);
  assert.equal(send.mock.callCount(), kinds.length);
  assert.equal(new Set(send.mock.calls.map(call => JSON.parse(call.arguments[1].body).text)).size, kinds.length);
  const receipts = await db.prepare('SELECT member_id, kind, due_at, attempts FROM telegram_notification_outbox').all();
  assert.equal(receipts.length, kinds.length);
  for (const row of receipts) assert.deepEqual(row, { member_id: null, kind: null, due_at: null, attempts: 1 });
});

test('同一事件仅一个并发投递者；发送中退订及重新订阅不会恢复旧任务', async t => {
  await fixture();
  await setNotifications(member, true);
  await queue(member, 'bill-paid', 'A');
  const { send, inFlight, done } = await pendingDelivery(t, 2);
  const second = t.mock.fn(ok);
  await queue(member, 'bill-paid', 'A');
  await flush(2, second);
  assert.equal(send.mock.callCount(), 1);
  assert.equal(second.mock.callCount(), 0);
  await queue(member, 'bill-paid', 'B');
  delete process.env.TELEGRAM_NOTIFY_TOKEN;
  await setNotifications(member, false);
  assert.equal(await notificationsEnabled(member), false);
  process.env.TELEGRAM_NOTIFY_TOKEN = env.TELEGRAM_NOTIFY_TOKEN;
  await setNotifications(member, true);
  done(Response.json({ ok: false }));
  await inFlight;
  await queue(member, 'bill-paid', 'A');
  await queue(member, 'bill-paid', 'B');
  t.mock.method(Date, 'now', () => 9_000_000_000_000);
  await flush(10, second);
  assert.equal(second.mock.callCount(), 0);
});

test('并发入队与退订在订阅行上串行化，退订完成后没有可投递任务', async () => {
  await fixture();
  await setNotifications(member, true);
  await Promise.all([queue(member, 'bill-created', 'A'), setNotifications(member, false), queue(member, 'bill-paid', 'B')]);
  assert.equal(await notificationsEnabled(member), false);
  assert.equal(await db.prepare('SELECT 1 FROM telegram_notification_outbox WHERE due_at IS NOT NULL LIMIT 1').get(), undefined);
});

test('失败退避、尊重 retry_after；配置恢复后继续，不输出或保存请求错误', async t => {
  await fixture();
  const logs = ['error', 'warn', 'log'].map(key => t.mock.method(console, key, () => {}));
  let time = Date.now();
  t.mock.method(Date, 'now', () => time);
  await setNotifications(member, true);
  await queue(member, 'bill-verified', 'private-event');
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
  const rows = JSON.stringify(await db.prepare('SELECT * FROM telegram_notification_outbox').all());
  assert.doesNotMatch(rows, /private-event|private-member|api\.telegram\.org|OFFLINE_ONLY|network/);
});

test('异常中断的租约超时恢复，旧投递者不能覆盖新结果；单次处理有上限', async t => {
  await fixture();
  let time = Date.now();
  t.mock.method(Date, 'now', () => time);
  const send = t.mock.fn(ok);
  await setNotifications(member, true);
  await queue(member, 'bill-created', 'abandoned');
  const { inFlight, done } = await pendingDelivery(t, 1);
  time += 60_001;
  await flush(1, send);
  done(Response.json({ ok: false }));
  await inFlight;
  time += 60_001;
  await flush(1, send);
  assert.equal(send.mock.callCount(), 1);
  for (let i = 0; i < 30; i++) await queue(member, 'bill-created', String(i));
  for (const limit of [0, -1, Infinity, NaN]) await flush(limit, send);
  assert.equal(send.mock.callCount(), 1);
  await flush(1000, send);
  assert.equal(send.mock.callCount(), 26);
  await flush(10, send);
  assert.equal(send.mock.callCount(), 31);
});

test('队首任务被另一事务锁住时跳过它，解锁后仍能领取', async t => {
  await fixture();
  await setNotifications(member, true);
  await queue(member, 'opening-approved', 'first');
  await queue(member, 'bill-created', 'second');
  const first = await db.prepare('SELECT event_key FROM telegram_notification_outbox ORDER BY seq LIMIT 1').get();
  const locked = Promise.withResolvers();
  const release = Promise.withResolvers();
  const holder = db.transaction(async () => {
    await db.prepare('SELECT 1 FROM telegram_notification_outbox WHERE event_key = ? FOR UPDATE').get(first.event_key);
    locked.resolve();
    await release.promise;
  });
  const send = t.mock.fn(ok);
  try {
    await Promise.race([locked.promise, holder]);
    await flush(1, send);
    assert.equal(send.mock.callCount(), 1);
    assert.match(JSON.parse(send.mock.calls[0].arguments[1].body).text, /新账单/);
  } finally {
    release.resolve();
    await holder;
  }
  await flush(1, send);
  assert.equal(send.mock.callCount(), 2);
  assert.match(JSON.parse(send.mock.calls[1].arguments[1].body).text, /申请/);
});

test('过期投递者迟到的成功响应不能取消新租约安排的重试', async t => {
  await fixture();
  let time = Date.now();
  t.mock.method(Date, 'now', () => time);
  await setNotifications(member, true);
  await queue(member, 'bill-created', 'late');
  const { inFlight, done } = await pendingDelivery(t, 1);
  const send = t.mock.fn(ok);
  send.mock.mockImplementationOnce(() => Response.json({ ok: false }));
  time += 60_001;
  await flush(1, send);
  done(ok());
  await inFlight;
  time += 59_999;
  await flush(1, send);
  assert.equal(send.mock.callCount(), 1);
  time++;
  await flush(1, send);
  assert.equal(send.mock.callCount(), 2);
});
