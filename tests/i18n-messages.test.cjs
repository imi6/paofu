const test = require('node:test');
const assert = require('node:assert/strict');
const { localizeMessage } = require('../lib/i18n-messages.ts');

function check(message, expected) {
  assert.equal(localizeMessage(message), message);
  assert.equal(localizeMessage(message, 'zh-CN'), message);
  const english = localizeMessage(message, 'en');
  assert.match(english, expected, message);
  assert.doesNotMatch(english, /\p{Script=Han}/u, message);
  assert.equal(localizeMessage(english, 'en'), english);
}

test('translates platform, bill, seat and form messages', () => {
  check('这条记录已在其他页面更新，请刷新后再保存。', /refresh.*sav/i);
  check('请选择1至100条号台记录删除。', /1.*100 platforms.*delete/i);
  check('请先勾选需要上线或下线的号台。', /platforms.*publish.*unpublish/i);
  check('保存失败，请检查输入后重试。', /save.*check/i);
  check('该号台暂无可领取的席位。', /seats.*platform/i);
  check('该成员在此号台、报价下已有重叠账期，请核对原账单。', /overlap.*platform.*bill/i);
  check('请填写真实付款回执号，限单行 160 字以内。', /receipt.*160/i);
  check('请填写有效的北京时间，或留空立即发布。', /Beijing time.*immediately/i);
});

test('translates member login errors, hints and payout success messages', () => {
  check('请从本站页面提交。', /this site/i);
  check('请求无效，请刷新页面重试。', /invalid request/i);
  check('会员名或密码不正确。', /member name or password/i);
  check('操作过于频繁，请在 15 分钟后重试。', /15 minutes/i);
  check('本站尚未配置 Telegram，暂时无法使用 Telegram 登录。', /Telegram/);
  check('验证码不正确，请核对私聊中的 8 位数字。', /8 digits.*private/i);
  check('登录信息有变化，请刷新页面并确认当前会员。', /refresh.*member/i);
  check('收款信息已保存。', /payout details saved/i);
  check('收款信息已清空。', /payout details cleared/i);
});

test('preserves field names in translation and numeric limits', () => {
  check('模型标签格式无效。', /model tag.*format/i);
  check('站点名称不能超过40个字符。', /site name.*40 characters/i);
  check('报价说明不能超过200个字符。', /quote description.*200 characters/i);
  check('公开说明不能超过 200 个字符。', /public description.*200 characters/i);
  check('联系链接必须是有效的HTTP或HTTPS链接。', /contact.*HTTP or HTTPS/iu);
  check('请填写公告内容。', /announcement/i);
  check('参考汇率不能超过32个字符。', /exchange rate.*32/i);
});

test('distinguishes inventory line numbers, code positions and catalog rows', () => {
  check('第 17 行不是有效的本站席位编号，请勿填写账号、密码或密钥。', /line 17.*seat.*passwords.*keys/i);
  check('第 52 个编号重复或已录入，本次更改未保存。', /52.*duplicate.*not saved/i);
  check('请填写第21行的模型名称。', /row 21.*model name/i);
  check('第7行的模型名称不能超过100个字符。', /row 7.*model name.*100 characters/i);
  check('第12行的模型名称重复，请合并接口格式。', /row 12.*duplicate.*API formats/i);
  check('第3行最多填写20种接口格式。', /row 3.*20 API formats/i);
});

test('translates QR messages for both payment channels', () => {
  check('微信收款码不能超过 400 KB。', /WeChat.*400 KB/);
  check('支付宝收款码不能超过 256 KB。', /Alipay.*256 KB/);
  check('支付宝收款码无效，请选用清晰、完整的 PNG 或 JPEG 图片。', /Alipay.*PNG.*JPEG/);
  check('请裁剪微信收款码后再上传。', /crop.*WeChat/i);
  check('请勿同时删除和替换支付宝收款码。', /remove.*replace.*Alipay/i);
});

test('bulk publication preserves user-supplied platform names verbatim', () => {
  const name = '号台：用户 A/$1：VIP';
  for (const issue of ['请确认当前收量状态。', '公开备注不能超过500个字符。']) {
    const original = `${name}：${issue}`;
    assert.equal(localizeMessage(original, 'zh-CN'), original);
    assert.equal(localizeMessage(original, 'en'), `${name}: ${localizeMessage(issue, 'en')}`);
  }
});

test('leaves unknown text, data, partial matches and protocol values untouched', () => {
  for (const value of [
    '', 'constructor', '__proto__', 'toString', 'locked', 'invalid', 'done', 'Already in English.',
    '号台1', '模型标签', '自定义字段格式无效。', '未登记不能超过40个字符。', '请填写自定义备注。',
    '公告：收款信息已保存。', ' 保存失败，请稍后重试。', '第2行的模型名称重复，请合并接口格式。附注',
    '我的收款码不能超过 400 KB。', '用户文本：未知问题。', '  用户输入\n保留空白  ',
  ]) {
    assert.equal(localizeMessage(value, 'en'), value);
  }
});
