const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { getDatabase } = require('../lib/db.ts');
const { getAssignments, getStocks, saveInventory } = require('../lib/inventory.ts');
const { memberByTelegram, startMemberLink, finishMemberLink, listMembers } = require('../lib/members.ts');
const { getOpenings, reviewOpening } = require('../lib/opening.ts');
const { notificationsEnabled, setNotifications, flushTelegramNotifications } = require('../lib/telegram-notifications.ts');
const { POST } = require('../app/api/telegram/webhook/route.ts');

const db = getDatabase();
assert.ok(db.memory);
const origin = 'https://portal.example.com';
const secret = randomBytes(32).toString('base64url');
const chatId = 870001;
let serial = 0;
let sent;
const enableSender = () => { process.env.TELEGRAM_NOTIFY_TOKEN = `123:${randomBytes(32).toString('base64url')}`; };

listMembers();
getOpenings('existing');
db.exec(`INSERT INTO members (id, name, local_login, password_salt, password_hash, last_active_at)
  VALUES ('existing', 'Existing', 'existing', 'fixture', 'fixture', 'now');
  INSERT INTO stations (id, name, publication_status, created_at, updated_at)
  VALUES ('desk', '测试线路', 'published', 'now', 'now')`);
saveInventory({ stationId: 'desk', codes: 'SEAT-ONE\nSEAT-TWO', mode: 'open', message: '', revision: 0 });

test.beforeEach(t => {
  process.env.TELEGRAM_BOT_USERNAME = 'OfflinePortalBot';
  process.env.TELEGRAM_PUBLIC_URL = origin;
  process.env.TELEGRAM_WEBHOOK_SECRET = secret;
  delete process.env.TELEGRAM_NOTIFY_TOKEN;
  sent = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    sent.push({ method: new URL(url).pathname.split('/').pop(), body: JSON.parse(init.body) });
    return Response.json({ ok: true });
  });
});
test.after(() => db.close());

async function post(update) {
  const response = await POST(new Request(origin + '/api/telegram/webhook', {
    method: 'POST', body: JSON.stringify(update),
    headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': secret },
  }));
  assert.equal(response.status, 200);
  return response.json();
}
function update(value, id = chatId) {
  const from = { id, is_bot: false, language_code: 'zh-CN' };
  const chat = { type: 'private', id };
  const update_id = ++serial;
  return typeof value === 'string' ? { update_id, message: { chat, from, text: value } }
    : { update_id, callback_query: { id: `query-${serial}`, from, message: { chat }, data: value.callback_data } };
}
const send = (value, id) => post(update(value, id));
const inline = message => message.reply_markup.inline_keyboard;
const button = (message, prefix) => {
  const result = inline(message).flat().find(b => b.callback_data?.startsWith(prefix));
  assert.ok(result, `missing button ${prefix}`);
  assert.ok(Buffer.byteLength(result.callback_data) <= 64);
  return result;
};
async function choose(id) {
  const routes = await send('/open', id);
  const confirmation = await send(button(routes, 'desk:route:desk'), id);
  assert.match(confirmation.text, /测试线路.*套餐要求.*5 分钟/s);
  assert.ok(inline(confirmation).flat().some(b => b.url === origin + '/stations/desk'));
  return button(confirmation, 'desk:apply:');
}

// Keep every case independent. The outbox deliberately refuses to send in a transaction,
// so the delivery case below uses its own chat and releases its own fixtures after testing.
function isolated(t) {
  db.exec('SAVEPOINT desk_fixture');
  t.after(() => db.exec('ROLLBACK TO desk_fixture; RELEASE desk_fixture'));
}

test('没有发送令牌时，两组 2×2 菜单、四个快捷键和语言偏好都通过 Webhook 工作', async t => {
  isolated(t);
  const start = await send('/start');
  assert.deepEqual(inline(start).map(row => row.length), [2, 2]);
  assert.equal(inline(start)[0][0].url, origin + '/me?bind=1#telegram');
  const keyboard = (await send('/keyboard')).reply_markup;
  assert.equal(keyboard.is_persistent, true);
  assert.deepEqual(keyboard.keyboard.map(row => row.length), [2, 2]);
  const [bind, open, guide, english] = keyboard.keyboard.flat().map(k => k.text);
  assert.equal(inline(await send(bind))[0][0].url, inline(start)[0][0].url);
  assert.match((await send(open)).text, /开户线路/);
  assert.match((await send(guide)).text, /上号教程/);
  assert.match((await send(english)).text, /Workbench/);
  assert.match((await send('/guide')).text, /Getting started/);
  assert.match((await send('/guide', chatId + 1)).text, /上号教程/);
  assert.match((await send('/language')).text, /工作台/);
  assert.deepEqual(sent, []);
  assert.equal(memberByTelegram(String(chatId)), null);
});

