'use strict';
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { resetDatabase } = require('./mysql-fixture.cjs');
const { deleteStations, duplicateStation, getAdminStations, getPublicStation, getPublicStations, saveStation } = require('../lib/db.ts');
const { normalizeFetchedIcon } = require('../lib/icon-image.ts');
const {
  extractIconCandidates,
  fetchWebsiteIcon,
  isPublicIp,
  readStationIcon,
  syncStationAutoIcon,
  writeStationIcon,
} = require('../lib/station-icons.ts');

beforeEach(resetDatabase);

function png(background, width = 64, height = 64) {
  return sharp({ create: { width, height, channels: 4, background } }).png().toBuffer();
}

// Build a minimal valid 32-bit BGRA BMP-encoded .ico file (16x16 solid color).
function makeBmpIco(r, g, b, a = 255) {
  const width = 16, height = 16;
  const headerSize = 40;
  const xorSize = width * height * 4;
  const andStride = Math.ceil(width / 32) * 4;
  const andSize = andStride * height;
  const dib = Buffer.alloc(headerSize + xorSize + andSize);
  dib.writeUInt32LE(headerSize, 0);
  dib.writeInt32LE(width, 4);
  dib.writeInt32LE(height * 2, 8);
  dib.writeUInt16LE(1, 12);
  dib.writeUInt16LE(32, 14);
  dib.writeUInt32LE(0, 16);
  for (let i = 0; i < width * height; i++) {
    const off = headerSize + i * 4;
    dib[off] = b;
    dib[off + 1] = g;
    dib[off + 2] = r;
    dib[off + 3] = a;
  }
  const ico = Buffer.alloc(6 + 16 + dib.length);
  ico.writeUInt16LE(0, 0);
  ico.writeUInt16LE(1, 2);
  ico.writeUInt16LE(1, 4);
  ico[6] = width;
  ico[7] = height;
  ico.writeUInt16LE(1, 10);
  ico.writeUInt16LE(32, 12);
  ico.writeUInt32LE(dib.length, 14);
  ico.writeUInt32LE(22, 18);
  dib.copy(ico, 22);
  return ico;
}

function makePngIco(pngBytes) {
  const ico = Buffer.alloc(6 + 16 + pngBytes.length);
  ico.writeUInt16LE(0, 0);
  ico.writeUInt16LE(1, 2);
  ico.writeUInt16LE(1, 4);
  ico[6] = 64;
  ico[7] = 64;
  ico.writeUInt16LE(1, 10);
  ico.writeUInt16LE(32, 12);
  ico.writeUInt32LE(pngBytes.length, 14);
  ico.writeUInt32LE(22, 18);
  pngBytes.copy(ico, 22);
  return ico;
}

const createStation = (name, overrides = {}) => saveStation({
  name,
  serviceTypes: ['coding'],
  modelTags: ['Gemini'],
  modelDescription: '',
  accountTags: [],
  requirementText: '',
  collectionStatus: 'collecting',
  publicationStatus: 'published',
  internalNote: '',
  sourceText: '',
  publicNote: '',
  websiteUrl: 'https://station.example.com',
  platformTags: ['Gemini'],
  isPinned: false,
  sortOrder: 0,
  quotes: [{ amount: '1.80' }],
  ...overrides,
}, 'test');

test('normalizeFetchedIcon 支持 PNG、JPEG、SVG、PNG-ICO 和 32 位 BMP-ICO，并拒绝不安全 SVG', async () => {
  const redPng = await png('red', 48, 48);
  const jpeg = await sharp(redPng).jpeg().toBuffer();
  const bmpIco = makeBmpIco(16, 185, 129, 255);
  const pngIco = makePngIco(redPng);
  const safeSvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="#2563eb"/></svg>');

  for (const [label, buf, type] of [
    ['png', redPng, 'image/png'],
    ['jpeg', jpeg, 'image/jpeg'],
    ['bmp-ico', bmpIco, 'image/x-icon'],
    ['png-ico', pngIco, 'image/x-icon'],
    ['svg', safeSvg, 'image/svg+xml'],
  ]) {
    const out = await normalizeFetchedIcon(buf, type);
    const meta = await sharp(out).metadata();
    assert.equal(meta.format, 'png', label);
    assert.equal(meta.width, 256, label);
    assert.equal(meta.height, 256, label);
  }

  for (const unsafe of [
    '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><image href="http://127.0.0.1/x.png"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><rect width="10" height="10"/></svg>',
  ]) {
    await assert.rejects(normalizeFetchedIcon(Buffer.from(unsafe), 'image/svg+xml'));
  }
});

