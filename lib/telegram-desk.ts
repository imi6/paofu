import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { canClaim } from "./catalog";
import { DataValidationError, getPublicStation, getPublicStations } from "./db";
import { i18n, type Locale } from "./i18n";
import { claimSeat, getAssignments, getStocks } from "./inventory";
import { completeG1ClaimSnapshot } from "./g1-claim-snapshot";
import { completeKangarooClaimSnapshot } from "./kangaroo-claim-snapshot";
import { completeSupperClaimSnapshot } from "./supper-claim-snapshot";
import { completeTmdClaimSnapshot } from "./tmd-claim-snapshot";
import { completeNonoapiClaimSnapshot } from "./nonoapi-claim-snapshot";
import { completeBykeyClaimSnapshot } from "./bykey-claim-snapshot";
import { completeGateway8088ClaimSnapshot } from "./8088-claim-snapshot";
import { completeXlinkClaimSnapshot } from "./xlink-claim-snapshot";
import { completeLk999ClaimSnapshot } from "./lk999-claim-snapshot";
import { getOrCreateTelegramMember, memberByTelegram, pairMemberLink, respondMemberLink } from "./members";
import { getDatabase } from "./mysql";
import { formatStationPackage } from "./station-package";
import { quickKeyboard, setBotLocale, tutorial, workbench } from "./telegram-workbench";

type Button = { text: string; callback_data: string } | { text: string; url: string };
const action = (text: string, name: string): Button => ({text, callback_data: `desk:${name}`});
const clean = (name: string) => name.replace(/\s+/g, " ").trim();
const perPage = 6;
const commands = new Map([
  ["start", "home"], ["menu", "home"], ["keyboard", "keyboard"], ["guide", "guide"],
  ["bind", "bind"], ["open", "open"], ["progress", "status"], ["language", "language"],
]);

export function deskCommand(name: string) { return commands.get(name); }

type Choice = { station_id: string; station_name: string; member_id: string | null };

// Lock and consume only the current button. A stale callback must not clear a newer selection.
async function consumeChoice(owner: string, nonce: string) {
  const db = getDatabase();
  const choice = await db.prepare(`SELECT station_id, station_name, member_id FROM telegram_opening_choices
    WHERE owner_hash = ? AND nonce = ? FOR UPDATE`).get<Choice>(owner, nonce);
  if (!choice) return null;
  const result = await db.prepare(`DELETE FROM telegram_opening_choices
    WHERE owner_hash = ? AND nonce = ? AND expires_at > ?`).run(owner, nonce, Date.now());
  return result.changes === 1 ? choice : null;
}

