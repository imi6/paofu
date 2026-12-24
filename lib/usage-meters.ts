import "server-only";
import { randomUUID } from "node:crypto";
import { DataValidationError, VersionConflictError } from "./db";
import { fingerprint, open, seal } from "./field-vault.cjs";
import { getDatabase } from "./mysql";
import { dayAt, formatUnits, nextDay, parseTiers, parseUnits, priceUsage, splitUsage } from "./usage-math";
import { readUsage, runtimeUsageConfig } from "./usage-provider";
import type { Station, StationQuote } from "./types";
import { AGENTDATA_POLL_INTERVAL_MS } from "./usage-types";
import type { MeterChoice, MeterDay, MeterInput, MeterIssue, MeterSource, MeterView, Reading, Segment, Tier } from "./usage-types";

const maxAge = 30_000;
const needReview = "累计读数异常，原价未变。请先到跑量管理核对。";
const stopFirst = "该号台正在计量，请先停表再下线、删除或更改报价名称和单位。";
const badReading = "请填写有效的当日累计量，最多 4 位小数。";
const conflict = "该账号或报价已有计量记录，或与手工账期重叠。";
const noQuote = "请选择已分配账号的会员和已发布的有效报价。";
const configError = "请核对上游字段、清零时区、令牌和报价单位。";
const held = (issue: string | null) => issue === "rollover" || issue === "gap" || issue === "rollback";
const accountContext = (id: string) => JSON.stringify(["usage-account", id]);

type Meter = Omit<MeterView, "days" | "tiers" | "issue" | "memberName" | "nextPoll"> & {
  box: Buffer; field: string; rules: string; offset: number; issue: MeterIssue | null;
};
const meterColumns = `id, member_id AS memberId, station_id AS stationId, station_name AS stationName,
  quote_label AS quoteLabel, unit_text AS unitText, amount, source, account_box AS box, field_path AS field,
  time_zone AS timeZone, tiers_json AS rules, current_day AS day, current_units AS units, read_ms AS \`at\`,
  attempt_ms AS lastAttempt, state, issue, review_day AS reviewDay, review_units AS reviewUnits,
  review_ms AS reviewAt, revision, offset_units AS \`offset\``;

function units(text?: string) {
  try { return parseUnits(text ?? ""); } catch { throw new DataValidationError(badReading); }
}
function checkedPrice(amount: string) {
  try { splitUsage(0, 0, amount, []); } catch { throw new DataValidationError(noQuote); }
  const [whole, fraction = ""] = amount.split(".");
  return BigInt(whole + fraction.padEnd(4, "0"));
}
function rulesOf(row: Meter): Tier[] { return JSON.parse(row.rules); }
function ensureFresh(read: Reading, zone: string) {
  const now = Date.now();
  if (read.at > now || now - read.at > maxAge || read.day !== dayAt(now, zone)) throw new DataValidationError(needReview);
}
async function meterById(id: string, lock = false) {
  const row = await getDatabase().prepare(`SELECT ${meterColumns} FROM usage_meters WHERE id=?${lock ? ' FOR UPDATE' : ''}`).get<Meter>(id);
  if (!row || row.state === "closed") throw new DataValidationError("计量记录不存在或已停表。");
  return row;
}

const memberLabel = `IF(m.name=CONCAT('Telegram ', m.telegram_id), 'Telegram', m.name)`;
const choiceQuery = `SELECT m.id AS memberId, ${memberLabel} AS memberName, s.id AS stationId, s.name AS stationName,
  q.id AS quoteId, q.label AS quoteLabel, q.unit_text AS unitText, q.amount
  FROM inventory_seats i JOIN members m ON m.id=i.member_id
  JOIN stations s ON s.id=i.claimed_station_id JOIN station_quotes q ON q.station_id=s.id
  WHERE s.publication_status='published' AND q.amount<>'' AND q.unit_text<>''`;

export async function getMeterChoices(): Promise<MeterChoice[]> {
  const choices = await getDatabase().prepare(`${choiceQuery} AND NOT EXISTS (
    SELECT 1 FROM usage_meters u WHERE u.member_id=m.id AND u.station_id=s.id AND u.state<>'closed'
    AND (u.quote_id=q.id OR u.quote_label COLLATE utf8mb4_unicode_ci=q.label))
    ORDER BY m.name, s.name, q.sort_order, q.id`).all<MeterChoice>();
  return choices.filter(q => { try { checkedPrice(q.amount); return true; } catch { return false; } });
}

