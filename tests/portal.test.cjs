const { test } = require('node:test');
const assert = require('node:assert/strict');
const { saveStation, getStation, updatePublicationStatus } = require('../lib/db.ts');
const { claimSeat, saveInventory, getAssignments } = require('../lib/inventory.ts');
const { registeredSeatCount } = require('../lib/partner-stats.ts');
const { publishNotice, saveModelDirectory } = require('../lib/market-admin.ts');
const { getMarket } = require('../lib/market.ts');

test('从草稿发布到调价、领号、下架，公开快照只反映已发布数据', () => {
  assert.equal(getMarket().stations.length, 0);
  const draft = getStation('seed-1');
  const first = saveStation({...draft, name:'测试号台', internalNote:'private-note', sourceText:'private-source',
    publicationStatus:'published', collectionStatus:'collecting', quotes:[{label:'Pro', amount:'2.25',unitText:'刀'}]}, 'test');
  saveInventory({stationId:first.id,revision:0,mode:'open',message:'欢迎',codes:'TEST-101\nTEST-102'});
  saveModelDirectory(first.id,[{name:'Star',formats:['Chat']}],0);
  const notice = publishNotice(first.id,'测试公告','公告不能覆盖团队结算单价');
  const before = getMarket();
  assert.equal(before.stations[0].stock.available, 2);
  assert.equal(before.stations[0].models[0].name, 'Star');
  assert.equal(before.stations[0].quotes[0].amount, '2.25');
  assert.ok(before.events.some(e => e.id === notice && e.kind === 'notice'));
  assert.equal(registeredSeatCount(),2);
  const assigned = claimSeat('member-one', first.id);
  assert.equal(claimSeat('member-one',first.id).code,assigned.code);
  assert.equal(registeredSeatCount(),2);
  const saved = saveStation({...first, quotes:[{label:'Pro', amount:'2.4',unitText:'刀'}]}, 'test');
  const market = getMarket();
  const row = market.stations[0];
  assert.equal(row.stock.available,1);
  assert.equal(row.trends[row.quotes[0].id].at(-1).amount,2.4);
  assert.equal(market.events.filter(e=>e.kind==='price').length,1);
  assert.doesNotMatch(JSON.stringify(market), /private-note|private-source|member-one|TEST-101|TEST-102|internalNote|sourceText/);
  updatePublicationStatus([saved.id], 'draft', 'test', {[saved.id]:saved.version});
  assert.equal(registeredSeatCount(),0);
  assert.deepEqual(getMarket().stations,[]);
  assert.deepEqual(getMarket().events,[]);
  assert.equal(getAssignments('member-one').length,1);
});

test('首次发布、切换计价单位和重新上线均不沿用旧涨幅', () => {
  const source = getStation('seed-2');
  const at = (s, amount, unitText = '刀') => saveStation({...s, collectionStatus:'collecting',
    quotes:[{amount,unitText,label:'标准'}]}, 'test');
  const first = at({...at(source, '1.3'), publicationStatus:'published'}, '2.5');
  assert.equal(first.quotes[0].priceIncreased, false);
  const changed = at(first, '3.5');
  assert.equal(changed.quotes[0].priceIncreased, true);
  const otherUnit = at(changed,'4','积分');
  assert.equal(otherUnit.quotes[0].priceIncreased, false);
  updatePublicationStatus([first.id], 'draft', 'test');
  at(getStation(first.id),'5','积分');
  updatePublicationStatus([first.id], 'published', 'test');
  assert.equal(getStation(first.id).quotes[0].priceIncreased, false);
});
