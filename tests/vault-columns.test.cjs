'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { encapsulate, generateKeyPairSync, randomBytes } = require('node:crypto');
const { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { vaultTables } = require('../scripts/vault-columns.cjs');

const schemaDir = join(__dirname, '..', 'mysql', 'schema');
const schema = new Map();
const widths = new Map();
const probe = 'field_vault_binding.probe';
for (const file of readdirSync(schemaDir).filter(name => name.endsWith('.sql'))) {
  const sql = readFileSync(join(schemaDir, file), 'utf8').replace(/`|--[^\n]*|\/\*[\s\S]*?\*\//g, '');
  const create = /\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(\w+)\s*\(([^;]*)\)/gi;
  for (const [, table, body] of sql.matchAll(create)) {
    const columns = Array.from(body.matchAll(/(?:^|,)\s*(\w+_(?:box|cipher))\s+/gi), m => m[1]);
    if (columns.length) {
      const pk = body.match(/\bPRIMARY\s+KEY\s*\(\s*(\w+)\s*\)/i)?.[1]
        ?? body.match(/(?:^|,)\s*(\w+)\s+[^,]*\bPRIMARY\s+KEY\b/i)?.[1];
      schema.set(table, { pk, columns: columns.sort() });
    }
    for (const [, column, size] of body.matchAll(/(?:^|,)\s*(\w+)\s+VARBINARY\s*\(\s*(\d+)\s*\)/gi)) {
      const field = `${table}.${column}`;
      if (columns.includes(column) || field === probe) widths.set(field, Number(size));
    }
  }
}

test('vaultTables lists each schema vault table, primary key and encrypted column exactly once', () => {
  assert.deepEqual(vaultTables.map(v => v.table).sort(), [...schema.keys()].sort());
  for (const { table, pk, columns } of vaultTables) {
    const expected = schema.get(table);
    assert.ok(expected.pk, `Expected a single primary key for ${table}`);
    assert.equal(pk, expected.pk, table);
    assert.deepEqual(Object.keys(columns).sort(), expected.columns, table);
  }
});

test('PFV3 binding probe and production-size fields fit their VARBINARY(2048) columns', t => {
  const host = process.env;
  const dir = mkdtempSync(join(host.PI_SCRATCH_DIR || tmpdir(), 'vault-columns-'));
  t.after(() => {
    process.env = host;
    rmSync(dir, { recursive: true, force: true });
  });
  const { privateKey, publicKey } = generateKeyPairSync('ml-kem-1024');
  const { ciphertext, sharedKey } = encapsulate(publicKey);
  sharedKey.fill(0);
  process.env = {
    FIELD_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
    FIELD_PQ_KEY_FILE: join(dir, 'key.pem'),
    FIELD_PQ_CAPSULE_FILE: join(dir, 'capsule.bin'),
  };
  const options = { flag: 'wx', mode: 0o600 };
  writeFileSync(process.env.FIELD_PQ_KEY_FILE, privateKey.export({ format: 'pem', type: 'pkcs8' }), options);
  writeFileSync(process.env.FIELD_PQ_CAPSULE_FILE, ciphertext, options);
  const vault = require('../lib/field-vault.cjs');

  const samples = {
    'usage_meters.account_box': 'a'.repeat(128),
    'admin_security_settings.turnstile_secret_box': '界'.repeat(255), // 255 code units, 765 UTF-8 bytes
    'admin_security_settings.admin_totp_secret_box': 'A'.repeat(32),
    'runtime_settings.telegram_webhook_secret_box': 'w'.repeat(256),
    'runtime_settings.telegram_notify_token_box': '1'.repeat(16) + ':' + 'a'.repeat(128),
    'runtime_settings.agentdata_supplier_token_box': 's'.repeat(255), // Settings form limit
    'admin_apihub_credentials.username_box': 'u'.repeat(128),
    'admin_apihub_credentials.password_box': 'p'.repeat(256),
    'admin_supplier_credentials.username_box': 'u'.repeat(128),
    'admin_supplier_credentials.password_box': 'p'.repeat(256),
    'apihub_guard_cookie.cookie_box': 'c'.repeat(512), // Settings form limit
    'member_withdrawal_accounts.account_box': 'a'.repeat(128),
    'yescaptcha_settings.client_key_box': 'y'.repeat(500), // Settings form limit
    'yescaptcha_settings.proxy_box': 'p'.repeat(1000), // Settings form limit
  };
  assert.deepEqual([...widths.keys()].sort(), [probe, ...Object.keys(samples)].sort());
  function fits(field, box) {
    const width = widths.get(field);
    assert.equal(width, 2048, field);
    assert.equal(box.toString('latin1', 0, 4), 'PFV3', field);
    assert.ok(box.length <= width, `${field}: ${box.length} bytes exceeds ${width}`);
  }

  const binding = vault.createBinding();
  fits(probe, binding);
  vault.assertBinding(binding);
  for (const [field, value] of Object.entries(samples)) {
    const [table, column] = field.split('.');
    const { columns } = vaultTables.find(v => v.table === table);
    fits(field, vault.seal(value, columns[column]({ id: 'test-meter' })));
  }
});