export type PriceMeter = Pick<MeterView, "id" | "quoteLabel" | "unitText" | "amount" | "day" | "source" | "revision"> & {
  memberName: string; last: string;
};
export async function getPriceMeters(stationId: string): Promise<PriceMeter[]> {
  const rows = await getDatabase().prepare(`SELECT u.id, u.quote_label AS quoteLabel, u.unit_text AS unitText, u.amount,
    u.current_day AS day, u.source, u.revision, u.current_units AS units,
    CONCAT(${memberLabel}, ' · ', LEFT(m.id,8)) AS memberName
    FROM usage_meters u JOIN members m ON m.id=u.member_id WHERE u.station_id=? AND u.state<>'closed' ORDER BY m.name,u.id`)
    .all<Omit<PriceMeter,"last"> & { units: number }>(stationId);
  return rows.map(({units, ...rest}) => ({ ...rest, last: formatUnits(units) }));
}

async function audit(id: string, revision: number, read: Reading | null, oldPrice: string, newPrice: string,
  reason: string, actor: string, note = "", day = "") {
  await getDatabase().prepare(`INSERT INTO usage_readings
    (meter_id,revision,day_key,read_ms,counter_units,old_price,new_price,reason,actor,note) VALUES (?,?,?,?,?,?,?,?,?,?)`)
    .run(id, revision, read?.day ?? day, read?.at ?? Date.now(), read?.units ?? null, oldPrice, newPrice, reason, actor, note);
}

