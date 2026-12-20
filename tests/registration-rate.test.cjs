const { db, resetDatabase } = require("./mysql-fixture.cjs");
const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { fingerprint } = require("../lib/field-vault.cjs");
const { admitEmailSend } = require("../lib/registration-rate.ts");

const start = Date.UTC(2026, 0, 1);
const minute = 60_000;
const ip = "192.0.2.1";
const email = "user@example.test";

beforeEach(async (t) => {
  await resetDatabase();
  t.mock.timers.enable({ apis: ["Date"], now: start });
});

test("one concurrent send per canonical address, 60-second cooldown and five sends per 15 minutes", async (t) => {
  const results = await Promise.all([ip, "192.0.2.2", "192.0.2.3"].map(source => admitEmailSend(source, email)));
  assert.equal(results.filter(Boolean).length, 1);
  t.mock.timers.tick(minute - 1);
  assert.equal(await admitEmailSend("192.0.2.4", email), false);
  for (let i = 1; i < 5; i++) {
    t.mock.timers.setTime(start + i * minute);
    assert.equal(await admitEmailSend(ip, email), true);
  }
  t.mock.timers.setTime(start + 15 * minute - 1);
  assert.equal(await admitEmailSend("192.0.2.5", email), false);
  t.mock.timers.tick(1);
  assert.equal(await admitEmailSend("192.0.2.5", email), true);
});

test("cooldown denials charge the IP; native and mapped IPv4 race for the same tenth slot", async (t) => {
  assert.equal(await admitEmailSend("192.0.2.2", email), true);
  for (let i = 0; i < 9; i++) assert.equal(await admitEmailSend(ip, email), false);
  const sources = [ip, "::ffff:192.0.2.1", "0:0:0:0:0:FFFF:C000:0201"];
  const results = await Promise.all(sources.map((source, i) => admitEmailSend(source, `race${i}@example.test`)));
  assert.equal(results.filter(Boolean).length, 1);
  const denied = `race${results.indexOf(false)}@example.test`;
  assert.equal(await admitEmailSend("192.0.2.2", denied), true);
  t.mock.timers.tick(15 * minute - 1);
  assert.equal(await admitEmailSend(ip, email), false);
  t.mock.timers.tick(1);
  assert.equal(await admitEmailSend(ip, email), true);
});

test("unknown sources share one bucket and IPv6 uses the normalized /64", async () => {
  for (let i = 0; i < 10; i++) {
    assert.equal(await admitEmailSend("unknown", `unknown${i}@example.test`), true);
    assert.equal(await admitEmailSend(`2001:db8::${i}`, `v6-${i}@example.test`), true);
  }
  for (const source of ["unknown", "", "invalid", "2001:0DB8:0:0:1:2:3:4", "2001:db8::a%2"]) {
    assert.equal(await admitEmailSend(source, email), false);
  }
  assert.equal(await admitEmailSend("2001:db8:0:1::1", email), true);
});

test("only one concurrent reservation takes the 100th global slot; rejected mail quotas roll back", async (t) => {
  const globalKey = fingerprint("registration-email-send:global", "all");
  await db.prepare("INSERT INTO member_attempts (bucket, attempts, expires_at) VALUES (?, 98, ?)")
    .run(globalKey, start + 15 * minute);
  t.mock.timers.tick(15 * minute - 1);
  assert.equal(await admitEmailSend(ip, email), true);
  assert.equal(await admitEmailSend(ip, email), false);
  const results = await Promise.all([0, 1, 2].map(i => admitEmailSend(`198.51.100.${i}`, `global${i}@example.test`)));
  assert.equal(results.filter(Boolean).length, 1);
  const denied = `global${results.indexOf(false)}@example.test`;
  for (const scope of ["email", "cooldown"]) {
    assert.equal(await db.prepare("SELECT 1 FROM member_attempts WHERE bucket = ?")
      .get(fingerprint(`registration-email-send:${scope}`, denied)), undefined);
  }
  t.mock.timers.tick(1);
  assert.equal(await admitEmailSend(ip, denied), true);
});

test("hashed send buckets are isolated, expire in place and do not depend on the bounded sweep", async (t) => {
  const legacy = createHash("sha256").update(`register:ip:${ip}`).digest("hex");
  await db.prepare("INSERT INTO member_attempts (bucket, attempts, expires_at) VALUES (?, 5, ?)")
    .run(legacy, start + 30 * minute);
  assert.equal(await admitEmailSend(ip, email), true);
  const expired = Array.from({ length: 129 }, (_, i) => i.toString(16).padStart(64, "0"));
  await db.prepare(`INSERT INTO member_attempts (bucket, attempts, expires_at) VALUES ${expired.map(() => "(?, 1, 0)").join(",")}`)
    .run(...expired);
  t.mock.timers.tick(15 * minute);
  assert.equal(await admitEmailSend(ip, email), true);
  const rows = await db.prepare("SELECT bucket, attempts, expires_at FROM member_attempts").all();
  assert.equal(rows.filter(row => row.expires_at === 0).length, 1);
  assert.equal(rows.find(row => row.bucket === legacy).attempts, 5);
  const current = rows.filter(row => row.bucket !== legacy && row.expires_at > 0);
  assert.equal(current.length, 4);
  for (const row of current) {
    assert.match(row.bucket, /^[a-f0-9]{64}$/);
    assert.equal(row.attempts, 1);
    assert.ok([Date.now() + minute, Date.now() + 15 * minute].includes(row.expires_at));
  }
});
