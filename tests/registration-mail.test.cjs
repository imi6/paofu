require("./register.cjs");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const { inspect } = require("node:util");

const smtp = {
  SMTP_HOST: "smtp.example.test", SMTP_FROM: "register@example.test",
  SMTP_USER: "fixture-user", SMTP_PASSWORD: "fixture-password",
};
const address = "member@example.test";
const code = "012345";

function assertPrivate(value) {
  const output = inspect(value, { depth: null });
  for (const secret of [address, code, smtp.SMTP_USER, smtp.SMTP_PASSWORD]) {
    assert.ok(!output.includes(secret), "Leaked registration or SMTP data");
  }
}

function fixture(t) {
  Object.assign(process.env, smtp);
  const logs = [];
  t.after(() => {
    for (const key of [...Object.keys(smtp), "SMTP_PORT", "SMTP_SECURE"]) delete process.env[key];
    assertPrivate(logs);
  });
  for (const key of ["log", "info", "debug", "warn", "error"]) {
    t.mock.method(console, key, (...args) => { logs.push(args); });
  }

  // Inject dependencies before evaluating the module; never load a real SMTP client.
  const sendMail = t.mock.fn(async () => ({ accepted: [address], rejected: [], response: "250 OK" }));
  const createTransport = t.mock.fn(() => ({ sendMail }));
  const filename = require.resolve("../lib/registration-mail.ts");
  const mail = new Module(filename);
  mail.require = name => {
    if (name === "server-only") return {};
    assert.equal(name, "nodemailer");
    return { createTransport };
  };
  require.extensions[".ts"](mail, filename);
  return { ...mail.exports, createTransport, sendMail };
}

for (const [port, secure, requireTLS] of [[587, false, true], [465, true, false], [2525, false, true]]) {
  test(`port ${port}: enforce TLS and send the code in the body only`, async t => {
    const { registrationMailReady, sendRegistrationCode, createTransport, sendMail } = fixture(t);
    if (port !== 587) process.env.SMTP_PORT = String(port); // Exercise the default port.
    assert.equal(registrationMailReady(), true);
    assert.equal(createTransport.mock.callCount(), 0);
    await assert.doesNotReject(sendRegistrationCode(address, code));
    assert.equal(createTransport.mock.callCount(), 1);
    const [options] = createTransport.mock.calls[0].arguments;
    assert.equal(options.host, smtp.SMTP_HOST);
    assert.equal(options.port, port);
    assert.equal(options.secure, secure);
    assert.equal(options.requireTLS, requireTLS);
    assert.equal(options.tls.rejectUnauthorized, true);
    assert.deepEqual(options.auth, { user: smtp.SMTP_USER, pass: smtp.SMTP_PASSWORD });
    assert.equal(sendMail.mock.callCount(), 1);
    const [{ from, to, text, ...headers }] = sendMail.mock.calls[0].arguments;
    assert.equal(from, smtp.SMTP_FROM);
    assert.equal(to, address);
    assert.ok(text.includes(code));
    assertPrivate(headers);
  });
}

test("missing SMTP settings, conflicting TLS modes and CRLF fail before transport creation", async t => {
  const { registrationMailReady, sendRegistrationCode, createTransport } = fixture(t);
  async function notConfigured(label) {
    assert.equal(registrationMailReady(), false, label);
    await assert.rejects(sendRegistrationCode(address, code), /not configured/, label);
  }
  for (const key of Object.keys(smtp)) {
    delete process.env[key];
    await notConfigured(key);
    process.env[key] = `${smtp[key]}\r\n`;
    await notConfigured(`${key} with CRLF`);
    process.env[key] = smtp[key];
  }
  const injected = `${address}\r\nBcc: other@example.test`;
  await assert.rejects(sendRegistrationCode(injected, code), /Invalid registration mail input/);
  await assert.rejects(sendRegistrationCode(address, `${code}\r\n`), /Invalid registration mail input/);
  process.env.SMTP_SECURE = "true";
  await notConfigured("implicit TLS on 587");
  Object.assign(process.env, { SMTP_PORT: "465", SMTP_SECURE: "false" });
  await notConfigured("disabled implicit TLS on 465");
  assert.equal(createTransport.mock.callCount(), 0);
});

test("transport errors, rejected recipients and negative replies expose only a generic failure", async t => {
  const { sendRegistrationCode, sendMail } = fixture(t);
  const details = `550 ${address} ${code} ${smtp.SMTP_USER} ${smtp.SMTP_PASSWORD}`;
  for (const send of [
    async () => { throw new Error(details); },
    async () => ({ rejected: [address] }),
    async () => ({ accepted: [] }),
    async () => ({ response: details }),
  ]) {
    sendMail.mock.mockImplementationOnce(send);
    await assert.rejects(sendRegistrationCode(address, code), error => {
      assert.equal(error.message, "Registration mail delivery failed.");
      assertPrivate(error);
      return true;
    });
  }
  assert.equal(sendMail.mock.callCount(), 4);
});
