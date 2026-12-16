const { test } = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('./mysql-fixture.cjs');
const {
  getBotLocale, setBotLocale, workbench, quickKeyboard, quickAction, tutorial,
} = require('../lib/telegram-workbench.ts');

const chat = 123456789;
const origin = 'https://portal.example:8080';
const inline = reply => reply.reply_markup.inline_keyboard;

test('仅保存明确选择的语言，按 Telegram ID 隔离，允许切回中文', async () => {
  assert.equal(await getBotLocale('42', 'en'), 'en');
  assert.equal(await getBotLocale('42', 'zh-CN'), 'zh-CN');
  const rows = db.prepare('SELECT telegram_id, locale FROM telegram_bot_locales');
  assert.deepEqual(await rows.all(), []);
  await setBotLocale('42', 'en');
  assert.equal(await getBotLocale('42', 'zh-CN'), 'en');
  assert.equal(await getBotLocale('43', 'zh-CN'), 'zh-CN');
  await setBotLocale('42', 'zh-CN');
  assert.equal(await getBotLocale('42', 'en'), 'zh-CN');
  assert.deepEqual(await rows.all(), [{ telegram_id: '42', locale: 'zh-CN' }]);
});

test('未绑定工作台为两行两列；绑定后增加申请进度和通知管理', () => {
  const home = workbench(chat, origin, 'zh-CN', false);
  assert.match(home.text, /欢迎.*已识别.*未绑定[\s\S]*工作台/);
  assert.deepEqual(inline(home), [
    [{ text: '🔗 已有账号·绑定 TG', url: origin + '/me?bind=1#telegram' },
      { text: '🚀 选线路一键开户', callback_data: 'desk:open' }],
    [{ text: '📖 上号教程', callback_data: 'desk:guide' },
      { text: '🌐 English', callback_data: 'desk:en' }],
  ]);
  const bound = inline(workbench(chat, origin, 'zh-CN', true));
  assert.match(bound[0][0].text, /已绑定/);
  assert.equal(bound[0][0].url, origin + '/me');
  assert.equal(bound[2][0].callback_data, 'desk:status');
  assert.equal(bound[2][1].url, origin + '/me#telegram');
  const en = workbench(chat, null, 'en', false);
  assert.match(en.text, /Welcome[\s\S]*Workbench/);
  assert.deepEqual(inline(en).flat().map(b => b.callback_data), ['desk:bind', 'desk:open', 'desk:guide', 'desk:zh']);
});

test('持久快捷键与工作台的长短标签都可识别，有无表情均可，但不匹配普通聊天', () => {
  for (const locale of ['zh-CN', 'en']) {
    const markup = quickKeyboard(chat, locale).reply_markup;
    assert.equal(markup.is_persistent, true);
    assert.equal(markup.resize_keyboard, true);
    assert.deepEqual(markup.keyboard.map(row => row.length), [2, 2]);
    if (locale === 'zh-CN') {
      assert.deepEqual(markup.keyboard.flat().map(b => b.text), ['🔗 绑定已有账号', '🚀 一键开户', '📖 上号教程', '🌐 English']);
    }
    const actions = ['bind', 'open', 'guide', locale === 'en' ? 'zh' : 'en'];
    for (const rows of [markup.keyboard, inline(workbench(chat, origin, locale, false))]) {
      assert.deepEqual(rows.flat().map(b => quickAction(b.text)), actions);
      assert.deepEqual(rows.flat().map(b => quickAction(b.text.replace(/^\S+ /, ''))), actions);
    }
  }
  assert.equal(quickAction(' 🔗已有账号·绑定TG '), 'bind');
  assert.equal(quickAction('ENGLISH'), 'en');
  for (const text of ['', '/help', '如何一键开户？', 'English please', 'desk:open']) assert.equal(quickAction(text), null);
});

test('中英文教程包含本站流程和返回入口，所有消息均为受保护纯文本，链接限定本站', () => {
  for (const locale of ['zh-CN', 'en']) {
    for (const base of [origin, null]) {
      const guide = tutorial(chat, base, locale);
      assert.match(guide.text, locale === 'en'
        ? /link.*route.*status.*seat.*bills.*help/is
        : /绑定.*线路.*进度.*席位.*账单.*帮助/s);
      assert.ok(inline(guide).flat().some(b => b.callback_data === 'desk:home'));
      assert.deepEqual(inline(guide).flat().filter(b => b.url).map(b => b.url), base ? [base + '/me', base + '/bills'] : []);
      for (const reply of [guide, quickKeyboard(chat, locale), workbench(chat, base, locale, true), workbench(chat, base, locale, false)]) {
        assert.equal(reply.method, 'sendMessage');
        assert.equal(reply.chat_id, chat);
        assert.equal(reply.protect_content, true);
        assert.ok(!('parse_mode' in reply));
        assert.doesNotMatch(reply.text, /密码|验证码|password|credentials|https?:\/\//i);
        for (const button of (inline(reply) ?? []).flat()) {
          if ('url' in button) assert.equal(new URL(button.url).origin, base);
          else assert.match(button.callback_data, /^desk:/);
        }
      }
    }
  }
});
