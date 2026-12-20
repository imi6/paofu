// Run the app's server-only TypeScript in isolated node:test processes without a second build.
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
// Database tests opt into a generated MySQL schema via mysql-fixture.cjs only.
// Never inherit deployment credentials, connection settings or an outbound sender.
for (const name of Object.keys(process.env)) {
  if (/^(MYSQL_|SMTP_|TELEGRAM_|TURNSTILE_|AGENTDATA_|ADMIN_|FIELD_|SESSION_SECRET$|DATABASE_URL$|DATABASE_PATH$|TRUST_PROXY$)/i.test(name)) delete process.env[name];
}
// One disposable, non-deployment 128-bit field key per isolated test process or demo.
process.env.FIELD_ENCRYPTION_KEY = require('node:crypto').randomBytes(16).toString('hex');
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
