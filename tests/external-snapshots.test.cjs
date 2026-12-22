'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
require('./register.cjs');
const { db, resetDatabase } = require('./mysql-fixture.cjs');
const vault = require('../lib/field-vault.cjs');
const { checkSecurity } = require('../lib/security-startup.ts');
const { displaySummary } = require('../lib/external-summary.ts');
const { saveSnapshot, getSnapshots, clearSnapshots, saveBindingSnapshot, getBindingSnapshots } = require('../lib/external-snapshots.ts');

const hub = {
  provider: 'apihub', masked: 'ab***yz', totalUsd: '9007199254740993.1234',
  settledUsd: '9007199254741003.4321', unsettledUsd: '-10.3087',
  entryCount: 7654321, fetchedAt: '2026-05-01T12:00:00Z',
};
const key = { ...hub, provider: 'bykey', masked: 'cd***wx', entryCount: 2 };
const other = { ...hub, masked: 'ef***uv', entryCount: 3 };
const newer = { ...other, fetchedAt: '2026-05-01T12:00:00.001Z', totalUsd: '42.0000',
  settledUsd: '40.0000', unsettledUsd: '2.0000', entryCount: 4 };

const rows = member => db.prepare('SELECT * FROM member_query_snapshots WHERE member_id=?').all(member);
const context = row => JSON.stringify(['member-query', row.id, row.member_id, row.provider]);

async function expectSnapshots(member, ...expected) {
  const actual = await getSnapshots(member);
  assert.equal(actual.length, expected.length);
  for (const value of expected) {
    assert.deepEqual(actual.find(item => item.provider === value.provider), value);
  }
}

test.beforeEach(async () => {
  await resetDatabase();
  await checkSecurity();
  await db.exec(`INSERT INTO members (id,name,telegram_id,last_active_at) VALUES
    ('a','Fixture A','101',''), ('b','Fixture B','102','')`);
});

test('按会员和平台隔离；同一时刻不替换，迟到结果不能覆盖毫秒级更新', async () => {
  await expectSnapshots('a');
  await saveSnapshot('a', key);
  await saveSnapshot('a', hub);
  await saveSnapshot('b', other);
  await expectSnapshots('a', hub, key);
  await saveSnapshot('a', { ...other, fetchedAt: '2026-05-01T12:00:00.000Z' });
  await expectSnapshots('a', key, hub);
  await saveSnapshot('a', newer);
  await saveSnapshot('a', hub);
  await expectSnapshots('a', newer, key);
  await expectSnapshots('b', other);
  assert.equal((await rows('a')).length, 2);
});

test('并发首次写入均成功，最终只有最新一条；迁移禁止同会员同平台重复行', async () => {
  await Promise.all([saveSnapshot('a', newer), saveSnapshot('a', hub)]);
  await expectSnapshots('a', newer);
  const stored = await rows('a');
  assert.equal(stored.length, 1);
  await assert.rejects(db.prepare(`INSERT INTO member_query_snapshots
    (id,member_id,provider,snapshot_box,fetched_at) VALUES ('duplicate','a','apihub',?,?)`)
    .run(stored[0].snapshot_box, hub.fetchedAt), { code: 'ER_DUP_ENTRY' });
});

test('只加密展示字段，原始账号和额外字段不进入快照', async () => {
  const raw = { ...hub, username: 'abSyntheticAccountyz', token: 'synthetic-token-only' };
  const shown = displaySummary('apihub', raw);
  assert.deepEqual(shown, hub);
  await saveSnapshot('a', { ...shown, username: raw.username, token: raw.token });
  await expectSnapshots('a', hub);
  const [row] = await rows('a');
  const { snapshot_box: box, id, ...metadata } = row;
  assert.match(id, /^[0-9a-f-]{36}$/i);
  assert.ok(Buffer.isBuffer(box));
  assert.equal(vault.envelopeKeyId(box), vault.activeKeyId());
  for (const value of [raw.username, raw.token, hub.masked, hub.totalUsd, hub.settledUsd,
    hub.unsettledUsd, String(hub.entryCount)]) {
    assert.equal(box.includes(value), false);
    assert.equal(JSON.stringify(metadata).includes(value), false);
  }
  const plaintext = vault.open(box, context(row));
  try { assert.deepEqual(JSON.parse(plaintext.toString('utf8')), hub); }
  finally { plaintext.fill(0); }
});

test('非法摘要和不存在的会员不能写入或破坏已有结果', async () => {
  await saveSnapshot('a', hub);
  for (const invalid of [{ masked: 'unmasked' }, { totalUsd: 0 }, { entryCount: -1 },
    { provider: 'unknown' }, { fetchedAt: '2026-02-30T12:00:00Z' }]) {
    await assert.rejects(saveSnapshot('a', { ...newer, ...invalid }), TypeError);
  }
  await assert.rejects(saveSnapshot('missing', hub));
  await expectSnapshots('a', hub);
  await expectSnapshots('missing');
});

