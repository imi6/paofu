'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { encapsulate, generateKeyPairSync } = require('node:crypto');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { db, resetDatabase } = require('./mysql-fixture.cjs');
const { checkSecurity } = require('../lib/security-startup.ts');
const { activeKeyId, envelopeKeyId } = require('../lib/field-vault.cjs');
const { getAdminSecurityConfig, saveAdminSecurityConfig } = require('../lib/admin-security-settings.ts');
const { getRuntimeSettings, saveRuntimeSettings } = require('../lib/runtime-settings.ts');

const admin = {
  turnstileSiteKey: 'fixture-site-key',
  turnstileHostname: 'admin.example.invalid',
  turnstileSecret: 'fixture-turnstile-secret-only',
  adminTotpSecret: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', // Public RFC 6238 test vector.
};
const runtime = {
  telegramPublicUrl: 'https://bot.example.invalid',
  telegramBotUsername: 'fixture_bot',
  telegramWebhookSecret: 'synthetic_webhook_secret_for_tests_only',
  telegramNotifyToken: '1:synthetic_notify_token_for_tests_only',
  agentdataSupplierToken: 'synthetic-supplier-token-for-tests-only',
  agentdataUsageField: 'fixture.usage',
  agentdataUsageTimezone: 'UTC',
  agentdataUsageUnit: 'fixture-units',
};
const secrets = [admin.turnstileSecret, admin.adminTotpSecret, runtime.telegramWebhookSecret,
  runtime.telegramNotifyToken, runtime.agentdataSupplierToken];

function enablePQ(t) {
  const dir = mkdtempSync(join(process.env.PI_SCRATCH_DIR || tmpdir(), 'pq-settings-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { privateKey, publicKey } = generateKeyPairSync('ml-kem-1024');
  const { ciphertext, sharedKey } = encapsulate(publicKey);
  sharedKey.fill(0);
  const keyFile = join(dir, 'private.pem');
  const capsuleFile = join(dir, 'capsule.bin');
  const options = { flag: 'wx', mode: 0o600 };
  writeFileSync(keyFile, privateKey.export({ format: 'pem', type: 'pkcs8' }), options);
  writeFileSync(capsuleFile, ciphertext, options);
  process.env.FIELD_PQ_KEY_FILE = keyFile;
  process.env.FIELD_PQ_CAPSULE_FILE = capsuleFile;
}

async function assertSettings(mode) {
  const boxes = await db.prepare(`SELECT turnstile_secret_box, admin_totp_secret_box,
    telegram_webhook_secret_box, telegram_notify_token_box, agentdata_supplier_token_box
    FROM admin_security_settings JOIN runtime_settings USING (id) WHERE id=1`).get();
  assert.ok(boxes, 'both settings rows must exist');
  assert.equal(Object.keys(boxes).length, secrets.length);
  for (const [column, box] of Object.entries(boxes)) {
    assert.ok(Buffer.isBuffer(box), column);
    assert.equal(box.toString('latin1', 0, 4), mode, column);
    assert.equal(envelopeKeyId(box), activeKeyId(), column);
    for (const secret of secrets) assert.ok(!box.includes(secret), `${column} contains plaintext`);
  }
  assert.deepEqual(await getAdminSecurityConfig(), admin);
  assert.deepEqual(await getRuntimeSettings(), runtime);
}

test('PFV2 to PFV3 rekey preserves all five encrypted admin and runtime settings', async t => {
  await resetDatabase();
  // Keep the disposable master key from tests/register.cjs and the fixture's MySQL schema.
  const original = process.env;
  t.after(() => { process.env = original; });
  process.env = { ...original, NODE_ENV: 'test' };
  delete process.env.FIELD_PQ_KEY_FILE;
  delete process.env.FIELD_PQ_CAPSULE_FILE;
  await checkSecurity();

  const clock = t.mock.method(Date, 'now', () => 59_000);
  await saveAdminSecurityConfig({
    ...admin, adminTotpCode: '287082', currentAdminTotpCode: '', disableTurnstile: false,
  });
  clock.mock.restore();
  await saveRuntimeSettings({
    ...runtime, clearTelegramWebhookSecret: false, clearTelegramNotifyToken: false,
    clearAgentdataSupplierToken: false,
  });
  await assertSettings('PFV2');

  enablePQ(t);
  await require('../scripts/rekey.cjs').rekey({ apply: true });
  assert.ok(process.env.FIELD_ENCRYPTION_KEY === original.FIELD_ENCRYPTION_KEY, 'master key changed');
  await checkSecurity();
  await assertSettings('PFV3');
});
