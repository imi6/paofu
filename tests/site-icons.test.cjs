'use strict';
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { crc32 } = require('node:zlib');
const sharp = require('sharp');
const { resetDatabase } = require('./mysql-fixture.cjs');
const { VersionConflictError } = require('../lib/db.ts');
const { ICON_GROUPS, isIconKey } = require('../lib/icon-catalog.ts');
const { normalizeIcon } = require('../lib/icon-image.ts');
const { getIconMap, readSiteIcon, writeSiteIcon } = require('../lib/site-icons.ts');

beforeEach(resetDatabase);

test('图标分组和条目都有双语名称，键全局唯一且按目录精确匹配', () => {
  const keys = new Set();
  assert.ok(Array.isArray(ICON_GROUPS));
  for (const group of ICON_GROUPS) {
    assert.match(group.zh, /\S/);
    assert.match(group.en, /\S/);
    assert.ok(Array.isArray(group.items) && group.items.length > 0);
    for (const { key, zh, en } of group.items) {
      assert.match(zh, /\S/);
      assert.match(en, /\S/);
      assert.match(key, /\S/);
      assert.equal(keys.has(key), false, `重复键：${key}`);
      keys.add(key);
      assert.equal(isIconKey(key), true, key);
    }
  }
  for (const key of ['brand', 'favicon', 'home', 'status-operational', 'platform-Claude']) {
    assert.ok(keys.has(key), `缺少图标：${key}`);
  }
  for (const key of ['', ' brand', 'brand.png', 'platform-claude', 'status-unknown-test', '../home', 'constructor', '__proto__']) {
    assert.equal(isIconKey(key), false, key);
  }
});

function png(background, width = 256, height = 256) {
  return sharp({ create: { width, height, channels: 4, background } }).png().toBuffer();
}

function upload(bytes, type = 'image/png') {
  return new File([bytes], 'icon.png', { type });
}

test('不同尺寸的 PNG 规范为可解码的 256×256 PNG，保留图像内容', async () => {
  for (const [input, color] of [
    [await png('red', 48, 24), [255, 0, 0, 255]],
    [await png('blue', 360, 480), [0, 0, 255, 255]],
  ]) {
    const output = await normalizeIcon(upload(input));
    assert.ok(Buffer.isBuffer(output));
    assert.equal((await sharp(output).metadata()).format, 'png');
    const { data, info } = await sharp(output).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    assert.deepEqual([info.width, info.height], [256, 256]);
    const center = (128 * info.width + 128) * info.channels;
    assert.deepEqual([...data.subarray(center, center + 4)], color);
    assert.equal(data[3], 0, '非方形图片应当等比居中并以透明像素补齐边缘');
  }
});

// 在 IEND 前插入带正确 CRC 的 tEXt 块，保证边界两侧都是完整 PNG，而非靠损坏文件触发拒绝。
function sizedPng(image, size) {
  const chunk = Buffer.alloc(size - image.length, 0x61);
  chunk.writeUInt32BE(chunk.length - 12, 0);
  chunk.write('tEXtComment\0', 4, 'ascii');
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  return Buffer.concat([image.subarray(0, -12), chunk, image.subarray(-12)]);
}

test('PNG 上传上限含 512 KiB，多 1 字节即拒绝', async () => {
  const image = await png('blue');
  const limit = 512 * 1024;
  const output = await normalizeIcon(upload(sizedPng(image, limit)));
  assert.equal((await sharp(output).metadata()).format, 'png');
  await assert.rejects(normalizeIcon(upload(sizedPng(image, limit + 1))));
});

test('拒绝空文件、错误 MIME、伪装成 PNG 的其他格式及图像数据损坏的 PNG', async () => {
  const image = await png('red');
  const jpeg = await sharp(image).jpeg().toBuffer();
  const damaged = Buffer.from(image);
  damaged[damaged.indexOf('IDAT') + 4] = 0; // 保留 PNG 签名、尺寸及结束块，破坏压缩数据头。
  for (const [label, file] of [
    ['空文件', upload(Buffer.alloc(0))],
    ['超出像素上限', upload(await png('blue', 1025, 1025))],
    ['单边超出上限', upload(await png('blue', 1025, 16))],
    ['PNG 声明为 JPEG', upload(image, 'image/jpeg')],
    ['JPEG 冒充 PNG', upload(jpeg)],
    ['SVG 冒充 PNG', upload('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"/>')],
    ['截断的 PNG', upload(image.subarray(0, 20))],
    ['损坏的 IDAT', upload(damaged)],
  ]) await assert.rejects(normalizeIcon(file), `错误接受：${label}`);
});

