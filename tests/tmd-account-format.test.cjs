"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { DataValidationError } = require("../lib/db.ts");
const { validateSeatUsername } = require("../lib/inventory.ts");

test("accepts TMD provider-issued e-mail shaped logins as seat usernames", () => {
  for (const username of ["1234-567-89@tmd.example", "tmd001", "user.name+tag@host.tld"]) {
    assert.doesNotThrow(() => validateSeatUsername(username), username);
  }
});

test("still rejects unsafe or malformed seat usernames", () => {
  for (const username of ["", "bad name", "a:b", "x".repeat(129), "sk-secret", "中文账号", "a\nb"]) {
    assert.throws(() => validateSeatUsername(username), DataValidationError, username);
  }
});
