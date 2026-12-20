const { test } = require("node:test");
const assert = require("node:assert/strict");
const { recordSend, emailView } = require("../app/member-auth/email-progress.ts");

const empty = { emailProof: null, resendSeconds: 0 };

test("switching mailboxes restores each reference and elapsed countdown", () => {
  const a = recordSend([], "A@example.org", "first", 60, 0, 0);
  assert.deepEqual(emailView(a, "b@example.org", 1000), empty);
  const both = recordSend(a, "b@example.org", "second", 30, 10000, 10000);
  const restored = emailView(both, " a@EXAMPLE.org ", 20500);
  assert.equal(restored.emailProof.ref, "first");
  assert.equal(restored.resendSeconds, 40);
  assert.equal(emailView(both, "b@example.org", 20500).resendSeconds, 20);
  assert.equal(emailView(both, "b@example.org", 40000).emailProof.ref, "second");
});

test("aliases share cooldown and replacement but never share a proof", () => {
  for (const [address, alias] of [["a.b+tag@googlemail.com", "ab@gmail.com"], ["ab@example.org", "ab+tag@example.org"]]) {
    const first = recordSend([], address, "old", 60, 0, 0);
    assert.deepEqual(emailView(first, alias, 1000), { emailProof: null, resendSeconds: 59 });
    const next = recordSend(first, alias, "new", 60, 60000, 60000);
    assert.equal(emailView(next, address, 61000).emailProof, null);
    assert.equal(emailView(next, alias, 61000).emailProof.ref, "new");
  }
});

test("dots outside Gmail remain distinct and invalid input cannot recover progress", () => {
  const entries = recordSend([], "ak@example.org", "ref", 60, 0, 0);
  for (const input of ["a.k@example.org", "aK@example.org", "ak@example.org\n", "ak++x@example.org", ""]) {
    assert.deepEqual(emailView(entries, input, 1), empty);
  }
});

test("cooldown ends independently of reference expiry, including slow delivery", () => {
  const entries = recordSend([], "a@example.org", "ref", 60, 0, 5000);
  assert.equal(emailView(entries, "a@example.org", 64999).resendSeconds, 1);
  assert.equal(emailView(entries, "a@example.org", 65000).resendSeconds, 0);
  assert.equal(emailView(entries, "a@example.org", 599999).emailProof.ref, "ref");
  assert.deepEqual(emailView(entries, "a@example.org", 600000), empty);
});