test('extractIconCandidates 按清晰度排序并保留兜底路径，isPublicIp 拦截内网与回环地址', () => {
  const html = `<!doctype html><html><head>
    <link rel="shortcut icon" href="/favicon.ico">
    <link rel="icon" type="image/png" sizes="32x32" href="/img/icon-32.png?a=1&amp;b=2">
    <link rel="apple-touch-icon" sizes="180x180" href="/apple-icon.png">
    <link rel="icon" type="image/svg+xml" href="/logo.svg">
  </head></html>`;
  const candidates = extractIconCandidates(html, 'https://demo.example.com/sub/page');
  assert.equal(candidates[0], 'https://demo.example.com/apple-icon.png');
  assert.equal(candidates[1], 'https://demo.example.com/logo.svg');
  assert.ok(candidates.includes('https://demo.example.com/img/icon-32.png?a=1&b=2'));
  assert.ok(candidates.includes('https://demo.example.com/favicon.ico'));

  for (const blocked of ['127.0.0.1', '10.0.0.5', '172.16.1.1', '192.168.1.10', '169.254.169.254', '100.64.0.1', '::1', 'fe80::1', 'fc00::1', '::ffff:127.0.0.1', '0:0:0:0:0:ffff:7f00:1', '0:0:0:0:0:ffff:a9fe:a9fe']) {
    assert.equal(isPublicIp(blocked), false, blocked);
  }
  for (const allowed of ['8.8.8.8', '1.1.1.1', '93.184.216.34', '2606:2800:220:1::1']) {
    assert.equal(isPublicIp(allowed), true, allowed);
  }
});

test('fetchWebsiteIcon 自动解析 HTML 图标、回退 favicon.ico，且严格拦截 SSRF 与重定向跳内网', async () => {
  const greenIco = makeBmpIco(16, 185, 129);
  const bluePng = await png('blue', 64, 64);
  const publicLookup = async () => ['93.184.216.34'];

  // 1) HTML discovery
  const fromHtml = await fetchWebsiteIcon('https://site-a.example.com', {
    lookupImpl: publicLookup,
    fetchImpl: async (url) => {
      if (String(url) === 'https://site-a.example.com/') {
        return new Response('<head><link rel="icon" type="image/png" href="/brand.png"></head>', {
          status: 200, headers: { 'content-type': 'text/html' },
        });
      }
      if (String(url) === 'https://site-a.example.com/brand.png') {
        return new Response(bluePng, { status: 200, headers: { 'content-type': 'image/png' } });
      }
      return new Response('', { status: 404 });
    },
  });
  assert.ok(Buffer.isBuffer(fromHtml));
  assert.equal((await sharp(fromHtml).metadata()).width, 256);

  // 2) Homepage 403 -> fallback to /favicon.ico
  const fromFallback = await fetchWebsiteIcon('https://site-b.example.com', {
    lookupImpl: publicLookup,
    fetchImpl: async (url) => {
      if (String(url) === 'https://site-b.example.com/favicon.ico') {
        return new Response(greenIco, { status: 200, headers: { 'content-type': 'image/x-icon' } });
      }
      return new Response('', { status: 403 });
    },
  });
  assert.ok(Buffer.isBuffer(fromFallback));

  // 3) SSRF blocked: localhost, private IP DNS, and redirect to private IP
  let called = 0;
  const blockedLocal = await fetchWebsiteIcon('http://127.0.0.1:8080', {
    lookupImpl: publicLookup,
    fetchImpl: async () => { called++; return new Response(bluePng, { status: 200 }); },
  });
  assert.equal(blockedLocal, null);
  assert.equal(called, 0);

  const blockedRedirect = await fetchWebsiteIcon('https://redir.example.com', {
    lookupImpl: async host => host === 'redir.example.com' ? ['93.184.216.34'] : ['10.0.0.8'],
    fetchImpl: async (url) => {
      if (String(url).startsWith('https://redir.example.com')) {
        return new Response('', { status: 302, headers: { location: 'http://internal.corp/favicon.ico' } });
      }
      called++;
      return new Response(bluePng, { status: 200 });
    },
  });
  assert.equal(blockedRedirect, null);
  assert.equal(called, 0);
});

