const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resolveLocale, localeCookie, localeFromRequest, displayUnit, displayTier, localizeEvent, displayContent, translate } = require('../lib/i18n.ts');
const { announcement, filterStations, defaults, stockLabel, beijing } = require('../lib/catalog.ts');
const { billTime, billPeriod } = require('../lib/billing.ts');
const { statementCsv } = require('../app/bills/statement.ts');
const { membersCsv } = require('../app/admin/members/member-list.ts');

const dayBoundary = '2026-12-31T16:03:00Z';

test('explicit language beats browser preference; unsupported, malformed and q=0 ranges are ignored', () => {
  assert.equal(resolveLocale('zh-CN', 'en-US'), 'zh-CN');
  assert.equal(resolveLocale('en', 'zh-CN'), 'en');
  assert.equal(resolveLocale('unknown', 'ja,zh-Hans-CN;q=0.4,EN-gb;q=0.8'), 'en');
  assert.equal(resolveLocale(null, 'zh-TW,en-US'), 'zh-CN');
  for (const header of [null, '', 'en;q=0,fr', 'en;q=9', 'english', 'fr-FR,*']) {
    assert.equal(resolveLocale(undefined, header), 'zh-CN');
  }
});

test('export request reads the exact preference cookie or falls back to Accept-Language', () => {
  const language = cookie => localeFromRequest(new Request('https://portal.example.com/bills/export', {
    headers: { cookie, 'accept-language': 'en-AU' },
  }));
  assert.equal(language(`${localeCookie}_other=zh-CN`), 'en');
  assert.equal(language(`id=1; ${localeCookie}=zh-CN; more=x`), 'zh-CN');
  assert.equal(language(`${localeCookie}=other`), 'en');
});

test('labels and search are bilingual while the selection keys and administrator data remain unchanged', () => {
  const station = { id: 'abc', name: '业务名称', collectionStatus: 'collecting', accountTags: [], platformTags: [],
    requirementText: '', modelTags: ['Star'], models: [], serviceTypes: ['distillation'],
    quotes: [{label:'统一价', amount:'2.0001', unitText:'积分'}] };
  const snapshot = JSON.stringify(station);
  assert.equal(filterStations([station], {...defaults, q:'distillation flat rate', tier:'统一价',unit:'积分'},[]).length,1);
  assert.match(announcement([station],{siteName:'跑付平台',introduction:'原文',cooperationText:''},'https://example.test','en'), /Paofu[\s\S]*原文[\s\S]*业务名称[\s\S]*Flat rate ¥2\.0001\/point/);
  assert.equal(JSON.stringify(station), snapshot);
  assert.equal(displayContent('客户公告', 'en'), '客户公告');
  assert.equal(displayUnit('constructor','en'),'constructor');
  assert.equal(displayTier('Ultra','en'),'Ultra');
  assert.equal(stockLabel({mode:'open',available:3},'en'),'3 left');
  assert.equal(translate('zh-CN','\u0000号咨询','Ask about opening an account'),'开号咨询');
});

test('localized rate event and bill times preserve the original quote, calendar and identifiers', () => {
  const event = { kind:'price', id:'price-1', stationName:'星云', before:'2.005', after:'2.01', unit:'刀', title:'原始标题' };
  const en = localizeEvent(Object.freeze(event),'en');
  assert.equal(en.id, event.id); assert.match(en.body,/2\.005\/USD.*2\.01\/USD/);
  assert.equal(localizeEvent(event,'zh-CN').title, '原始标题');
  assert.equal(localizeEvent({kind:'notice',title:'自定义',body:'原文'}, 'en').body,'原文');
  for (const locale of ['zh-CN','en']) {
    assert.match(beijing(dayBoundary,locale),/00:03/);
    assert.match(billTime(dayBoundary,locale),/2027/);
  }
  assert.equal(billPeriod({startDate:'2026-12-15',endDate:'2026-12-16'},'en'),'2026-12-15 to 2026-12-16');
});

test('both CSV exports retain BOM, escaped values and numeric snapshots in either language', () => {
  const bill = {id:'b1',stationName:'名称',startDate:'2026-01-01',endDate:'2026-01-02',quoteLabel:'统一价',unitText:'积分',
    amount:'2.5',rate:'6.7',usage:10,cnyFen:2500,usdt:'3.73',status:'verified',receipt:'=1',createdAt:dayBoundary,verifiedAt:null,paidAt:null};
  const row = {id:'m',name:'=name',telegram:null,filled:true,lastActiveAt:dayBoundary};
  assert.match(statementCsv([bill]),/^\uFEFF"账单号"/);
  assert.match(statementCsv([bill],'en'),/^\uFEFF"Bill ID"[\s\S]*"名称","Flat rate","point","2.5","6.7","10","25.00","3.73","Verified","'=1"/);
  assert.match(membersCsv([row]),/^\uFEFF"会员编号"/);
  assert.match(membersCsv([row],'en'),/^\uFEFF"Member ID"[\s\S]*"'=name"/);
});