/** Called only for an authenticated Telegram private chat, inside the update transaction. */
export async function deskReply(name: string, chatId: number, origin: string | null, locale: Locale): Promise<object> {
  const id = String(chatId);
  if (name === "language") name = locale === "en" ? "zh" : "en";
  if (name === "en" || name === "zh") {
    locale = name === "en" ? "en" : "zh-CN";
    await setBotLocale(id, locale);
    name = "home";
  }
  const { t } = i18n(locale);
  const back = [action(t("‹ 返回工作台", "‹ Back to menu"), "home")];
  const reply = (text: string, rows: Button[][] = []) => ({
    method: "sendMessage", chat_id: chatId, protect_content: true, text,
    link_preview_options: { is_disabled: true }, reply_markup: { inline_keyboard: [...rows, back] },
  });
  const site = (text: string, path: string): Button[][] => origin ? [[{ text, url: new URL(path, origin).href }]] : [];
  if (name === "guide") return tutorial(chatId, origin, locale);
  if (name === "keyboard") return quickKeyboard(chatId, locale);
  const db = getDatabase();
  const owner = createHash("sha256").update(`opening:${id}`).digest("hex");
  const clear = () => db.prepare("DELETE FROM telegram_opening_choices WHERE owner_hash = ?").run(owner);
  await db.prepare("DELETE FROM telegram_opening_choices WHERE expires_at <= ?").run(Date.now());
  const apply = /^apply:([\w-]{22})$/.exec(name);
  const choice = apply ? await consumeChoice(owner, apply[1]) : null;
  const member = await memberByTelegram(id);
  if (name === "home") {
    await clear();
    return workbench(chatId, origin, locale, !!member);
  }
  if (name === "bind") {
    const message = member ? t("已绑定。可在个人中心管理通知。", "Already linked. Manage alerts in My Account.")
      : t("请在本站登录已有会员账号，发起绑定并核对私聊确认码。不要在聊天中发送密码。", "Sign in to your existing site account, start linking and check the reference in this chat. Never send a password here.");
    return reply(message, site(t("打开个人中心", "My Account"), "/me?bind=1#telegram"));
  }
  if (name === "status") {
    const seats = member ? await getAssignments(member.id) : [];
    const lines = seats.slice(0,10).map(seat => `${clean(seat.stationName)} · ${seat.code}`);
    return reply([t("已领取的账号", "Your claimed seats"), lines.join("\n") || t("暂无已领取的账号。", "No seats claimed yet.")].join("\n\n"),
      [[action(t("选线路领号", "Choose a route"),"open")], ...site(t("查看我的账号", "View my seats"),"/me")]);
  }
  const seatsButton = [action(t("查看已领账号", "My seats"),"status")];
  const retry = [action(t("重新选择线路", "Choose another route"),"open")];
  const expired = () => reply(t("本次选择已失效，请重新选择线路。", "Your selection has expired. Please choose again."), [retry, seatsButton]);
  if (apply) {
    if (!choice || choice.member_id !== (member?.id ?? null)) return expired();
    const station = await getPublicStation(choice.station_id);
    if (!station || station.name !== choice.station_name) return expired();
    try {
      // A validation failure consumes the button but rolls back any newly created member.
      const result = await db.transaction(async () => {
        const applicant = member ?? await getOrCreateTelegramMember(id);
        // A browser may have finished linking while getOrCreate waited for the identity lock.
        // A selection for a new TG membership cannot authorize a linked site's account.
        if (!member && await db.prepare("SELECT 1 FROM member_telegram_links WHERE member_id = ?").get(applicant.id)) {
          return null;
        }
        const claimed = await claimSeat(applicant.id, station.id);
        if (claimed.stationName !== choice.station_name) throw new DataValidationError("线路已变更。");
        return { seat: claimed, memberId: applicant.id };
      });
      if (!result) return expired();
      const { seat, memberId } = result;
      if (seat.credentials) {
        await completeG1ClaimSnapshot(memberId, station.id, seat.credentials);
        await completeKangarooClaimSnapshot(memberId, station.id, seat.credentials);
        await completeSupperClaimSnapshot(memberId, station.id, seat.credentials);
        await completeTmdClaimSnapshot(memberId, station.id, seat.credentials);
        await completeNonoapiClaimSnapshot(memberId, station.id, seat.credentials);
        await completeBykeyClaimSnapshot(memberId, station.id, seat.credentials);
        await completeGateway8088ClaimSnapshot(memberId, station.id, seat.credentials);
        await completeXlinkClaimSnapshot(memberId, station.id, seat.credentials);
        await completeLk999ClaimSnapshot(memberId, station.id, seat.credentials);
      }
      return reply(t(`领取成功 · ${clean(seat.stationName)}\n账号：${seat.code}\n登录账号可在个人中心查看。`,
        `Seat claimed · ${clean(seat.stationName)}\nSeat: ${seat.code}\nView your seat account in My Account.`),
        [...site(t("查看账号", "View seat account"), "/me"), seatsButton]);
    } catch (error) {
      if (!(error instanceof DataValidationError)) throw error;
      return reply(t("暂时无法领取。请检查已领账号和最新库存。", "Could not claim. Check your claimed seats and availability."), [seatsButton, retry]);
    }
  }
  const page = /^open(?::(\d{1,6}))?$/.exec(name);
  const pick = /^route:([A-Za-z0-9_-]{1,48})$/.exec(name);
  if (!page && !pick) return expired();
  if (page) await clear();
  const assigned = new Set(member ? (await getAssignments(member.id)).map(a => a.stationId) : []);
  const stocks = await getStocks();
  const routes = (await getPublicStations()).filter(s => stocks[s.id] && canClaim(stocks[s.id]) && !assigned.has(s.id));
  if (pick) {
    const station = routes.find(s => s.id === pick[1]);
    if (!station) {
      await clear();
      return expired();
    }
    const nonce = randomBytes(16).toString("base64url");
    await db.prepare(`INSERT INTO telegram_opening_choices (owner_hash, nonce, station_id, station_name, member_id, expires_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE nonce = VALUES(nonce), station_id = VALUES(station_id),
        station_name = VALUES(station_name), member_id = VALUES(member_id), expires_at = VALUES(expires_at)`)
      .run(owner, nonce, station.id, station.name, member?.id ?? null, Date.now() + 300000);
    const intro = member ? t("使用当前已绑定会员领取账号。", "Claim a seat with your linked membership.")
      : t("确认后将创建本站 TG 会员并立即领取账号。已有网页账号？请先绑定，避免重复开户。", "Confirm to create a site membership and claim a seat immediately. Already a member? Link your existing account first.");
    const plan = clean(formatStationPackage(station, locale));
    return reply([t(`确认线路：${clean(station.name)}`, `Confirm route: ${clean(station.name)}`),
      t(`套餐要求：${plan}`, `Plan requirements: ${plan}`), intro,
      t("5 分钟内有效，确认后立即领取账号并占用库存。", "Valid for 5 minutes. Confirming claims a seat and reserves it immediately.")].join("\n\n"), [
      [action(t("确认领取账号", "Confirm claim"), `apply:${nonce}`)],
      ...site(t("查看线路详情", "Route details"), `/stations/${encodeURIComponent(station.id)}`),
      ...(!member ? site(t("绑定已有账号", "Link existing account"), "/me?bind=1#telegram") : []), retry,
    ]);
  }
  const max = Math.max(1,Math.ceil(routes.length / perPage));
  const index = Math.min(Number(page?.[1] ?? 0),max-1);
  const rows = routes.slice(index*perPage,(index+1)*perPage).map(s => [action(`${clean(s.name)} · ${stocks[s.id].available} ${t("个可领", "left")}`, `route:${s.id}`)]);
  const arrows: Button[] = [];
  if (index) arrows.push(action(t("‹ 上一页", "‹ Previous"),`open:${index-1}`));
  if (index + 1 < max) arrows.push(action(t("下一页 ›", "Next ›"),`open:${index+1}`));
  if (arrows.length) rows.push(arrows);
  const title = routes.length ? t("请选择领号线路", "Choose a route") : t("暂无可领取的线路。已领取的线路不会重复显示。", "No routes available. Claimed routes are not shown.");
  return reply(max === 1 ? title : `${title} · ${index+1}/${max}`, [...rows, seatsButton]);
}

