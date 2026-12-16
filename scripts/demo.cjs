// Local-only acceptance environment. Never open the configured production DB.
const { createSandbox } = require('../tests/mysql-sandbox.cjs');
const { randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process');
require('../tests/register.cjs');
const db = require('../lib/db.ts');
const { saveInventory } = require('../lib/inventory.ts');
const { publishNotice, saveModelDirectory } = require('../lib/market-admin.ts');

const samples = [
  ['星屿云', 'Claude', 'open', [2.1, 2.08, 2.21, 2.15, 2.24, 2.18, 2.35], 32, '刀'],
  ['绿洲计算', 'OpenAI', 'open', [1.9, 1.8, 1.74, 1.85, 1.82, 1.92, 1.87], 18, '刀'],
  ['棱镜', 'Gemini', 'legacy', [2, 2, 2, 2.1, 2.1, 2.1, 2.1], 0, '积分'],
  ['北辰 Lab', 'OpenAI', 'open', [1.7, 1.65, 1.6, 1.7, 1.75, 1.76, 1.8], 6, '刀'],
  ['云帆', 'Claude', 'paused', [2.4, 2.32, 2.46, 2.38, 2.28, 2.35, 2.3], 0, '刀'],
];
async function seed() {
await db.seedInitialStations();
const clock = Date;
const now = Date.now();
for (const [i, [name, platform, mode, prices, count, unitText]] of samples.entries()) {
  let row = await db.getStation(`seed-${i + 1}`);
  try {
    // Simulate seven daily edits only in this seed process, never in the Next server.
    for (const [day, amount] of prices.entries()) {
      const time = now - (6 - day) * 86400000 - (i + 1) * 60000;
      global.Date = class extends clock {
        constructor(...args) { if (args.length) super(...args); else super(time); }
        static now() { return time; }
      };
      const quotes = [{ label: i < 2 ? 'Ultra' : '统一价', amount: amount.toFixed(2), unitText }];
      if (i < 2) quotes.push({ label: 'Pro', amount: i ? '1.25' : '1.45', unitText });
      row = await db.saveStation({
        ...row, name, quotes, isPinned: i === 0, instantSettlement: i === 1,
        collectionStatus: i === 4 ? 'paused' : 'collecting', publicationStatus: 'published',
        serviceTypes: [i === 3 ? 'distillation' : 'coding'], platformTags: [platform],
        modelTags: ['Orbit', 'Nova'], modelDescription: '演示模型目录', accountTags: ['Pro'],
        requirementText: '请核对套餐与接口格式。', internalNote: '', sourceText: '',
      }, 'demo');
    }
  } finally { global.Date = clock; }
  await saveInventory({stationId: row.id, revision: 0, mode, message: '仅供本地流程演示',
    codes: Array.from({ length: count }, (_, j) => `DEMO-${i + 1}-${j + 1}`).join('\n')});
  const models = ['Orbit Pro','Orbit Lite','Nova Mini','Nova Flash','Nova Fast','Nova Long','Star Classic'];
  await saveModelDirectory(row.id, models.map((name, j) => ({name, formats: j % 2 ? ['Chat','Responses'] : ['Chat']})), 0);
}
await db.saveSiteSettings({...await db.getSiteSettings(), announcement: '本地演示环境，报价、库存与账单均为示例，请勿填写真实收款资料。'}, 'demo');
await publishNotice('seed-2', '绿洲计算 · 本期新增可领席位', '演示号池已补充，结算价格保持不变。');
}

async function demo() {
  const sandbox = await createSandbox();
  try {
    Object.assign(process.env, sandbox.config);
    await seed();
    await db.getDatabase().close();
    const env = {
      ...process.env, ADMIN_USERNAME: 'demo', ADMIN_PASSWORD: randomBytes(18).toString('hex'),
      SESSION_SECRET: randomBytes(32).toString('hex'), ADMIN_PATH: '/manage', MEMBER_REGISTRATION: 'true',
      TELEGRAM_BOT_TOKEN: '', TELEGRAM_BOT_USERNAME: '', TELEGRAM_WEBHOOK_SECRET: '', TELEGRAM_PUBLIC_URL: '',
      TELEGRAM_NOTIFY_TOKEN: '', NEXT_TELEMETRY_DISABLED: '1', TRUST_PROXY: 'false', MYSQL_CA_FILE: '',
    };
    const port = process.env.DEMO_PORT || '3219';
    console.log(`仅限本机演示 http://localhost:${port} ，每次使用独立测试库。\\n后台 /manage，账号 demo，本次随机密码 ${env.ADMIN_PASSWORD}`);
    const server = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'dev', '-H', 'localhost', '-p', port], {env, stdio:'inherit'});
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.kill(signal));
    process.exitCode = await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.once('exit', code => resolve(code ?? 0));
    });
  } finally {
    await db.getDatabase().close();
    await sandbox.dispose();
  }
}

if (require.main === module) demo().catch(error => {
  console.error('Demo stopped:', error.code || error.message);
  process.exitCode = 1;
});
module.exports = { seed };