function urlVersion(url) {
  assert.equal(typeof url, 'string');
  const parsed = new URL(url, 'https://example.test');
  assert.equal(parsed.origin, 'https://example.test');
  const version = parsed.searchParams.get('v');
  assert.ok(version?.trim(), '站内图标 URL 应带有非空版本号');
  return version;
}

async function checkIcons(expected) {
  const map = await getIconMap();
  assert.deepEqual(Object.keys(map).sort(), Object.keys(expected).sort());
  for (const [key, [url, bytes]] of Object.entries(expected)) {
    assert.equal(map[key], url);
    const stored = await readSiteIcon(key);
    assert.equal(stored?.version, urlVersion(url));
    assert.ok(Buffer.isBuffer(stored.png));
    assert.deepEqual(stored.png, bytes);
  }
}

test('图标映射只含站内版本 URL，按键读取原图；恢复默认不影响其他键且允许重新上传', async () => {
  await checkIcons({});
  assert.equal(await readSiteIcon('brand'), null);
  const red = await normalizeIcon(upload(await png('red', 64, 64)));
  const blue = await png('blue');
  const brand = await writeSiteIcon('brand', red, '', 'admin');
  const platform = await writeSiteIcon('platform-Claude', blue, '', 'admin');
  assert.notEqual(brand, platform);
  await checkIcons({ brand: [brand, red], 'platform-Claude': [platform, blue] });

  assert.equal(await writeSiteIcon('brand', null, brand, 'admin'), null);
  assert.equal(await readSiteIcon('brand'), null);
  await checkIcons({ 'platform-Claude': [platform, blue] });
  await assert.rejects(writeSiteIcon('brand', blue, brand, 'stale'), VersionConflictError);
  assert.equal(await readSiteIcon('brand'), null);
  const fresh = await writeSiteIcon('brand', blue, '', 'admin');
  await checkIcons({ brand: [fresh, blue], 'platform-Claude': [platform, blue] });
});

test('替换后版本变化，空版本和旧 URL 均不能覆盖或删除新图', async () => {
  const red = await png('red');
  const blue = await png('blue');
  const first = await writeSiteIcon('favicon', red, '', 'first');
  const current = await writeSiteIcon('favicon', blue, first, 'second');
  assert.notEqual(urlVersion(current), urlVersion(first));
  for (const expected of ['', first]) {
    await assert.rejects(writeSiteIcon('favicon', red, expected, 'stale'), VersionConflictError);
    await assert.rejects(writeSiteIcon('favicon', null, expected, 'stale'), VersionConflictError);
    await checkIcons({ favicon: [current, blue] });
  }
});

test('公开图标 GET 返回对应 PNG，替换和恢复默认后旧 URL 均返回 404', async () => {
  const { GET } = require('../app/api/public/icons/[key]/route.ts');
  const key = 'status-operational';
  const get = url => GET(new Request('http://localhost' + url), { params: Promise.resolve({ key }) });
  async function checkPng(url, bytes) {
    const response = await get(url);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^image\/png(?:\s*;|$)/i);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
  }

  const red = await png('red');
  const blue = await png('blue');
  const first = await writeSiteIcon(key, red, '', 'admin');
  await checkPng(first, red);
  const current = await writeSiteIcon(key, blue, first, 'admin');
  assert.equal((await get(first)).status, 404);
  await checkPng(current, blue);
  await writeSiteIcon(key, null, current, 'admin');
  assert.equal((await get(current)).status, 404);
});

test('同一键并发首次上传和并发替换都只能成功一次，URL 与图片对应同一胜者', async () => {
  let expected = '';
  for (const colors of [['red', 'blue'], ['green', 'yellow']]) {
    const images = await Promise.all(colors.map(color => png(color)));
    const results = await Promise.allSettled(images.map((image, i) => writeSiteIcon('home', image, expected, `admin-${i}`)));
    const failures = results.filter(result => result.status === 'rejected');
    assert.equal(failures.length, 1);
    assert.ok(failures[0].reason instanceof VersionConflictError);
    const winner = results.findIndex(result => result.status === 'fulfilled');
    const url = results[winner].value;
    assert.notEqual(url, expected);
    await checkIcons({ home: [url, images[winner]] });
    expected = url;
  }
});
