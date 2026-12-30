'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validatePartnerApplication, PartnerApplicationError } = require('../lib/partner-applications.ts');

test('validates and normalizes partner application input', () => {
  const value = validatePartnerApplication({
    teamName: '  跑量团队  ',
    contactMethod: 'telegram',
    contactAccount: ' @team  ',
    tracks: ['claude', 'openai', 'claude'],
    details: '台子名称：示例\r\n底价：1.5\r\n',
  });
  assert.equal(value.teamName, '跑量团队');
  assert.equal(value.contactMethod, 'telegram');
  assert.equal(value.contactAccount, '@team');
  assert.deepEqual(value.tracks, ['claude', 'openai']);
  assert.equal(value.details, '台子名称：示例\n底价：1.5');
});

test('rejects missing and invalid partner application fields', () => {
  const base = {
    teamName: '团队', contactMethod: 'telegram', contactAccount: '@team',
    tracks: ['claude'], details: '详情',
  };
  assert.throws(() => validatePartnerApplication({ ...base, teamName: '   ' }), PartnerApplicationError);
  assert.throws(() => validatePartnerApplication({ ...base, contactMethod: 'fax' }), PartnerApplicationError);
  assert.throws(() => validatePartnerApplication({ ...base, contactAccount: '' }), PartnerApplicationError);
  assert.throws(() => validatePartnerApplication({ ...base, tracks: [] }), PartnerApplicationError);
  assert.throws(() => validatePartnerApplication({ ...base, tracks: ['unknown'] }), PartnerApplicationError);
  assert.throws(() => validatePartnerApplication({ ...base, details: 'x'.repeat(2001) }), PartnerApplicationError);
  assert.throws(() => validatePartnerApplication({ ...base, teamName: '<iframe src=//x.co>' }), PartnerApplicationError);
  assert.throws(() => validatePartnerApplication({ ...base, contactAccount: '<base href=//x.co>' }), PartnerApplicationError);
  assert.throws(() => validatePartnerApplication({ ...base, details: '<form action=//x.co>' }), PartnerApplicationError);
  try {
    validatePartnerApplication({ ...base, tracks: [] });
  } catch (error) {
    assert.equal(error.zh, '请至少选择一个主营赛道。');
    assert.equal(error.en, 'Select at least one track.');
  }
});
