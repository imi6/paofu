const test = require('node:test');
const assert = require('node:assert/strict');
const { db, resetDatabase } = require('./mysql-fixture.cjs');
const { fingerprint } = require('../lib/field-vault.cjs');
const { securityEvent, getSecurityEvents } = require('../lib/security-events.ts');

test.beforeEach(() => resetDatabase());

const storedEvents = () => db.prepare('SELECT * FROM security_events ORDER BY id').all();

test('only known event codes, audit fingerprints and timestamps are stored', async () => {
  const subject = 'member-private-id';
  const codes = [
    'admin.ok', 'admin.reject', 'admin.locked', 'admin.logout', 'cf.reject',
    'member.ok', 'member.reject', 'member.logout', 'mfa.enabled', 'mfa.disabled',
    'mfa.recovery', 'mfa.reject', 'mfa.ok', 'member.export', 'admin.export',
  ];
  for (const event of codes) await securityEvent(event, subject);
  await securityEvent('cf.reject');
  for (const event of ['constructor', 'admin.ok\nmessage', 'ADMIN.OK', 'arbitrary text', ['member.ok']]) {
    await securityEvent(event, subject);
  }
  await securityEvent('member.ok', { message: 'not an identity' });
  const rows = await storedEvents();
  assert.deepEqual(rows.map(row => row.event_type), [...codes, 'cf.reject']);
  assert.deepEqual(Object.keys(rows[0]).sort(), ['created_at', 'event_type', 'id', 'subject_hash']);
  const hash = fingerprint('audit', subject);
  assert.ok(rows.slice(0, -1).every(row => row.subject_hash === hash));
  assert.equal(rows.at(-1).subject_hash, null);
  assert.equal(JSON.stringify(rows).includes(subject), false);
  const { recent } = await getSecurityEvents();
  assert.equal(recent[0].subject, null);
  assert.equal(recent[1].subject, hash.slice(0, 12));
  assert.equal(JSON.stringify(recent).includes(hash), false);
});

test('expiry, bounded newest-first results and 24-hour totals are independent', async t => {
  const day = 86_400_000;
  const now = Date.now();
  t.mock.method(Date, 'now', () => now);
  await db.prepare(`INSERT INTO security_events (event_type, created_at)
    VALUES ('member.ok', ?), ('admin.ok', ?)`).run(now - 31 * day, now - 2 * day);
  const initial = await getSecurityEvents();
  assert.deepEqual(initial.recent.map(row => row.event), ['admin.ok']);
  assert.deepEqual(initial.counts, []);
  const batch = Array(101).fill("('mfa.reject', ?)").join(',');
  await db.prepare(`INSERT INTO security_events (event_type, created_at) VALUES ${batch}`).run(...Array(101).fill(now));
  await securityEvent('mfa.ok');
  const { recent, counts } = await getSecurityEvents();
  assert.equal(recent.length, 100);
  assert.equal(recent[0].event, 'mfa.ok');
  assert.deepEqual(counts.map(row => [row.event, row.count]), [['mfa.reject', 101], ['mfa.ok', 1]]);
  const rows = await storedEvents();
  assert.equal(rows.length, 103);
  assert.equal(rows[0].event_type, 'admin.ok');
});

test('failed audit writes resolve without logging or propagating errors', async t => {
  const logs = ['error', 'warn', 'log'].map(key => t.mock.method(console, key, () => {}));
  const failure = t.mock.method(db, 'prepare', () => ({ run: async () => { throw new Error('unavailable'); } }));
  await assert.doesNotReject(securityEvent('member.ok', 'member-private-id'));
  assert.equal(failure.mock.callCount(), 1);
  assert.ok(logs.every(log => log.mock.callCount() === 0));
});

test('only successful CSV responses record the authenticated actor, never filters', async t => {
  const { GET: downloadMembers } = require('../app/admin/members/export/route.ts');
  const { GET: downloadBills } = require('../app/bills/export/route.ts');
  let signedIn = false;
  t.mock.method(require('../lib/auth.ts'), 'hasAdminSession', async () => signedIn);
  t.mock.method(require('../lib/members.ts'), 'currentMember', async () => signedIn ? { id: 'signed-in-id' } : null);
  const members = () => downloadMembers(new Request('https://example.test/manage/members/export?q=private-filter'));
  const bills = () => downloadBills(new Request('https://example.test/bills/export?memberId=other&station=private-filter'));
  assert.equal((await members()).status, 401);
  assert.equal((await bills()).status, 401);
  signedIn = true;
  assert.equal((await bills()).status, 403);
  const profile = t.mock.method(require('../lib/settlement-profile.ts'), 'getSettlementProfile', async () => ({ bscAddress: '0x' + '12'.repeat(20), tronAddress: '' }));
  assert.equal((await bills()).status, 403);
  profile.mock.mockImplementation(async () => ({ binanceUid: '12345678', binanceUsername: 'fixture-user', bscAddress: '', tronAddress: '' }));
  const statement = t.mock.method(require('../app/bills/statement.ts'), 'getStatement', async () => { throw new Error(); });
  assert.equal((await bills()).status, 503);
  assert.deepEqual(await storedEvents(), []);
  statement.mock.mockImplementation(async () => ({ bills: [] }));
  t.mock.method(require('../app/admin/members/member-list.ts'), 'memberList', async () => ({ rows: [] }));
  assert.equal((await members()).status, 200);
  assert.equal((await bills()).status, 200);
  assert.deepEqual((await storedEvents()).map(row => [row.event_type, row.subject_hash]), [
    ['admin.export', fingerprint('audit', 'admin')],
    ['member.export', fingerprint('audit', 'signed-in-id')],
  ]);
});
