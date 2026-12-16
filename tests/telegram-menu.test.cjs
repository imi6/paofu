const { test } = require('node:test');
const assert = require('node:assert/strict');
process.env.DATABASE_PATH = ':memory:';
const { getStation, getSiteSettings, saveStation, updatePublicationStatus } = require('../lib/db.ts');
const { saveInventory } = require('../lib/inventory.ts');
const { publishNotice } = require('../lib/market-admin.ts');
const market = require('../lib/market.ts');
const { telegramMenu } = require('../lib/telegram-menu.ts');

const origin = 'https://portal.example';
const chat = 123456789;
const commands = ['start', 'help', 'login', 'market', 'stock', 'updates', 'me', 'claim', 'bills', 'unknown'];
const buttons = reply => reply.reply_markup.inline_keyboard.flat();

test('私聊回复使用本站中文 URL 按钮、受保护的纯文本，无 origin 时不发链接', () => {
  const paths = ['/me', '/platforms', '/claim', '/bills', '/updates'];
  for (const command of commands) {
    const reply = telegramMenu(command, chat, origin);
    assert.equal(reply.method, 'sendMessage');
    assert.equal(reply.chat_id, chat);
    assert.equal(reply.protect_content, true);
    assert.equal(reply.link_preview_options.is_disabled, true);
    assert.ok(!('parse_mode' in reply));
    assert.ok(reply.text.includes(getSiteSettings().siteName));
    for (const button of buttons(reply)) {
      assert.deepEqual(Object.keys(button).sort(), ['text', 'url']);
      assert.match(button.text, /[\u4e00-\u9fff]/);
      assert.ok(paths.some(path => button.url === origin + path));
    }
    const offline = telegramMenu(command, chat, null);
    assert.ok(!('reply_markup' in offline));
    assert.doesNotMatch(offline.text, /https?:\/\//i);
  }
  for (const command of ['start', 'help']) {
    const reply = telegramMenu(command, chat, origin);
    assert.deepEqual(buttons(reply).map(b => b.url).sort(), paths.map(p => origin + p).sort());
    for (const name of commands.slice(2, -1)) assert.ok(reply.text.includes('/' + name));
  }
  const unknown = telegramMenu('do_not_echo', chat, null).text;
  assert.match(unknown, /\/help/);
  assert.doesNotMatch(unknown, /do_not_echo/);
});

test('报价、库存和最近动态只来自已发布数据，个人命令仅引导网页登录', () => {
  const first = saveStation({ ...getStation('seed-1'), name: '测试号台', internalNote: 'private-note',
    publicationStatus: 'published', collectionStatus: 'collecting',
    quotes: [{ label: 'Pro', amount: '2.25', unitText: '积分' }] }, 'test');
  saveInventory({ stationId: first.id, revision: 0, mode: 'open', message: '', codes: 'TEST-101\nTEST-102' });
  const changed = saveStation({ ...first, quotes: [{ label: 'Pro', amount: '2.45', unitText: '积分' }] }, 'test');
  publishNotice(first.id, '维护公告', '周末检修 https://external.example/info');
  const text = command => telegramMenu(command, chat, null).text;
  assert.match(text('market'), /测试号台.*Pro.*2\.45 元\/积分/);
  assert.match(text('stock'), /测试号台.*可领 2 个/);
  assert.match(text('updates'), /2\.25 元\/积分.*2\.45 元\/积分/);
  assert.match(text('updates'), /维护公告\n周末检修/);
  for (const command of commands) {
    assert.doesNotMatch(text(command), /private-note|TEST-10|external\.example/);
  }
  for (const [command, path] of Object.entries({ login: '/me', me: '/me', claim: '/claim', bills: '/bills' })) {
    const reply = telegramMenu(command, chat, origin);
    assert.match(reply.text, /登录/);
    assert.equal(buttons(reply)[0].url, origin + path);
    assert.deepEqual(telegramMenu(command, 42, origin), { ...reply, chat_id: 42 });
  }
  assert.match(text('stock'), /可领 2 个/);
  updatePublicationStatus([changed.id], 'draft', 'test', { [changed.id]: changed.version });
  for (const command of ['market', 'stock', 'updates']) {
    assert.match(text(command), /暂无/);
    assert.doesNotMatch(text(command), /测试号台|维护公告|2\.45/);
  }
});

test('超长列表保留整行和单位，库存区分暂停、沿用旧号和已领完，动态只取最近五条', t => {
  const settings = getSiteSettings();
  const stations = ['paused', 'legacy', 'open'].map(mode => ({
    name: mode, stock: { mode, available: 0 },
    quotes: Array.from({ length: 200 }, () => ({ label: '🌟标准', amount: '1.23', unitText: '刀' })),
  }));
  const events = Array.from({ length: 7 }, (_, i) => ({
    kind: 'notice', title: `公告${i}`, stationName: '测试', body: '内容', publishedAt: new Date().toISOString(),
  }));
  t.mock.method(market, 'getMarket', () => ({ settings, stations, events }));
  const text = command => telegramMenu(command, chat, origin).text;
  const quotes = text('market');
  assert.ok(quotes.length <= 4096);
  assert.match(quotes, /元\/刀\n…/);
  assert.match(text('stock'), /暂停领号[\s\S]*沿用旧号[\s\S]*已领完/);
  assert.match(text('updates'), /公告0[\s\S]*公告4/);
  assert.doesNotMatch(text('updates'), /公告5|公告6/);
});