export async function createMeter(input: MeterInput, actor: string): Promise<string> {
  const { memberId, stationId, quoteId, source } = input;
  const account = input.accountId.trim();
  if ((source !== "manual" && source !== "agentdata") || !/^[A-Za-z0-9_-]{1,128}$/.test(account)) {
    throw new DataValidationError("账号标识仅允许字母、数字、下划线和短横线，最多 128 位。");
  }
  let tiers: Tier[];
  try {
    tiers = parseTiers(input.tiers);
    if (tiers.length > 20) throw new Error();
  } catch { throw new DataValidationError("阶梯须按阈值递增，每行填写“阈值=单价”，最多 20 行。"); }
  const db = getDatabase();
  const find = (lock: boolean) => db.prepare(`${choiceQuery} AND m.id=? AND s.id=? AND q.id=?${lock ? ' LOCK IN SHARE MODE' : ''}`)
    .get<MeterChoice>(memberId, stationId, quoteId);
  const quote = await find(false);
  if (!quote) throw new DataValidationError(noQuote);
  checkedPrice(quote.amount);
  const config = source === "agentdata" ? await runtimeUsageConfig() : null;
  if (source === "agentdata" && (!config || quote.unitText !== config.unitText || db.inTransaction)) throw new DataValidationError(configError);
  const zone = config?.timeZone ?? "Asia/Shanghai";
  const now = Date.now();
  const read = source === "manual" ? {day:dayAt(now, zone), at:now, units:units(input.initial)}
    : await readUsage(account, fetch, config).catch(() => { throw new DataValidationError("未能获取初始累计量，未开始计量。"); });
  const id = randomUUID();
  const hash = fingerprint("usage-account", account);
  const box = seal(account, accountContext(id));
  return db.transaction(async () => {
    if (!await db.prepare("SELECT id FROM members WHERE id=? FOR UPDATE").get(memberId)) throw new DataValidationError(noQuote);
    await db.prepare("SELECT id FROM stations WHERE id=? LOCK IN SHARE MODE").get(stationId);
    const current = await find(true);
    if (!current || current.quoteLabel !== quote.quoteLabel || current.amount !== quote.amount || current.unitText !== quote.unitText) {
      throw new VersionConflictError();
    }
    if (await db.prepare(`SELECT 1 FROM billing_records WHERE member_id=? AND station_id=? AND end_date>=?
        AND (quote_id=? OR quote_label COLLATE utf8mb4_unicode_ci=?) LIMIT 1`)
      .get(memberId,stationId,read.day,quoteId,quote.quoteLabel) ||
      await db.prepare(`SELECT 1 FROM usage_meters WHERE (state<>'closed' OR current_day>=?) AND
        (account_hash=? OR (member_id=? AND station_id=? AND (quote_id=? OR quote_label COLLATE utf8mb4_unicode_ci=?))) LIMIT 1 FOR UPDATE`)
        .get(read.day,hash,memberId,stationId,quoteId,quote.quoteLabel)) throw new DataValidationError(conflict);
    ensureFresh(read, zone);
    try {
      await db.prepare(`INSERT INTO usage_meters (id,member_id,station_id,station_name,quote_id,quote_label,unit_text,
        amount,source,account_hash,account_box,field_path,time_zone,tiers_json,first_day,current_day,current_units,read_ms,attempt_ms,next_poll_ms)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id,memberId,stationId,current.stationName,quoteId,quote.quoteLabel,
        quote.unitText,quote.amount,source,hash,box,config?.field ?? "",zone,JSON.stringify(tiers),read.day,read.day,read.units,
        read.at,read.at,read.at + AGENTDATA_POLL_INTERVAL_MS);
    } catch (error) {
      if ((error as {code?:string}).code === "ER_DUP_ENTRY") throw new DataValidationError(conflict);
      throw error;
    }
    await db.prepare("INSERT INTO usage_days (meter_id,day_key) VALUES (?,?)").run(id,read.day);
    await audit(id,1,read,quote.amount,quote.amount,"baseline",actor);
    return id;
  });
}

// All changes to a meter serialize on its parent. A closed day can never receive another increment.
async function append(row: Meter, day: string, from: number, to: number, start: number, end: number, reason: string) {
  const db = getDatabase();
  const limitError = "当日累计用量或金额超出上限，请核对读数和单价。";
  if (to > 9_999_999_999_999) throw new DataValidationError(limitError);
  const slices = splitUsage(from,to,row.amount,rulesOf(row));
  if (!await db.prepare(`SELECT 1 FROM usage_days WHERE meter_id=? AND day_key=? AND closed=0 AND bill_id IS NULL FOR UPDATE`)
    .get(row.id,day)) throw new VersionConflictError();
  if (from === to && reason !== "close" && reason !== "rollover" && reason !== "price") return;
  if (from !== to) {
    // Group by exact price, not rounded money. Check the WHOLE day under the same lock
    // before persisting a segment that would make the statement impossible to display.
    const prior = await db.prepare(`SELECT amount, 0 AS fromUnits,
      CAST(SUM(to_units - from_units) AS UNSIGNED) AS toUnits FROM usage_segments
      WHERE meter_id=? AND day_key=? GROUP BY amount`).all<(typeof slices)[number]>(row.id, day);
    try { priceUsage([...prior, ...slices], "1"); }
    catch { throw new DataValidationError(limitError); }
  }
  for (const slice of slices) {
    await db.prepare(`INSERT INTO usage_segments (meter_id,day_key,start_ms,end_ms,from_units,to_units,amount,reason)
      VALUES (?,?,?,?,?,?,?,?)`).run(row.id,day,start,end,slice.fromUnits,slice.toUnits,slice.amount,reason);
  }
}
async function closeDay(id: string, day: string) {
  const updated = await getDatabase().prepare(`UPDATE usage_days SET closed=1 WHERE meter_id=? AND day_key=? AND closed=0 AND bill_id IS NULL`).run(id,day);
  if (updated.changes !== 1) throw new VersionConflictError();
}

async function persist(row: Meter, read: Reading, offset: number, price: string, issue: MeterIssue | null,
  pending: Reading | null, stop = false, attemptedAt = Date.now()) {
  const result = await getDatabase().prepare(`UPDATE usage_meters SET current_day=?,current_units=?,read_ms=?,offset_units=?,amount=?,
    state=?,issue=?,review_day=?,review_units=?,review_ms=?,revision=revision+1,attempt_ms=?,next_poll_ms=?
    WHERE id=? AND revision=? AND state<>'closed'`).run(read.day,read.units,read.at,offset,price,
      stop ? "closed" : issue ? "review" : "active", issue,pending?.day ?? null,pending?.units ?? null,pending?.at ?? null,
      attemptedAt,attemptedAt + AGENTDATA_POLL_INTERVAL_MS,row.id,row.revision);
  if (result.changes !== 1) throw new VersionConflictError();
}

type Sample = { read: Reading; issue: null } | { read: Reading | null; issue: MeterIssue };
async function sample(row: Meter, manual?: string): Promise<Sample> {
  if (held(row.issue)) throw new DataValidationError(needReview);
  let read: Reading;
  if (row.source === "manual") {
    const at = Date.now();
    read = { at, day: dayAt(at, row.timeZone), units: units(manual) };
  } else {
    const config = await runtimeUsageConfig();
    if (!config || config.timeZone !== row.timeZone || config.field !== row.field || config.unitText !== row.unitText) {
      return { issue:"config", read:null };
    }
    if (getDatabase().inTransaction) throw new DataValidationError(needReview);
    try {
      const bytes = open(row.box, accountContext(row.id));
      try { read = await readUsage(bytes.toString("utf8"), fetch, config); }
      finally { bytes.fill(0); }
    } catch { return {issue:"fetch", read:null}; }
  }
  if (read.day < row.day || read.at < row.at) return {issue:"stale",read};
  if (read.day !== row.day) return { issue: nextDay(row.day) === read.day ? "rollover" : "gap", read };
  if (read.units < row.units) return {issue:"rollback", read};
  return {read, issue:null};
}

async function markReview(row: Meter, issue: MeterIssue, read: Reading | null, pollAt?: number) {
  await audit(row.id,row.revision+1,read,row.amount,row.amount,issue,"system","",row.day);
  await persist(row,row,row.offset,row.amount,issue,read,false,pollAt);
}
async function advance(row: Meter, read: Reading, reason: string, newPrice = row.amount, actor = "system", pollAt?: number) {
  ensureFresh(read, row.timeZone);
  // A successful check is not a new billing boundary. Recovery, price and close
  // still need their normal state transition and audit even if units match.
  if (reason === "sync" && !row.issue && read.day === row.day && read.units === row.units) {
    if (pollAt === undefined) {
      // The worker already saved both timestamps when it claimed the meter.
      const now = Date.now();
      await getDatabase().prepare("UPDATE usage_meters SET attempt_ms=?,next_poll_ms=? WHERE id=?")
        .run(now, now + AGENTDATA_POLL_INTERVAL_MS, row.id);
    }
    return;
  }
  await append(row,row.day,row.offset+row.units,row.offset+read.units,row.at,read.at,reason);
  if (reason === "close") await closeDay(row.id,row.day);
  await audit(row.id,row.revision+1,read,row.amount,newPrice,reason,actor);
  await persist(row,read,row.offset,newPrice,null,null,reason === "close",pollAt);
}
async function capture(id: string, stop: boolean, manual?: string, expected?: number, pollAt?: number) {
  // An unchanged poll does not bump revision. Fence late workers with the
  // claimed timestamp as well, both before I/O and under the write lock.
  const checkLease = (row: Meter) => {
    if (pollAt !== undefined && (row.lastAttempt !== pollAt || Date.now() >= pollAt + AGENTDATA_POLL_INTERVAL_MS)) {
      throw new VersionConflictError();
    }
  };
  const snapshot = await meterById(id);
  if (expected !== undefined && snapshot.revision !== expected) throw new VersionConflictError();
  checkLease(snapshot);
  const result = await sample(snapshot,manual);
  const ok = await getDatabase().transaction(async () => {
    const row = await meterById(id,true);
    if (row.revision !== snapshot.revision) throw new VersionConflictError();
    checkLease(row);
    if (result.issue !== null) {
      await markReview(row,result.issue,result.read,pollAt);
      return false;
    }
    const reason = stop ? "close" : row.source === "manual" ? "manual" : "sync";
    await advance(row,result.read,reason,row.amount,"system",pollAt);
    return true;
  });
  // Commit the review flag even when the caller needs an error response.
  if (!ok) throw new DataValidationError(needReview);
}
export async function syncLeasedMeter(id: string, revision: number, pollAt: number) {
  await capture(id,false,undefined,revision,pollAt);
}
export async function syncMeter(id: string, manualValue?: string, revision?: number) { await capture(id,false,manualValue,revision); }
export async function stopMeter(id: string, manualValue?: string, revision?: number) { await capture(id,true,manualValue,revision); }

// Find the supplier's actual day boundary (including 23/25 hour days), not midnight in the server zone.
function dayEnd(day: string, start: number, zone: string) {
  let low = start, high = start + 48 * 3600_000;
  while (high-low > 1) {
    const mid = Math.floor((high+low)/2);
    if (dayAt(mid,zone) === day) low = mid; else high = mid;
  }
  return high;
}

export async function reviewMeter(id: string, revision: number, finalValue: string, note: string, actor: string) {
  const final = units(finalValue);
  if (!note.trim() || note.length > 300) throw new DataValidationError("请填写核对依据，最多 300 字。");
  const db = getDatabase();
  await db.transaction(async () => {
    const row = await meterById(id,true);
    if (row.revision !== revision || !held(row.issue) || !row.reviewDay || row.reviewAt === null || row.reviewUnits === null) {
      throw new VersionConflictError();
    }
    if (final < row.units) throw new DataValidationError("核对终值不得低于最后可信读数。");
    const pending = { day:row.reviewDay, at:row.reviewAt, units:row.reviewUnits };
    const reset = row.issue === "rollback";
    const end = reset ? pending.at : dayEnd(row.day,row.at,row.timeZone);
    const reason = reset ? "rollback" : "rollover";
    await append(row,row.day,row.offset+row.units,row.offset+final,row.at,end,reason);
    await audit(id,revision+1,{day:row.day, at:end, units:final},row.amount,row.amount,reason,actor,note.trim());
    if (reset) {
      // Continue the day's cumulative tiers across a confirmed mid-day counter reset.
      const offset = row.offset+final;
      await append(row,row.day,offset,offset+pending.units,end,end,reason);
      await persist(row,pending,offset,row.amount,null,null);
      return;
    }
    await closeDay(id,row.day);
    const day = dayAt(end,row.timeZone);
    if (day <= row.day || day > pending.day) throw new VersionConflictError();
    await db.prepare("INSERT INTO usage_days (meter_id,day_key) VALUES (?,?)").run(id,day);
    if (day === pending.day) {
      // Only the new supplier day starts at zero. The previous day's tail was confirmed above.
      await append(row,day,0,pending.units,end,pending.at,reason);
      await persist(row,pending,0,row.amount,null,null);
    } else {
      await persist(row,{day,at:end,units:0},0,row.amount,"gap",pending);
    }
  });
}

export type PriceBoundary = Map<string, { revision: number; read: Reading }>;
function nextQuote(row: Meter, quotes: StationQuote[]) {
  const quote = quotes.find(q => q.label === row.quoteLabel && q.unitText === row.unitText);
  if (!quote) throw new DataValidationError(stopFirst);
  return quote;
}
async function live(stationId: string, lock: boolean) {
  return getDatabase().prepare(`SELECT ${meterColumns} FROM usage_meters WHERE station_id=? AND state<>'closed'
    ORDER BY id${lock ? ' FOR UPDATE' : ''}`).all<Meter>(stationId);
}
export async function assertNoLiveMeters(stationId: string) {
  if ((await live(stationId,true)).length) throw new DataValidationError(stopFirst);
}

// Only changed tiers trigger requests. A failed boundary is a separate, committed review record;
// none of the other accounts are repriced or credited until the station update commits.
export async function preparePriceBoundary(
  stationId: string, version: number | undefined, quotes: StationQuote[], readings: ReadonlyMap<string,string>,
  manualRevisions?: ReadonlyMap<string, number>,
): Promise<PriceBoundary> {
  const db = getDatabase();
  const rows = await live(stationId,false);
  const plan: PriceBoundary = new Map();
  if (!rows.length) return plan;
  const station = await db.prepare("SELECT version FROM stations WHERE id=?").get<{version:number}>(stationId);
  if (!station || station.version !== version) throw new VersionConflictError();
  const affected = rows.filter(row => checkedPrice(nextQuote(row,quotes).amount) !== checkedPrice(row.amount));
  for (const row of affected) {
    if (held(row.issue)) throw new DataValidationError(needReview);
    if (row.source === "manual") {
      units(readings.get(row.id));
      if (manualRevisions && manualRevisions.get(row.id) !== row.revision) throw new VersionConflictError();
    }
  }
  for (let i=0; i<affected.length; i+=8) {
    const batch = affected.slice(i,i+8);
    const samples = await Promise.all(batch.map(row => sample(row,readings.get(row.id))));
    let invalid = false;
    for (const [pos, result] of samples.entries()) {
      const row = batch[pos];
      if (result.issue !== null) {
        invalid = true;
        const {issue,read} = result;
        await db.transaction(async () => {
          const current = await meterById(row.id,true);
          if (current.revision === row.revision) await markReview(current,issue,read);
        });
      } else plan.set(row.id,{revision:row.revision, read:result.read});
    }
    if (invalid) throw new DataValidationError(needReview);
  }
  return plan;
}

export async function applyPriceBoundary(before: Station, quotes: StationQuote[], status: Station["publicationStatus"], plan: PriceBoundary, actor: string) {
  if (status !== "published") return assertNoLiveMeters(before.id);
  const rows = await live(before.id,true);
  for (const row of rows) {
    const quote = nextQuote(row,quotes);
    if (checkedPrice(quote.amount) === checkedPrice(row.amount)) continue;
    const boundary = plan.get(row.id);
    if (!boundary || boundary.revision !== row.revision || held(row.issue)) throw new VersionConflictError();
    await advance(row,boundary.read,"price",quote.amount,actor);
  }
}

// Do not include the supplier account ID, encrypted identifier or field mapping in any response.
export async function listMeters(memberId?: string): Promise<MeterView[]> {
  const db = getDatabase();
  const memberOnly = memberId !== undefined;
  if (memberOnly && !memberId) return [];
  const rows = await db.prepare(`SELECT ${meterColumns}, next_poll_ms AS nextPoll,
    (SELECT ${memberLabel} FROM members m WHERE m.id=usage_meters.member_id) AS memberName
    FROM usage_meters ${memberOnly ? 'WHERE member_id=?' : ''}
    ORDER BY state='review' DESC, state='active' DESC, attempt_ms DESC,id`)
    .all<Meter & Pick<MeterView, "memberName" | "nextPoll">>(...(memberOnly ? [memberId] : []));
  const views = new Map<string,MeterView>();
  for (const row of rows) {
    const {box,field,rules,offset,...view} = row;
    if (row.source === "agentdata" && row.state !== "closed" && !held(row.issue)) {
      // Match the worker's lower bound even before the first post-upgrade poll.
      view.nextPoll = Math.max(row.nextPoll, row.lastAttempt + AGENTDATA_POLL_INTERVAL_MS);
    }
    views.set(row.id,{...view,tiers:rulesOf(row),days:[]});
  }
  if (!rows.length) return [];
  type DayRow = Segment & { meterId:string; closed:number; billId:string|null; startMs:number|null };
  // MySQL 5.7 没有 CTE 和窗口函数。按计量器、日期倒序读取，
  // 再在 TypeScript 中计算日期排名。同一天可能有多个分段，因此每个日期只排名一次。
  const details = await db.prepare(`
    SELECT d.meter_id AS meterId,d.day_key AS day,d.closed,d.bill_id AS billId,s.start_ms AS startMs,s.end_ms AS endMs,
      s.from_units AS fromUnits,s.to_units AS toUnits,s.amount,s.reason
    FROM usage_days d JOIN usage_meters m ON m.id=d.meter_id
      LEFT JOIN usage_segments s ON s.meter_id=d.meter_id AND s.day_key=d.day_key
    ${memberOnly ? 'WHERE m.member_id=?' : ''}
    ORDER BY d.meter_id,d.day_key DESC,s.id`)
    .all<DayRow>(...(memberOnly ? [memberId] : []));
  const dayRanks = new Map<string, number>();
  const seenDays = new Set<string>();
  for (const {meterId,closed,billId,...part} of details) {
    const dayKey = `${meterId}\0${part.day}`;
    if (!seenDays.has(dayKey)) {
      seenDays.add(dayKey);
      dayRanks.set(meterId, (dayRanks.get(meterId) ?? 0) + 1);
    }
    if ((dayRanks.get(meterId) ?? 0) > 7 && billId !== null) continue;
    const view = views.get(meterId);
    if (!view) continue;
    let day = view.days.at(-1);
    if (day?.day !== part.day) {
      day = {day:part.day,closed:!!closed,billId,usageUnits:0,cny:"0.00",segments:[]};
      view.days.push(day);
    }
    if (part.startMs === null) continue;
    const last = day.segments.at(-1);
    if (last && last.amount === part.amount && last.toUnits === part.fromUnits &&
        last.reason !== "price" && last.reason !== "rollback" && part.reason !== "rollback") {
      last.endMs = part.endMs;
      last.toUnits = part.toUnits;
      last.reason = part.reason;
    } else day.segments.push(part);
  }
  for (const view of views.values()) for (const day of view.days) {
    const totals = priceUsage(day.segments,"1");
    day.usageUnits = totals.usageUnits;
    const digits = String(totals.cnyFen).padStart(3,"0");
    day.cny = digits.slice(0,-2) + "." + digits.slice(-2);
  }
  return [...views.values()];
}