export async function linkReply(start: string, chatId: number, locale: Locale) {
  const {t} = i18n(locale);
  const pair = await pairMemberLink(start, String(chatId));
  const send = {method:"sendMessage",chat_id:chatId,protect_content:true};
  if (!pair) return {...send, text:t("绑定链接已失效或账号已绑定。请回到原网页核实。", "This link has expired or the account is already linked. Check the original page.")};
  return {...send, text:t(`绑定已有会员 · 核对码 ${pair.ref}\nTelegram ID：${chatId}\n仅当本站显示相同核对码时确认，再回原网页完成绑定。无需发送密码。`,
    `Link membership · Reference ${pair.ref}\nTelegram ID: ${chatId}\nConfirm only if the reference matches the site, then finish on the original page. Never send passwords.`),
    reply_markup:{inline_keyboard:[[{text:t("确认绑定", "Confirm link"),callback_data:`link:${pair.callback}`},
      {text:t("拒绝绑定", "Decline"),callback_data:`unlink-request:${pair.callback}`}]]}};
}

export async function linkAnswer(data:string, chatId:number, locale:Locale) {
  const {t} = i18n(locale);
  const parsed = /^(link|unlink-request):([\w-]{43})$/.exec(data);
  if (!parsed) return null;
  const result = await respondMemberLink(parsed[2],String(chatId),parsed[1] === "link");
  return {
    confirmed:t("已确认，请回到原网页完成绑定。", "Confirmed. Finish linking on the original page."),
    denied:t("已拒绝绑定。", "Link request declined."),
    conflict:t("此账号已绑定，请核对。", "Account already linked. Check your account."),
    expired:t("请求已失效，请从原网页重试。", "Request expired. Retry from the original page."),
  }[result];
}