test('密文损坏、跨会员或平台移植、无效金额或时间不匹配均拒读，不补零或覆盖', async () => {
  await saveSnapshot('a', hub);
  await saveSnapshot('a', key);
  await saveSnapshot('b', other);
  const stored = await rows('a');
  const target = stored.find(row => row.provider === 'apihub');
  const sibling = stored.find(row => row.provider === 'bykey');
  const [foreign] = await rows('b');
  const damaged = Buffer.from(target.snapshot_box);
  damaged[damaged.length - 1] ^= 1;
  const invalid = vault.seal(JSON.stringify({ ...hub, totalUsd: 'invalid' }), context(target));
  const replace = db.prepare('UPDATE member_query_snapshots SET snapshot_box=?, fetched_at=? WHERE id=?');
  for (const [box, time = hub.fetchedAt] of [[damaged], [foreign.snapshot_box], [sibling.snapshot_box],
    [invalid], [target.snapshot_box, '2026-04-30T12:00:00Z']]) {
    await replace.run(box, time, target.id);
    await assert.rejects(getSnapshots('a'));
    await assert.rejects(saveSnapshot('a', newer));
    await expectSnapshots('b', other);
    await replace.run(target.snapshot_box, hub.fetchedAt, target.id);
    await expectSnapshots('a', hub, key);
  }
});

test('仅修改所属会员也不能读出原会员摘要', async () => {
  await saveSnapshot('a', hub);
  await db.exec("UPDATE member_query_snapshots SET member_id='b' WHERE member_id='a'");
  await expectSnapshots('a');
  await assert.rejects(getSnapshots('b'));
});

test('清理可重复且限当前会员；删除会员由外键级联清除所有平台', async () => {
  await saveSnapshot('a', hub);
  await saveSnapshot('a', key);
  await saveSnapshot('b', other);
  await clearSnapshots('a');
  await clearSnapshots('a');
  await expectSnapshots('a');
  assert.deepEqual(await rows('a'), []);
  await expectSnapshots('b', other);
  await saveSnapshot('a', newer);
  await saveSnapshot('a', key);
  await db.exec("DELETE FROM members WHERE id='a'");
  assert.deepEqual(await rows('a'), []);
  await expectSnapshots('b', other);
});

test('绑定摘要按绑定隔离加密，拒绝非 APIHub、错绑或迟到结果，清理同时移除', async () => {
  const binding = (id, memberId, stationId) => ({
    id, memberId, stationId, stationName: '号台', accountHash: id.padEnd(64, '0').slice(0, 64),
    accountBox: Buffer.from('synthetic'), status: 'approved', createdAt: '2026-05-01T00:00:00.000Z',
    reviewedAt: '2026-05-01T00:00:00.000Z',
  });
  for (const row of [binding('b-a', 'a', 'desk-a'), binding('b-a2', 'a', 'desk-a2'), binding('b-b', 'b', 'desk-b')]) {
    await db.prepare(`INSERT INTO station_bindings
      (id, member_id, station_id, station_name, account_hash, account_box, status, created_at, reviewed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(row.id, row.memberId, row.stationId, row.stationName,
      row.accountHash, row.accountBox, row.status, row.createdAt, row.reviewedAt);
  }
  await saveBindingSnapshot('b-a', 'a', 'desk-a', hub);
  await saveBindingSnapshot('b-a2', 'a', 'desk-a2', other);
  assert.deepEqual((await getBindingSnapshots('a')).map(item => [item.bindingId, item.stationId, item.summary]),
    [['b-a', 'desk-a', hub], ['b-a2', 'desk-a2', other]]);
  assert.deepEqual(await getBindingSnapshots('b'), []);
  await assert.rejects(saveBindingSnapshot('b-a', 'a', 'desk-a', { ...hub, provider: 'bykey' }), TypeError);
  await assert.rejects(saveBindingSnapshot('b-a', 'b', 'desk-a', hub));
  await assert.rejects(saveBindingSnapshot('b-a', 'a', 'desk-a2', hub));
  await saveBindingSnapshot('b-a', 'a', 'desk-a', newer);
  await saveBindingSnapshot('b-a', 'a', 'desk-a', hub);
  assert.deepEqual((await getBindingSnapshots('a'))[0].summary, newer);

  const [stored] = await db.prepare('SELECT * FROM station_binding_snapshots WHERE binding_id=?').all('b-a');
  assert.ok(Buffer.isBuffer(stored.snapshot_box));
  for (const value of [hub.masked, hub.totalUsd, newer.totalUsd, 'synthetic', 'desk-a']) {
    assert.equal(stored.snapshot_box.includes(value), false);
  }
  await saveBindingSnapshot('b-b', 'b', 'desk-b', hub);
  await clearSnapshots('a');
  assert.deepEqual(await getBindingSnapshots('a'), []);
  assert.deepEqual((await getBindingSnapshots('b')).map(item => item.bindingId), ['b-b']);
  await db.exec("DELETE FROM members WHERE id='b'");
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM station_binding_snapshots WHERE member_id=?').get('b')).n, 0);
});

