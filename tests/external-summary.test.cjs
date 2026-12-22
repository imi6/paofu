const { test } = require("node:test");
const assert = require("node:assert/strict");
const { maskExternalAccount, displaySummary, parseExternalSummary } = require("../lib/external-summary.ts");

const fields = {
  totalUsd: "-9007199254740993.0001",
  settledUsd: "-9007199254740993.0002",
  unsettledUsd: "0.0000",
  entryCount: 2,
  fetchedAt: "2024-02-29T12:34:56.789Z",
};
const raw = { ...fields, username: "abHiddenyz" };
const summary = { ...fields, provider: "apihub", masked: "ab***yz" };

test("masks whole Unicode graphemes at the four/five boundary", () => {
  for (const name of ["", "a", "abcd", "甲👩‍💻乙丙"]) assert.equal(maskExternalAccount(name), "***");
  assert.equal(maskExternalAccount("abcde"), "ab***de");
  const masked = "👩‍💻e\u0301***甲😀";
  assert.equal(displaySummary("bykey", { ...raw, username: "👩‍💻e\u0301中甲😀" }).masked, masked);
  assert.equal(displaySummary("bykey", { ...raw, username: "甲乙" }).masked, "***");
});

test("both paths retain only display fields and preserve independent four-place rounding", () => {
  const extra = { token: "private", password: "private", entries: [raw], toJSON: () => raw };
  for (const provider of ["apihub", "bykey", "119"]) {
    const expected = { ...summary, provider };
    const shown = displaySummary(provider, { ...raw, ...extra, provider: "other", masked: raw.username });
    const parsed = parseExternalSummary({ ...raw, ...expected, ...extra });
    for (const value of [shown, parsed]) {
      assert.deepEqual(value, expected);
      assert.deepEqual(JSON.parse(JSON.stringify(value)), expected);
    }
  }
});

test("rejects invalid records, providers, accounts and unmasked or malformed names", () => {
  for (const value of [undefined, null, 0, "", {}, [], Object.assign([], summary)]) {
    assert.throws(() => parseExternalSummary(value), TypeError);
  }
  for (const provider of [null, "APIHUB", "other", ["bykey"]]) {
    assert.throws(() => displaySummary(provider, raw), TypeError);
    assert.throws(() => parseExternalSummary({ ...summary, provider }), TypeError);
  }
  for (const username of [null, 123, "", " ", "ab***yz", "a".repeat(257), "a\ud800b"]) {
    assert.throws(() => displaySummary("bykey", { ...raw, username }), TypeError);
  }
  for (const masked of [raw.username, undefined, 123, "", "**", "a***bc", "abc***de", "ab****cd", "ab***c\n", "ab***cd" + "\u0301".repeat(64)]) {
    assert.throws(() => parseExternalSummary({ ...summary, masked }), TypeError);
  }
});

test("validates each amount, safe counts and actual UTC calendar times on both paths", () => {
  const badUsd = [null, 1, ["1.0000"], "1", "1.000", "1.00000", "+1.0000", "1e2.0000", " 1.0000", "1".repeat(60) + ".0000"];
  const invalid = {
    totalUsd: badUsd, settledUsd: badUsd, unsettledUsd: badUsd,
    entryCount: [-1, 1.5, "1", null, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1],
    fetchedAt: [0, null, "yesterday", "2024-02-29", "2023-02-29T00:00:00Z", "2024-01-01T24:00:00Z", fields.fetchedAt.repeat(10)],
  };
  for (const [key, values] of Object.entries(invalid)) {
    for (const value of values) {
      assert.throws(() => parseExternalSummary({ ...summary, [key]: value }), TypeError);
      assert.throws(() => displaySummary("apihub", { ...raw, [key]: value }), TypeError);
    }
  }
  for (const entryCount of [0, Number.MAX_SAFE_INTEGER]) {
    const valid = { ...summary, entryCount, fetchedAt: "2024-02-29T00:00:00Z" };
    assert.deepEqual(parseExternalSummary(valid), valid);
  }
});
