const { test } = require("node:test");
const assert = require("node:assert/strict");
const { DataValidationError } = require("../lib/db.ts");
const { parseEmail, parseDomains, emailAllowed } = require("../lib/email-policy.ts");

test("parseEmail folds Gmail and Googlemail aliases but keeps the delivery address", () => {
  assert.deepEqual(parseEmail("  J.A.Ne+News@GoogleMail.COM  "), {
    address: "j.a.ne+news@googlemail.com", canonical: "jane@gmail.com", domain: "googlemail.com",
  });
  assert.equal(parseEmail("Ja.Ne+Other@GMAIL.com").canonical, "jane@gmail.com");
});

test("parseEmail removes plus tags but preserves dots on other hosts", () => {
  assert.equal(parseEmail("Ja.Ne+News+One@Example.COM").canonical, "ja.ne@example.com");
  assert.equal(parseEmail("ja.ne+tag@sub.gmail.com").canonical, "ja.ne@sub.gmail.com");
});

test("parseEmail rejects malformed addresses, controls and Unicode before normalization", () => {
  for (const raw of [
    null, "", "no-at", "@example.com", "a@@example.com", "a b@example.com", "a..b@example.com",
    ".a@example.com", "a+@example.com", "a@localhost", "a@-bad.com", "a@example.com\n", "\u212A@example.com",
  ]) assert.throws(() => parseEmail(raw), DataValidationError, JSON.stringify(raw));
});

test("parseEmail accepts 64 local and 254 total characters but not one more", () => {
  const local = "a".repeat(64);
  const label = "b".repeat(63);
  const address = `${local}@${label}.${label}.${"c".repeat(61)}`;
  assert.equal(parseEmail(address).address, address);
  assert.throws(() => parseEmail(`${local}a@example.com`), DataValidationError);
  assert.throws(() => parseEmail(`${address}c`), DataValidationError);
});

test("parseDomains handles mixed separators, optional @, case and duplicates", () => {
  assert.deepEqual(parseDomains(" ,；\n"), []);
  assert.deepEqual(parseDomains("@EXAMPLE.com，b.org;@example.com\nc.net；B.org"), ["example.com", "b.org", "c.net"]);
  for (const bad of ["*.example.com", "a..com", "a-.org", "a.c", `${"a".repeat(64)}.org`]) {
    assert.throws(() => parseDomains(`example.com,${bad}`), DataValidationError, bad);
  }
});

test("parseDomains limits unique domains, not tokens, to 100", () => {
  const domains = Array.from({ length: 100 }, (_, i) => `d${i}.test`);
  const list = domains.join(" ");
  assert.deepEqual(parseDomains(`${list} @D0.test`), domains);
  assert.throws(() => parseDomains(`${list} extra.test`), DataValidationError);
});

function allowed(domain, rules) {
  return emailAllowed(parseEmail(`user@${domain}`), {
    allowDomains: [], denyDomains: [], blockDisposable: false, ...rules,
  });
}

test("emailAllowed requires an exact allowed host and treats Googlemail as Gmail", () => {
  const rules = { allowDomains: ["Example.COM", "gmail.com"] };
  assert.equal(allowed("EXAMPLE.com", rules), true);
  assert.equal(allowed("googlemail.com", rules), true);
  assert.equal(allowed("gmail.com", { denyDomains: ["GoogleMail.com"] }), false);
  for (const host of ["sub.example.com", "notexample.com", "example.com.other.org"]) {
    assert.equal(allowed(host, rules), false, host);
  }
});

test("emailAllowed blocks whole denied suffixes even for explicitly allowed subdomains", () => {
  const rules = { denyDomains: ["Example.COM"] };
  assert.equal(allowed("example.com", rules), false);
  assert.equal(allowed("a.b.example.com", { ...rules, allowDomains: ["a.b.example.com"] }), false);
  assert.equal(allowed("notexample.com", rules), true);
  assert.equal(allowed("example.com.other.org", rules), true);
});

test("emailAllowed blocks Mailinator and its subdomains only when enabled", () => {
  const rules = { blockDisposable: true };
  assert.equal(allowed("Mailinator.COM", rules), false);
  assert.equal(allowed("inbox.mailinator.com", rules), false);
  assert.equal(allowed("notmailinator.com", rules), true);
  assert.equal(allowed("mailinator.com", { blockDisposable: false }), true);
});
