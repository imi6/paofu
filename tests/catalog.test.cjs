const { test } = require('node:test');
const assert = require('node:assert/strict');
const { defaults, filterStations, readFilters, announcement } = require('../lib/catalog.ts');
const { isValidAdminPath } = require('../lib/admin-path.ts');
const station = {
  id: 'a', name: '星辰', accountTags: ['Pro'], requirementText: '', modelTags: ['A'], platformTags: ['Gemini'],
  models: [{name:'Star-A', formats: ['Chat']}], serviceTypes: ['coding'], collectionStatus: 'paused',
  stock: {mode: 'open', available: 1}, quotes:[{label:'Pro', amount:'2.136', unitText:'刀'}, {label:'', amount:'3', unitText:'积分'}],
};
const filter = (f, ids = []) => filterStations([station], {...defaults,...f}, ids).length;

test('搜索跨模型、格式与套餐，同档位才允许单位组合', () => {
  assert.equal(filter({q:'  STAR-a chat ', tier:'统一价', unit:'积分'}),1);
  assert.equal(filter({tier:'Pro', unit:'积分'}),0);
  assert.equal(filter({type:'distillation',q:'Chat'}),0);
  assert.equal(filter({platform:'Gemini',account:'Pro',model:'Star-A'}),1);
});
test('库存与收量分开筛选，已关注按本站ID筛选', () => {
  assert.equal(filter({view:'open',status:'paused'}),1);
  assert.equal(filter({view:'followed'}),0);
  assert.equal(filter({view:'followed'},['a']),1);
  const result = readFilters(new URLSearchParams('q=star&view=missing&type=bad'));
  assert.deepEqual(result,{...defaults,q:'star'});
});
test('复制所有分档、计量单位和收量状态，不含后台材料', () => {
  const text = announcement([{...station,internalNote:'private-text'}],{siteName:'跑付'},'https://example.test/');
  assert.match(text,/暂停收量/); assert.match(text,/2\.136\/刀/); assert.match(text,/3\.00\/积分/);
  assert.match(text,/example.test\/stations\/a/); assert.doesNotMatch(text,/private-text/);
});
test('新增路由与自定义后台地址互斥', () => {
  for (const path of ['/me','/claim','/updates/example','/platforms','/partner','/bills','/tools']) assert.equal(isValidAdminPath(path),false);
  assert.equal(isValidAdminPath('/manage/console'),true);
});
