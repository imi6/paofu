'use strict';

const { readTelegramConfig, commands, commandsEn } = require('../lib/telegram-config.cjs');
const { readTelegramEnvironment } = require('../lib/runtime-settings.cjs');

const updates = ['message', 'callback_query'];
const scope = { type: 'all_private_chats' };
const menus = [
  { params: { scope }, items: commands, label: '默认中文' },
  { params: { scope, language_code: 'en' }, items: commandsEn, label: '英文' },
];
const help = `用法：npm run bot -- <命令>
  help           显示帮助（默认）
  plan           离线校验并显示计划
  status         只读核对机器人、Webhook 和私聊命令
  setup          同 plan，不联网
  setup --apply  写入 Webhook 和中英文私聊命令，然后复核
环境变量：TELEGRAM_BOT_USERNAME、TELEGRAM_PUBLIC_URL、TELEGRAM_WEBHOOK_SECRET
仅 status 和 setup --apply 需要 TELEGRAM_BOT_TOKEN。`;

// Only local diagnostics are safe to print: fetch errors can contain the bot URL.
class CliError extends Error {}

function botApi(token, fetchImpl) {
  return async (method, body = {}) => {
    const signal = AbortSignal.timeout(10_000);
    let data;
    try {
      const response = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST', redirect: 'error', signal,
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      if (response.ok) data = await response.json();
    } catch {
      throw new CliError(`${method} ${signal.aborted ? '超时' : '请求或解析失败'}。`);
    }
    if (data?.ok !== true || data.result == null) throw new CliError(`${method} 失败。`);
    return data.result;
  };
}

function commandDiff(actual, expected) {
  if (!Array.isArray(actual) || actual.some(item =>
    typeof item?.command !== 'string' || typeof item.description !== 'string')) {
    throw new CliError('getMyCommands 响应无效。');
  }
  const diff = [];
  expected.forEach(({ command, description }, i) => {
    const index = actual.findIndex(item => item.command === command);
    if (index === -1) diff.push(`缺少 /${command}`);
    else {
      if (actual[index].description !== description) diff.push(`/${command} 描述不同`);
      if (index !== i) diff.push(`/${command} 顺序不同`);
    }
  });
  const extra = actual.length - expected.filter(c => actual.some(a => a.command === c.command)).length;
  if (extra > 0) diff.push(`多出 ${extra} 条`);
  return diff;
}

async function verify(api, webhookUrl, log) {
  const info = await api('getWebhookInfo');
  const diff = [];
  for (const {params, items, label} of menus) {
    const changes = commandDiff(await api('getMyCommands', params), items);
    if (changes.length) diff.push(`${label}：${changes.join('；')}`);
  }
  const { url, allowed_updates: allowed, pending_update_count: pending, last_error_date: last } = info;
  if (typeof url !== 'string' || !Number.isSafeInteger(pending) || pending < 0 ||
      (last !== undefined && (!Number.isSafeInteger(last) || last < 0 || last > 8.64e12))) {
    throw new CliError('getWebhookInfo 响应无效。');
  }
  const urlOk = url === webhookUrl;
  const updatesOk = Array.isArray(allowed) && allowed.length === updates.length &&
    updates.every(update => allowed.includes(update));
  log(`Webhook URL：${urlOk ? '一致' : '不一致'}`);
  log(`订阅 allowed_updates：${updatesOk ? '一致' : '不一致'}`);
  log(`待投递数：${pending}；最后失败时间：${last === undefined ? '无' : new Date(last * 1000).toISOString()}`);
  log(`私聊命令：${diff.length ? diff.join('；') : '一致'}`);
  if (!urlOk || !updatesOk || diff.length) throw new CliError('远端配置与计划不一致。');
}

async function run(argv, { env = process.env, fetchImpl = globalThis.fetch, log = console.log, error = console.error } = {}) {
  try {
    const [action = 'help', flag] = argv;
    const apply = action === 'setup' && flag === '--apply' && argv.length === 2;
    if (!apply && (argv.length > 1 || !['help', '--help', '-h', 'plan', 'status', 'setup'].includes(action))) {
      throw new CliError('命令或参数错误。请运行 npm run bot -- help。');
    }
    if (['help', '--help', '-h'].includes(action)) {
      log(help);
      return 0;
    }

    const configuredEnvironment = await readTelegramEnvironment(env);
    const { username, origin, webhookUrl, secret } = readTelegramConfig(configuredEnvironment);
    if (!username) throw new CliError('缺少或无效的 TELEGRAM_BOT_USERNAME。');
    if (!origin || !webhookUrl) throw new CliError('缺少或无效的 TELEGRAM_PUBLIC_URL。');
    if (!secret) throw new CliError('缺少或无效的 TELEGRAM_WEBHOOK_SECRET。');
    const webhook = { url: webhookUrl, allowed_updates: updates, drop_pending_updates: false };
    if (!apply && action !== 'status') {
      log(`离线计划 @${username}（未联网，未写入）`);
      log(`setWebhook ${JSON.stringify(webhook)}`);
      for (const {params, items} of menus) log(`setMyCommands ${JSON.stringify({ commands: items, ...params })}`);
      return 0;
    }

    const token = configuredEnvironment.TELEGRAM_BOT_TOKEN?.trim();
    if (!token || !/^[A-Za-z0-9:_-]+$/.test(token)) throw new CliError('缺少或无效的 TELEGRAM_BOT_TOKEN。');
    const api = botApi(token, fetchImpl);
    const me = await api('getMe');
    if (typeof me.username !== 'string' || me.username.toLowerCase() !== username.toLowerCase()) {
      throw new CliError('getMe 用户名与 TELEGRAM_BOT_USERNAME 不一致。');
    }
    log(`用户名 @${username}：一致`);
    if (apply) {
      if (await api('setWebhook', { ...webhook, secret_token: secret }) !== true) {
        throw new CliError('setWebhook 未成功。');
      }
      log('setWebhook 成功。');
      for (const {params, items, label} of menus) {
        if (await api('setMyCommands', { commands: items, ...params }) !== true) {
          throw new CliError(`setMyCommands ${label}未成功。`);
        }
        log(`setMyCommands ${label}成功。`);
      }
    }
    await verify(api, webhookUrl, log);
    return 0;
  } catch (err) {
    error(err instanceof CliError ? err.message : '配置或执行失败，请检查环境变量。');
    return 1;
  }
}

module.exports = { run };
if (require.main === module) run(process.argv.slice(2)).then(code => { process.exitCode = code; });
