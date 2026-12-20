const { test } = require('node:test');
const assert = require('node:assert/strict');
const { groupTierQuotes } = require('../lib/quote-groups.ts');

const row = (unitText, amount, tier = 'Pro') => ({ tier, quote: { unitText, amount } });

test('only exact USD aliases share the calculator group', () => {
  const units = ['刀', '美元', '美金', '$', ' uSd ', 'USD'];
  const others = ['USDT', '100刀', 'USD/月', '$/次', '积分', '次', 'MB', 'Mb'];
  const rows = [...units, ...others].map(unit => row(unit, '1'));
  const groups = groupTierQuotes(rows, 'Pro');
  assert.deepEqual(groups.map(group => group.unit), ['USD', ...others]);
  assert.deepEqual(groups[0].offers, rows.slice(0, units.length));
});

test('sorts numerically inside each selected-tier group without reordering the input', () => {
  const rows = Object.freeze([
    row(' 次 ', '2'), row('刀', '30'), row('次', '10'), row('USD', '9'), row('次', '99', 'Ultra'),
  ]);
  assert.deepEqual(groupTierQuotes(rows, 'Pro'), [
    { unit: '次', offers: [rows[2], rows[0]] },
    { unit: 'USD', offers: [rows[1], rows[3]] },
  ]);
  assert.deepEqual(groupTierQuotes(rows, 'Missing'), []);
});
