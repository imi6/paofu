const test = require("node:test");
const assert = require("node:assert/strict");
const { ipNetwork } = require("../lib/honeypot.ts");

test("IPv4 与 IPv4 映射地址精确对应，不合并同网段其他地址", () => {
  const network = ipNetwork(" 192.0.2.1 ");
  assert.equal(network, "::ffff:c000:201");
  assert.equal(ipNetwork("::FFFF:192.0.2.1"), network);
  assert.equal(ipNetwork("::ffff:c000:0201"), network);
  assert.notEqual(ipNetwork("192.0.2.2"), network);
});

test("IPv6 只取 /64，兼容压缩、大小写与区域标识", () => {
  const network = ipNetwork("2001:0DB8:0:002A:1111:2222:3333:4444");
  assert.equal(network, "2001:db8:0:2a");
  assert.equal(ipNetwork("2001:db8:0:2a::1"), network);
  assert.notEqual(ipNetwork("2001:db8:0:2b::1"), network);
  assert.equal(ipNetwork("fe80::1%eth0"), "fe80:0:0:0");
  assert.equal(ipNetwork("::1"), "0:0:0:0");
});

test("无效地址统一返回 unknown", () => {
  for (const ip of ["", "unknown", "192.0.2.300", "127.0.0.1:80", "2001:db8:::1"]) {
    assert.equal(ipNetwork(ip), "unknown");
  }
});
