require("./register.cjs");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const sharp = require("sharp");
const { fetchIconUrl } = require("../lib/station-icons.ts");

const publicLookup = async () => ["93.184.216.34"];

async function png(background, width = 64, height = 64) {
  return sharp({ create: { width, height, channels: 4, background } }).png().toBuffer();
}

test("自定义图标网址抓取 PNG/JPEG/SVG 并统一裁剪为 256×256 PNG", async () => {
  const red = await png("red");
  const jpeg = await sharp(red).jpeg().toBuffer();
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="#2563eb"/></svg>');
  for (const [label, bytes, type] of [["png", red, "image/png"], ["jpeg", jpeg, "image/jpeg"], ["svg", svg, "image/svg+xml"]]) {
    const requested = [];
    const out = await fetchIconUrl("https://cdn.example.com/icon", {
      lookupImpl: publicLookup,
      fetchImpl: async (url) => {
        requested.push(String(url));
        return new Response(bytes, { status: 200, headers: { "content-type": type } });
      },
    });
    assert.ok(Buffer.isBuffer(out), label);
    const meta = await sharp(out).metadata();
    assert.equal(meta.format, "png", label);
    assert.equal(meta.width, 256, label);
    assert.equal(meta.height, 256, label);
    assert.deepEqual(requested, ["https://cdn.example.com/icon"], label);
  }
});

test("自定义图标网址拦截内网、非 HTTP(S)、重定向跳内网与 HTML 响应", async () => {
  let called = 0;
  const image = await png("blue");
  const fetchImpl = async (url) => {
    called++;
    if (String(url).startsWith("https://redir.example.com")) {
      return new Response("", { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data" } });
    }
    return new Response(image, { status: 200, headers: { "content-type": "image/png" } });
  };
  for (const bad of [
    "", "not a url", "file:///etc/passwd", "ftp://example.com/icon.png",
    "http://127.0.0.1/icon.png", "http://10.0.0.5/icon.png", "http://[::1]/icon.png",
    "https://user:pass@example.com/icon.png", "http://localhost/icon.png",
  ]) {
    assert.equal(await fetchIconUrl(bad, { lookupImpl: publicLookup, fetchImpl }), null, bad);
  }
  assert.equal(called, 0);

  assert.equal(await fetchIconUrl("https://redir.example.com/icon.png", {
    lookupImpl: async host => host === "redir.example.com" ? ["93.184.216.34"] : ["10.0.0.8"],
    fetchImpl,
  }), null);
  assert.equal(called, 1);

  assert.equal(await fetchIconUrl("https://site.example.com/page", {
    lookupImpl: publicLookup,
    fetchImpl: async () => new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } }),
  }), null);

  assert.equal(await fetchIconUrl("https://cdn.example.com/missing.png", {
    lookupImpl: publicLookup,
    fetchImpl: async () => new Response("", { status: 404 }),
  }), null);

  assert.equal(await fetchIconUrl("https://cdn.example.com/unsafe.svg", {
    lookupImpl: publicLookup,
    fetchImpl: async () => new Response('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', {
      status: 200, headers: { "content-type": "image/svg+xml" },
    }),
  }), null);
});