test('号台图标支持自动抓取、自定义优先不被覆盖、复制继承、删除级联与公开路由鉴权', async () => {
  const redPng = await png('red', 64, 64);
  const bluePng = await png('blue', 64, 64);
  const publicLookup = async () => ['93.184.216.34'];
  const mockFetch = (bytes) => async (url) => String(url).endsWith('/favicon.png')
    ? new Response(bytes, { status: 200, headers: { 'content-type': 'image/png' } })
    : new Response('', { status: 404 });

  const st = await createStation('Gemini-Never', { websiteUrl: 'https://never.example.com' });
  const autoRes = await syncStationAutoIcon(st.id, st.websiteUrl, {
    deps: { lookupImpl: publicLookup, fetchImpl: mockFetch(bluePng) },
  });
  assert.equal(autoRes.status, 'updated');
  assert.ok(autoRes.url?.startsWith(`/api/public/station-icons/${encodeURIComponent(st.id)}?v=`));

  const pub = await getPublicStation(st.id);
  assert.equal(pub?.iconUrl, autoRes.url);
  assert.equal((await getAdminStations())[0].iconSource, 'auto');

  // Public route returns PNG for published station and 404 for wrong version
  const { GET } = require('../app/api/public/station-icons/[id]/route.ts');
  const okRes = await GET(new Request('http://localhost' + autoRes.url), { params: Promise.resolve({ id: st.id }) });
  assert.equal(okRes.status, 200);
  assert.match(okRes.headers.get('content-type'), /^image\/png/i);
  const staleRes = await GET(new Request(`http://localhost/api/public/station-icons/${st.id}?v=deadbeef`), {
    params: Promise.resolve({ id: st.id }),
  });
  assert.equal(staleRes.status, 404);

  // Custom upload overrides auto icon and is NOT overwritten by later auto-sync
  const customUrl = await writeStationIcon(st.id, redPng, 'custom', '', 'admin');
  assert.notEqual(customUrl, autoRes.url);
  const kept = await syncStationAutoIcon(st.id, 'https://changed.example.com', {
    deps: { lookupImpl: publicLookup, fetchImpl: mockFetch(bluePng) },
  });
  assert.equal(kept.status, 'kept');
  assert.equal(kept.url, customUrl);
  assert.equal((await getAdminStations())[0].iconSource, 'custom');
  assert.equal((await getAdminStations())[0].iconSourceUrl, null);

  // Custom URL icons store the explicit image URL as their source and still override auto-fetch
  const urlIcon = await writeStationIcon(st.id, bluePng, 'custom', 'https://cdn.example.com/icon.png', 'admin');
  assert.notEqual(urlIcon, customUrl);
  const urlStation = (await getAdminStations())[0];
  assert.equal(urlStation.iconSource, 'custom');
  assert.equal(urlStation.iconSourceUrl, 'https://cdn.example.com/icon.png');
  assert.equal((await readStationIcon(st.id)).sourceUrl, 'https://cdn.example.com/icon.png');
  assert.equal((await syncStationAutoIcon(st.id, st.websiteUrl, {
    deps: { lookupImpl: publicLookup, fetchImpl: mockFetch(redPng) },
  })).url, urlIcon);

  // Duplicate copies icon; draft station icon is hidden from unauthenticated public GET
  const copy = await duplicateStation(st.id, 'admin');
  const copyRecord = await readStationIcon(copy.id);
  assert.ok(copyRecord && copyRecord.published === false);
  assert.equal(copyRecord.sourceUrl, 'https://cdn.example.com/icon.png');
  const draftRes = await GET(new Request(`http://localhost/api/public/station-icons/${copy.id}?v=${copyRecord.version}`), {
    params: Promise.resolve({ id: copy.id }),
  });
  assert.equal(draftRes.status, 404);

  // Deleting station cascades and deletes its icon row
  const latest = (await getAdminStations()).find(s => s.id === st.id);
  await deleteStations([st.id], { [st.id]: latest.version }, 'admin');
  assert.equal(await readStationIcon(st.id), null);
  assert.deepEqual(await getPublicStations(), []);
});