test('启用发送令牌后自动补发键盘、应答按钮并刷新语言；重复更新和辅助发送失败不影响主回复', async t => {
  isolated(t);
  enableSender();
  const first = update('/start@OfflinePortalBot');
  const menu = await post(first);
  assert.deepEqual(await post(first), { ok: true });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].body.chat_id, chatId);
  assert.equal(sent[0].body.reply_markup.is_persistent, true);
  const change = update(button(menu, 'desk:en'));
  assert.match((await post(change)).text, /Workbench/);
  assert.deepEqual(await post(change), { ok: true });
  assert.deepEqual(sent.map(s => s.method), ['sendMessage', 'answerCallbackQuery', 'sendMessage']);
  assert.equal(sent[1].body.callback_query_id, change.callback_query.id);
  assert.match(sent[2].body.reply_markup.keyboard[0][1].text, /Open account/);
  globalThis.fetch.mock.mockImplementation(async () => { throw new Error('offline'); });
  assert.match((await send(button(menu, 'desk:guide'))).text, /Getting started/);
  assert.match((await send('/language')).text, /工作台/);
});

test('选线确认仅本人可用，重新选择、返回工作台、过期后旧按钮失效，均不创建会员', async t => {
  isolated(t);
  const old = await choose(chatId);
  const current = await choose(chatId);
  assert.match((await send(old)).text, /失效/);
  assert.match((await send(current, chatId + 1)).text, /失效/);
  assert.equal(db.prepare('SELECT count(*) AS n FROM telegram_opening_choices').get().n, 1);
  await send('/start');
  assert.match((await send(current)).text, /失效/);
  const expired = await choose(chatId);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 300_001);
  assert.match((await send(expired)).text, /失效/);
  for (const id of [chatId, chatId + 1]) assert.equal(memberByTelegram(String(id)), null);
  assert.equal(getStocks().desk.available, 2);
});

test('新会员明确确认后才建单，拒绝可重申，已处理按钮及不同用户的进度互不干扰', async t => {
  isolated(t);
  const confirm = await choose(chatId);
  assert.equal(memberByTelegram(String(chatId)), null);
  const request = update(confirm);
  assert.match((await post(request)).text, /申请已提交/);
  assert.deepEqual(await post(request), { ok: true });
  assert.match((await send(confirm)).text, /失效/);
  const member = memberByTelegram(String(chatId));
  const [first] = getOpenings(member.id);
  assert.match((await send('/open')).text, /暂无可申请/);
  assert.match((await send('/progress', chatId + 1)).text, /暂无申请/);
  reviewOpening(first.id, false);
  assert.match((await send('/progress')).text, /已拒绝/);
  assert.match((await send(await choose(chatId))).text, /申请已提交/);
  assert.deepEqual(getOpenings(member.id).map(o => o.status), ['pending', 'rejected']);
  assert.equal(getStocks().desk.available, 2);
  assert.deepEqual(sent, []);
});

test('原网页会员双端确认后提交，审核前不占座，批准后原会员获得席位且订阅通知只发送一次', async () => {
  const id = chatId + 2;
  const { url, ref } = startMemberLink('existing');
  const pair = await send('/start ' + new URL(url).searchParams.get('start'), id);
  assert.ok(pair.text.includes(ref));
  const link = button(pair, 'link:');
  assert.match((await send(link, chatId)).text, /失效/);
  assert.match((await send(link, id)).text, /回到原网页/);
  assert.equal(memberByTelegram(String(id)), null);
  finishMemberLink('existing', ref);
  assert.equal(memberByTelegram(String(id)).id, 'existing');
  const choice = await choose(id);
  assert.deepEqual(getOpenings('existing'), []);
  assert.match((await send(choice, id)).text, /申请已提交/);
  const [app] = getOpenings('existing');
  assert.equal(app.status, 'pending');
  assert.deepEqual(getAssignments('existing'), []);
  assert.equal(getStocks().desk.available, 2);
  await send('English', id);
  enableSender();
  assert.equal(notificationsEnabled('existing'), false);
  setNotifications('existing', true);
  reviewOpening(app.id, true);
  assert.equal(getAssignments('existing')[0].code, 'SEAT-ONE');
  assert.equal(getStocks().desk.available, 1);
  assert.match((await send('/progress', id)).text, /Approved/);
  await flushTelegramNotifications();
  await flushTelegramNotifications();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].body.chat_id, id);
  assert.match(sent[0].body.text, /approved/);
  assert.equal(inline(sent[0].body)[0][0].url, origin + '/me');
  assert.doesNotMatch(JSON.stringify(sent), /SEAT-ONE|existing|测试线路/);
});
