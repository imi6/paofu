// Run the app's server-only TypeScript in isolated node:test processes without a second build.
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
// Database tests opt into a generated MySQL schema via mysql-fixture.cjs only.
// Never inherit deployment credentials, connection settings or an outbound sender.
for (const name of Object.keys(process.env)) {
  if (/^(MYSQL_|TELEGRAM_|TURNSTILE_|AGENTDATA_|ADMIN_|FIELD_KEYRING_|SESSION_SECRET$|DATABASE_URL$|DATABASE_PATH$|TRUST_PROXY$)/i.test(name)) delete process.env[name];
}
// One disposable, non-deployment keyring per isolated test process or demo.
const keyDir = fs.mkdtempSync(path.join(process.env.PI_SCRATCH_DIR || require('node:os').tmpdir(), 'paofu-test-keys-'));
const keyPath = path.join(keyDir, 'fixture.keyring');
fs.writeFileSync(keyPath, require('../scripts/security-keys.cjs').generateKeyring(), { flag: 'wx', mode: 0o600 });
process.env.FIELD_KEYRING_FILE = keyPath;
process.once('exit', () => {
  fs.rmSync(keyPath, { force: true });
  fs.rmdirSync(keyDir);
});
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...args) {
  if (request.startsWith('@/')) request = path.join(root, request.slice(2));
  return resolve.call(this, request, ...args);
};
require.extensions['.ts'] = (mod, filename) => {
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    fileName: filename,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
    },
  });
  mod._compile(outputText, filename);
};
