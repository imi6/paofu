'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { encapsulate, generateKeyPairSync, randomBytes } = require('node:crypto');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { db, resetDatabase } = require('./mysql-fixture.cjs');
const { seal, open } = require('../lib/field-vault.cjs');
const { checkSecurity } = require('../lib/security-startup.ts');
const { rekey } = require('../scripts/rekey.cjs');

const details = Buffer.from(JSON.stringify({ binanceUid: '1234', bscAddress: '', tronAddress: '' }));
const alipay = Buffer.from('00ff80ab00', 'hex');
const secret = Buffer.from('GEZDGNBVGY3TQOJQ');
const detailsContext = JSON.stringify(['settlement', 'm', 'details']);
const alipayContext = JSON.stringify(['settlement', 'm', 'alipay']);
const mfaContext = JSON.stringify(['member-mfa', 'm']);

function enablePQ(t) {
  const dir = mkdtempSync(join(process.env.PI_SCRATCH_DIR || tmpdir(), 'rekey-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { privateKey, publicKey } = generateKeyPairSync('ml-kem-1024');
  const { ciphertext, sharedKey } = encapsulate(publicKey);
  sharedKey.fill(0);
  const keyFile = join(dir, 'private.pem');
  const capsuleFile = join(dir, 'capsule.bin');
  writeFileSync(keyFile, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 });
  writeFileSync(capsuleFile, ciphertext, { mode: 0o600 });
  process.env.FIELD_PQ_KEY_FILE = keyFile;
  process.env.FIELD_PQ_CAPSULE_FILE = capsuleFile;
}

async function snapshot() {
  return {
    binding: await db.prepare('SELECT probe FROM field_vault_binding WHERE id=1').get(),
    settlement: await db.prepare("SELECT * FROM settlement_vault WHERE member_id='m'").get(),
    mfa: await db.prepare("SELECT * FROM member_mfa WHERE member_id='m'").get(),
  };
}

function assertVersion({ binding, settlement, mfa }, version) {
  for (const box of [binding.probe, settlement.details_box, settlement.alipay_box, mfa.secret_box]) {
    assert.equal(box.toString('latin1', 0, 4), version);
  }
  assert.equal(settlement.wechat_box, null);
  assert.equal(settlement.revision, 'rev-1');
}

test.beforeEach(async t => {
  await resetDatabase();
  const names = ['NODE_ENV', 'FIELD_ENCRYPTION_KEY', 'FIELD_ENCRYPTION_KEY_FILE', 'FIELD_PQ_KEY_FILE', 'FIELD_PQ_CAPSULE_FILE'];
  const saved = names.map(name => [name, process.env[name]]);
  t.after(() => {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  });
  for (const name of names) delete process.env[name];
  process.env.NODE_ENV = 'test';
  process.env.FIELD_ENCRYPTION_KEY = randomBytes(16).toString('hex');
  await checkSecurity();
  await db.exec("INSERT INTO members (id,name,telegram_id,last_active_at) VALUES ('m','Demo','123','now')");
  await db.prepare(`INSERT INTO settlement_vault (member_id,revision,details_box,alipay_box,wechat_box)
    VALUES ('m','rev-1',?,?,NULL)`).run(seal(details, detailsContext), seal(alipay, alipayContext));
  await db.prepare("INSERT INTO member_mfa (member_id,secret_box,enabled_at,last_step) VALUES ('m',?,1000,1)")
    .run(seal(secret, mfaContext));
  assertVersion(await snapshot(), 'PFV2');
  enablePQ(t);
});

async function assertMigrated() {
  const state = await snapshot();
  assertVersion(state, 'PFV3');
  await checkSecurity();
  assert.deepEqual(open(state.settlement.details_box, detailsContext), details);
  assert.deepEqual(open(state.settlement.alipay_box, alipayContext), alipay);
  assert.deepEqual(open(state.mfa.secret_box, mfaContext), secret);
  return state;
}

test('rekey 默认仅预检；两行共三个非空字段，不计 probe；再次提交不重写任何密文', async () => {
  const before = await snapshot();
  const preview = await rekey();
  assert.equal(preview.applied, false);
  assert.ok(Number.isSafeInteger(preview.scanned) && preview.scanned >= 2);
  assert.equal(preview.changed, 3);
  assert.deepEqual(await snapshot(), before);

  const applied = await rekey({ apply: true });
  assert.equal(applied.applied, true);
  assert.equal(applied.scanned, preview.scanned);
  assert.equal(applied.changed, 3);
  const after = await assertMigrated();
  assert.equal((await rekey({ apply: true })).changed, 0);
  assert.deepEqual(await snapshot(), after);
});

test('rekey CLI 无参数不写入，--apply 同时升级字段和绑定至 PFV3', async () => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(MYSQL_|FIELD_)/.test(key)));
  function run(...args) {
    const result = spawnSync(process.execPath, [require.resolve('../scripts/rekey.cjs'), ...args], { env, timeout: 20000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0);
  }
  const before = await snapshot();
  run();
  assert.deepEqual(await snapshot(), before);
  run('--apply');
  await assertMigrated();
});

async function assertRejectedWithoutChanges() {
  const before = await snapshot();
  for (const apply of [false, true]) {
    await assert.rejects(rekey({ apply }));
    assert.deepEqual(await snapshot(), before);
  }
}

test('错误的主密钥不能替换 PFV2 绑定或数据', async () => {
  process.env.FIELD_ENCRYPTION_KEY = randomBytes(16).toString('hex');
  await assertRejectedWithoutChanges();
});

test('缺少绑定时拒绝迁移，不自动创建新绑定', async () => {
  await db.exec('DELETE FROM field_vault_binding WHERE id=1');
  await assertRejectedWithoutChanges();
});

test('后续 MFA 字段损坏时整批回滚，修复后可重试', async () => {
  const { mfa } = await snapshot();
  const damaged = Buffer.from(mfa.secret_box);
  damaged[damaged.length - 1] ^= 1;
  const update = db.prepare("UPDATE member_mfa SET secret_box=? WHERE member_id='m'");
  await update.run(damaged);
  await assertRejectedWithoutChanges();
  await update.run(mfa.secret_box);
  assert.equal((await rekey({ apply: true })).changed, 3);
  await assertMigrated();
});

test('已升级的库也拒绝错误的 PQ 密钥，不把认证失败视作无需迁移', async t => {
  await rekey({ apply: true });
  await assertMigrated();
  enablePQ(t);
  await assertRejectedWithoutChanges();
});
