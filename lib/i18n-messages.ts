// Only complete server messages are translated. Field names and user data are not messages.
const publishIssues = new Map([
  ["请填写号台名称。", "Enter a platform name."],
  ["请至少选择一种业务类型。", "Select at least one service type."],
  ["请至少选择一个模型标签。", "Select at least one model tag."],
  ["请确认当前收量状态。", "Confirm the current intake status."],
  ["请至少添加一条有效报价。", "Add at least one valid quote."],
  ["报价金额必须是大于0的数字，最多保留4位小数。", "The quote amount must be greater than 0 and have at most 4 decimal places."],
  ["请补齐每条报价的金额和单位。", "Enter an amount and a unit for each quote."],
  ["多条报价需要填写不重复的名称。", "Give each quote a unique name."],
  ["业务类型无效。", "Invalid service type."],
  ["收量状态无效。", "Invalid intake status."],
  ["发布状态无效。", "Invalid publication status."],
  ["报价数量无效。", "Invalid number of quotes."],
  ["排序值必须为0至100000之间的整数。", "The sort order must be an integer from 0 to 100000."],
  ["平台分组无效，请选择 Claude、Gemini、OpenAI、ChatGPT 或 GCP300。", "Invalid platform group. Select Claude, Gemini, OpenAI, ChatGPT, or GCP300."],
]);

const messages = new Map([
  // Forms, platforms and site settings
  ["这条记录已在其他页面更新，请刷新后再保存。", "This record was updated on another page. Refresh before saving."],
  ["表单不完整，请刷新后重试。", "The form is incomplete. Refresh the page and try again."],
  ["表单内容不完整，请刷新后重试。", "Some form fields are missing. Refresh the page and try again."],
  ["请刷新页面后重新提交完整表单。", "Refresh the page and resubmit the completed form."],
  ["请刷新页面后重新提交。", "Refresh the page and submit again."],
  ["操作无效，请刷新后重试。", "Invalid action. Refresh the page and try again."],
  ["保存失败，请刷新后重试。", "Could not save. Refresh the page and try again."],
  ["保存失败，请检查输入后重试。", "Could not save. Check your entries and try again."],
  ["保存失败，请稍后重试。", "Could not save. Try again later."],
  ["Cloudflare Site Key 格式无效。", "Invalid Cloudflare Site Key."],
  ["Turnstile 域名格式无效。", "Invalid Turnstile hostname."],
  ["Cloudflare Secret Key 格式无效。", "Invalid Cloudflare Secret Key."],
  ["启用 Turnstile 时，Site Key、Secret Key 和域名都要填写。", "Enter the Site Key, Secret Key and hostname to enable Turnstile."],
  ["Site Key 和 Secret Key 不能相同。", "The Site Key and Secret Key must be different."],
  ["管理员验证器密钥必须是 32 位 Base32 字符。", "The admin authenticator secret must be 32 Base32 characters."],
  ["验证器动态码无效，请确认密钥已导入验证器后重试。", "Invalid authenticator code. Confirm the secret is in your authenticator and try again."],
  ["当前验证器动态码无效，请确认后重试。", "Invalid current authenticator code. Check it and try again."],
  ["安全设置保存失败，请稍后重试。", "Could not save security settings. Try again later."],
  ["找不到这条号台记录。", "Platform record not found."],
  ["每个号台最多填写20个搜索别名。", "Enter up to 20 search aliases per platform."],
  ["请选择1至100条号台记录。", "Select 1 to 100 platforms."],
  ["批量操作只能应用于已发布号台，请刷新列表后重试。", "Bulk actions apply only to published platforms. Refresh the list and try again."],
  ["已归档号台无法上线或下线，请先恢复为草稿。", "Restore archived platforms to drafts before publishing or unpublishing them."],
  ["上线只适用于草稿号台，请刷新列表后重试。", "Only draft platforms can be published. Refresh the list and try again."],
  ["下线只适用于已发布号台，请刷新列表后重试。", "Only published platforms can be unpublished. Refresh the list and try again."],
  ["请选择1至100条号台记录删除。", "Select 1 to 100 platforms to delete."],
  ["有号台已不存在，请刷新列表后重试。", "One or more platforms no longer exist. Refresh the list and try again."],
  ["号台信息已失效，请刷新列表后重试。", "Platform details are out of date. Refresh the list and try again."],
  ["该号台当前无法恢复。", "This platform cannot be restored right now."],
  ["批量收量状态操作只适用于已发布号台。", "Bulk intake status changes apply only to published platforms."],
  ["请先勾选需要上线或下线的号台。", "Select the platforms to publish or unpublish first."],
  ["请选择上线或下线操作。", "Select Publish or Unpublish."],
  ["所选号台中没有可上线的草稿。", "None of the selected platforms are drafts that can be published."],
  ["所选号台中没有已发布记录可下线。", "None of the selected platforms are published."],
  ["请先勾选需要删除的号台。", "Select the platforms to delete first."],
  ["上线状态无效，请刷新列表后重试。", "Invalid publication status. Refresh the list and try again."],

  // Announcements, model catalog and exchange rates
  ["号台不存在，请刷新页面后重新选择。", "Platform not found. Refresh the page and select a platform again."],
  ["请填写有效的北京时间，或留空立即发布。", "Enter a valid Beijing time or leave it blank to publish immediately."],
  ["请填写公告标题。", "Enter an announcement title."],
  ["请填写公告内容。", "Enter the announcement text."],
  ["公告不存在或已经撤回，请刷新页面。", "The announcement was not found or has already been withdrawn. Refresh the page."],
  ["目录数据不完整，请刷新后重试。", "Catalog data is incomplete. Refresh the page and try again."],
  ["目录版本无效，请刷新页面。", "Invalid catalog version. Refresh the page."],
  ["每个号台最多填写100个模型。", "Each platform can have up to 100 models."],
  ["请填写接口格式。", "Enter an API format."],
  ["请填写参考汇率。", "Enter a reference exchange rate."],
  ["参考汇率必须是正数，最多保留6位小数。", "The reference exchange rate must be positive and have at most 6 decimal places."],

  // Seat inventory and claims
  ["号台无效。", "Invalid platform."],
  ["会员无效。", "Invalid member."],
  ["页码无效。", "Invalid page number."],
  ["编号列表过长，请分批录入。", "The list of seat codes is too long. Enter the codes in batches."],
  ["每次最多录入 500 个编号。", "Enter up to 500 seat codes at a time."],
  ["请选择有效的领取模式。", "Select a valid claim mode."],
  ["公开说明中请勿填写外站账号、密码或密钥。", "Do not include third-party account details, passwords, or keys in the public description."],
  ["号台不存在，请刷新后重试。", "Platform not found. Refresh the page and try again."],
  ["库存设置已变更，请刷新后重新核对。", "Inventory settings have changed. Refresh the page and review them again."],
  ["该号台不存在或尚未发布。", "This platform does not exist or has not been published yet."],
  ["该号台暂不开放领取。", "This platform is not accepting seat claims right now."],
  ["该号台暂无可领取的席位。", "No seats are available to claim on this platform right now."],
  ["登录信息有变化，请刷新页面并确认当前会员。", "Your sign-in details have changed. Refresh the page and check which member is signed in."],

  // Bills
  ["未知对账操作。", "Unknown bill reconciliation action."],
  ["用量须为非负数，整数最多 9 位，小数最多 4 位。", "Usage must be nonnegative, with up to 9 digits before the decimal point and 4 after it."],
  ["无法计算金额，请检查用量、单价和汇率。", "Could not calculate the amount. Check the usage, unit price, and exchange rate."],
  ["金额超出限额，请检查用量。", "The amount exceeds the limit. Check the usage."],
  ["请选择有效账期，结束日不得早于开始日。", "Select a valid billing period. The end date cannot be earlier than the start date."],
  ["成员不存在。", "Member not found."],
  ["号台分配、报价或汇率已变更，请刷新后重新选择。", "The platform assignment, quote, or exchange rate has changed. Refresh the page and select again."],
  ["该成员在此号台、报价下已有重叠账期，请核对原账单。", "This member already has an overlapping billing period for this platform and quote. Check the original bill."],
  ["待核账单不存在或已核定，请刷新。", "The pending bill was not found or has already been verified. Refresh the page."],
  ["账单已核定，请勿重复操作。", "This bill has already been verified. Do not verify it again."],
  ["请填写真实付款回执号，限单行 160 字以内。", "Enter the actual payment receipt number on one line, up to 160 characters."],
  ["账单不是已核待付状态，或该回执已登记。", "The bill is not verified and awaiting payment, or this receipt has already been recorded."],

  // Member sign-in and verification
  ["请从本站页面提交。", "Submit the request from a page on this site."],
  ["请求无效，请刷新页面重试。", "Invalid request. Refresh the page and try again."],
  ["请求内容过大。", "The request is too large."],
  ["本次登录已失效，请重新发起。", "This sign-in request has expired. Start again."],
  ["操作过于频繁，请在 15 分钟后重试。", "Too many attempts. Try again in 15 minutes."],
  ["本站尚未配置 Telegram，暂时无法使用 Telegram 登录。", "Telegram sign-in is unavailable because this site has not configured Telegram yet."],
  ["本站未开放本地会员注册和登录。", "Local member registration and sign-in are disabled on this site."],
  ["本地会员注册暂未开放。", "Local member registration is currently closed."],
  ["邮箱格式不正确。", "Enter a valid email address."],
  ["请填写邮箱地址。", "Enter your email address."],
  ["该邮箱后缀不允许注册。", "You cannot register with this email domain."],
  ["该邮箱已被使用，请直接登录。", "This email address is already in use. Sign in instead."],
  ["邮箱验证码无效或已过期，请重新获取。", "The email verification code is invalid or has expired. Request a new code."],
  ["验证码发送过于频繁，请稍后再试。", "Too many verification code requests. Try again later."],
  ["邮箱验证暂不可用，请稍后再试。", "Email verification is temporarily unavailable. Try again later."],
  ["当前无需邮箱验证码。", "No email verification code is required right now."],
  ["会员名须为 3–24 个汉字、字母、数字、下划线或短横线。", "Use 3–24 characters for your member name: Chinese characters, English letters, digits, underscores, or hyphens."],
  ["请使用 10–128 位本站专用密码。", "Use a password unique to this site with 10–128 characters."],
  ["请使用 15–128 位本站专用密码。", "Use a password unique to this site with 15–128 characters."],
  ["人机验证未通过，请重试。", "Security check failed. Try again."],
  ["动态验证码或恢复码不正确，请重试。", "Incorrect authenticator or recovery code. Try again."],
  ["会员名或密码不正确。", "Incorrect member name or password."],
  ["会员名、邮箱或密码不正确。", "Incorrect member name, email address, or password."],
  ["这个会员名已被使用，请换一个或直接登录。", "This member name is taken. Choose another one or sign in."],
  ["验证码错误次数过多，请重新发起登录。", "Too many incorrect verification codes. Start the sign-in process again."],
  ["验证码不正确，请核对私聊中的 8 位数字。", "Incorrect verification code. Check the 8 digits in your private chat."],

  // Cumulative metering
  ["该账期与计量区间重叠，请核对计量记录。", "This period overlaps a metered period. Check the meter history."],
  ["计量日不存在或尚未封账。", "The metering day does not exist or is still open."],
  ["该计量日已出账，请勿重复操作。", "A bill has already been issued for this metering day."],
  ["该计量日没有计费分段，无法出账。", "There are no usage segments to bill for this day."],
  ["当日累计用量或金额超出上限，请核对读数和单价。", "The daily usage or amount exceeds the limit. Check the reading and unit price."],
  ["累计读数异常，原价未变。请先到跑量管理核对。", "The reading needs review. The price is unchanged. Check Usage before continuing."],
  ["该号台正在计量，请先停表再下线、删除或更改报价名称和单位。", "Stop active meters before unpublishing, deleting or changing a quote name or unit."],
  ["请填写有效的当日累计量，最多 4 位小数。", "Enter a valid daily total with up to 4 decimal places."],
  ["该账号或报价已有计量记录，或与手工账期重叠。", "This account or quote is already metered or overlaps a manual billing period."],
  ["请选择已分配席位的会员和已发布的有效报价。", "Select a member with a seat and a valid published quote."],
  ["请核对上游字段、清零时区、令牌和报价单位。", "Check the provider field, reset time zone, token and quote unit."],
  ["计量记录不存在或已停表。", "This meter no longer exists or has been stopped."],
  ["账号标识仅允许字母、数字、下划线和短横线，最多 128 位。", "Use up to 128 letters, digits, underscores or hyphens for the account ID."],
  ["阶梯须按阈值递增，每行填写“阈值=单价”，最多 20 行。", "Enter up to 20 tiers in ascending order, one threshold=price per line."],
  ["未能获取初始累计量，未开始计量。", "Could not get a baseline reading. Metering has not started."],
  ["请填写核对依据，最多 300 字。", "Describe how you verified the reading in up to 300 characters."],
  ["核对终值不得低于最后可信读数。", "The confirmed final reading must not be lower than the last trusted reading."],

  // Payout details
  ["请填写币安 UID。", "Enter your Binance UID."],
  ["请填写币安用户名。", "Enter your Binance username."],
  ["币安用户名最多 64 个字符，不能包含空白或控制字符。", "Use up to 64 characters for the Binance username, without whitespace or control characters."],
  ["请先在个人中心绑定收款方式。", "Add a payout method in My Account first."],
  ["请选择收款方式。", "Choose a payout method."],
  ["请仅填写所选收款方式的资料。", "Only enter details for the selected payout method."],
  ["请填写欧易 ID。", "Enter your OKX ID."],
  ["欧易 ID 只能填写 1 至 20 位正整数。", "The OKX ID must be a positive integer with 1 to 20 digits."],
  ["欧易用户名最多 64 个字符，不能包含空白或控制字符。", "Use up to 64 characters for the OKX username, without whitespace or control characters."],
  ["请至少填写一个 BSC 或 Tron 收款地址。", "Enter at least one BSC or Tron payout address."],
  ["请先在个人中心绑定收款地址。", "Add a payout address in My Account first."],
  ["登录已失效或账号已切换，请重新登录后刷新页面。", "Your session expired or you switched accounts. Sign in again and refresh the page."],
  ["请仅提交表单中的收款信息。", "Submit only the payout details requested on the form."],
  ["币安 UID 只能填写 1 至 20 位正整数。", "The Binance UID must be a positive integer with 1 to 20 digits."],
  ["请填写图标图片网址。", "Enter an icon image URL."],
  ["图标网址不能超过 500 个字符。", "The icon URL must be 500 characters or fewer."],
  ["未能从该网址获取到有效图标，请确认网址指向 PNG / JPEG / WebP / ICO / SVG 图片且可公开访问。", "Could not fetch a valid icon from that URL. Check that it points to a publicly reachable PNG, JPEG, WebP, ICO or SVG image."],
  ["已从图标网址保存自定义图标。", "Custom icon saved from the URL."],
  ["请填写有效的 APIHub 账号。", "Enter a valid APIHub username."],
  ["请填写有效的 APIHub 密码。", "Enter a valid APIHub password."],
  ["APIHub 账号或密码不正确。", "The APIHub username or password is incorrect."],
  ["APIHub 登录成功，但该账号没有供应商权限。未结算刀数查询需要供应商账号，请确认输入的是供货后台账号。", "APIHub signed in, but this account does not have supplier access. Unsettled balances require an APIHub supplier account. Check that you entered the supplier account."],
  ["APIHub 登录成功，但当前账号没有读取供应商账单的权限。请确认使用的是供货账号。", "APIHub signed in, but this account cannot read supplier bills. Check that you used a supplier account."],
  ["暂时无法从 APIHub 获取数据，请稍后重试。", "Could not retrieve data from APIHub. Try again later."],
  ["APIHub 当前要求完成人机验证，请先在供应商查询页配置有效的验证 Cookie 后重试。", "APIHub requires human verification. Configure a valid verification cookie on the supplier lookup page and try again."],
  ["APIHub 返回的数据不完整，暂时无法确认未结算刀数。", "APIHub returned incomplete data. Unsettled knife USD cannot be confirmed right now."],
  ["APIHub 查询失败，请稍后重试。", "The APIHub query failed. Try again later."],
  ["请粘贴有效的 APIHub 验证 Cookie（_ok3_）。", "Paste a valid APIHub verification cookie (_ok3_)."],
  ["APIHub 验证 Cookie 保存失败，请稍后重试。", "Could not save the APIHub verification cookie. Try again later."],
  ["APIHub 数据已拉取，但保存到数据库失败，请稍后重试。", "APIHub data was fetched, but could not be saved to the database. Try again later."],
  ["请求来源无效，请刷新页面后重试。", "Invalid request origin. Refresh the page and try again."],
  ["后台登录状态已过期，请重新登录。", "Your admin session expired. Sign in again."],
  ["请求格式无效，请刷新页面后重试。", "Invalid request format. Refresh the page and try again."],
  ["表单内容无效，请刷新页面后重试。", "Invalid form data. Refresh the page and try again."],
  ["APIHub 账号密码保存失败，请稍后重试。", "Could not save APIHub credentials. Try again later."],
  ["还没有保存 APIHub 账号密码，请先填写并保存。", "No APIHub credentials are saved. Enter and save them first."],
  ["账号已录入或已绑定，本次更改未保存。", "The account is already in inventory or linked. No changes were saved."],
  ["该子账号已有绑定申请或绑定记录，暂时无法分配。", "This subaccount already has a pending or approved link and cannot be assigned right now."],
  ["请同时填写 APIHub 账号和密码，或使用已保存的账号。", "Enter both the APIHub username and password, or use the saved account."],
  ["请求操作无效。", "Invalid request action."],
  ["APIHub 账号密码已加密保存，之后可以留空直接查询。", "APIHub credentials were saved encrypted. Leave the fields empty for future queries."],
  ["已删除保存的 APIHub 账号密码。", "Saved APIHub credentials were deleted."],
  ["YesCaptcha Client Key 格式无效。", "The YesCaptcha Client Key format is invalid."],
  ["过盾代理格式无效，应为 http:// 或 socks5:// 公网代理地址。", "The solver proxy is invalid. Use a public http:// or socks5:// proxy address."],
  ["过盾代理只支持 http:// 或 socks5://。", "The solver proxy must use http:// or socks5://."],
  ["过盾代理必须是带端口的公网代理地址。", "The solver proxy must be a public address with a port."],
  ["带账号密码的代理请使用 http://，socks5:// 不支持认证。", "Use http:// for a proxy with credentials; socks5:// authentication is not supported."],
  ["请选择有效的 YesCaptcha 接口节点。", "Choose a valid YesCaptcha API node."],
  ["过盾配置保存失败，请稍后重试。", "Could not save the challenge settings. Try again later."],
  ["请填写有效的量序账号。", "Enter a valid Liangxu username."],
  ["请填写有效的量序密码。", "Enter a valid Liangxu password."],
  ["请先配置 YesCaptcha Client Key。", "Configure the YesCaptcha Client Key first."],
  ["YesCaptcha 密钥无效、已过期或被限制。", "The YesCaptcha key is invalid, expired, or restricted."],
  ["YesCaptcha 余额或额度不足。", "The YesCaptcha balance or quota is insufficient."],
  ["YesCaptcha 过盾代理不可用，请检查过盾配置或稍后重试。", "The YesCaptcha solver proxy is unavailable. Check the solver settings or try again later."],
  ["Cloudflare 过盾失败，请稍后重试或切换 YesCaptcha 接口节点。", "Cloudflare clearance failed. Try again later or switch the YesCaptcha API node."],
  ["Cloudflare 过盾超时，请重试。", "Cloudflare clearance timed out. Try again."],
  ["YesCaptcha 服务暂时不可用，请稍后重试。", "YesCaptcha is temporarily unavailable. Try again later."],
  ["YesCaptcha 返回的数据不完整，无法完成过盾。", "YesCaptcha returned incomplete data, so clearance could not be completed."],
  ["量序账号或密码不正确。", "The Liangxu username or password is incorrect."],
  ["过盾后仍被 Cloudflare 拦截，请稍后重试或切换 YesCaptcha 接口节点。", "Cloudflare still blocked the request after clearance. Try again later or switch the YesCaptcha API node."],
  ["暂时无法从量序获取数据，请稍后重试。", "Could not retrieve data from Liangxu. Try again later."],
  ["量序返回的数据不完整，暂时无法确认未结算刀数。", "Liangxu returned incomplete data. Unsettled knife USD cannot be confirmed right now."],
  ["服务器缺少量序查询组件，请联系管理员。", "The server is missing the Liangxu query component. Contact the administrator."],
  ["量序账单字段格式无法识别，暂时无法确认未结算刀数。", "The Liangxu bill format could not be recognized. Unsettled knife USD cannot be confirmed right now."],
  ["量序查询失败，请稍后重试。", "The Liangxu query failed. Try again later."],
  ["BSC 地址应为 0x 开头的 42 位非零地址。", "Enter a nonzero 42-character BSC address starting with 0x."],
  ["Tron 地址校验失败，请核对以 T 开头的 34 位地址。", "Invalid Tron address. Check that it has 34 characters and starts with T."],
  ["收款信息已在其他页面更新，请刷新后再修改。", "Your payout details were updated on another page. Refresh before editing."],
  ["收款信息已保存。", "Payout details saved."],
  ["收款信息已清空。", "Payout details cleared."],
  ["暂时无法保存收款信息，请稍后重试。", "Could not save your payout details. Try again later."],
]);

const fields = new Map([
  ["名称", "Name"], ["访问网址", "Website URL"], ["平台分组", "Platform group"],
  ["搜索别名", "Search alias"],
  ["业务类型", "Service type"], ["模型标签", "Model tag"], ["模型说明", "Model description"],
  ["号型标签", "Account type tag"], ["套餐", "Plan"], ["公开备注", "Public note"],
  ["内部备注", "Internal note"], ["原始材料", "Source material"],
  ["报价金额", "Quote amount"], ["报价单位", "Quote unit"], ["报价名称", "Quote name"], ["报价说明", "Quote description"],
  ["站点名称", "Site name"], ["站点介绍", "Site introduction"], ["公告", "Announcement"],
  ["合作说明", "Cooperation details"], ["频道链接", "Channel URL"], ["联系链接", "Contact URL"], ["站点链接", "Site URL"],
  ["公告标题", "Announcement title"], ["公告内容", "Announcement text"], ["接口格式", "API format"],
  ["参考汇率", "Reference exchange rate"], ["公开说明", "Public description"],
]);

function fieldError(message: string): string | undefined {
  const match = /^(.+?)(格式无效|不能超过 ?(\d+) ?个字符|必须是有效的HTTP或HTTPS链接)。$/.exec(message);
  if (!match) return;
  const field = fields.get(match[1]);
  if (!field) return;
  if (match[3]) return `${field} cannot exceed ${match[3]} characters.`;
  if (match[2] === "格式无效") return `${field} has an invalid format.`;
  return `${field} must be a valid HTTP or HTTPS URL.`;
}

function qrLabel(channel: string): string {
  return channel === "支付宝" ? "Alipay" : "WeChat Pay";
}

const templates: [RegExp, (...values: string[]) => string][] = [
  [/^第 (\d+) 行不是有效的本站席位编号，请勿填写账号、密码或密钥。$/,
    (line) => `Line ${line}: Invalid seat code for this site. Do not enter account details, passwords, or keys.`],
  [/^第 (\d+) 个编号重复或已录入，本次更改未保存。$/,
    (index) => `Seat code ${index} is a duplicate or has already been entered. Changes were not saved.`],
  [/^请填写第(\d+)行的模型名称。$/, (row) => `Row ${row}: Enter a model name.`],
  [/^第(\d+)行的模型名称不能超过(\d+)个字符。$/, (row, limit) => `Row ${row}: The model name cannot exceed ${limit} characters.`],
  [/^第(\d+)行的模型名称重复，请合并接口格式。$/, (row) => `Row ${row}: Duplicate model name. Combine the API formats.`],
  [/^第(\d+)行最多填写(\d+)种接口格式。$/, (row, limit) => `Row ${row}: Enter up to ${limit} API formats.`],
  [/^请勿同时删除和替换(支付宝|微信)收款码。$/, (channel) => `You cannot remove and replace the ${qrLabel(channel)} payment QR code at the same time.`],
  [/^(支付宝|微信)收款码无效，请选用清晰、完整的 PNG 或 JPEG 图片。$/, (channel) => `Invalid ${qrLabel(channel)} payment QR code. Choose a clear, complete PNG or JPEG image.`],
  [/^(支付宝|微信)收款码不能超过 (\d+) KB。$/, (channel, limit) => `The ${qrLabel(channel)} payment QR code cannot exceed ${limit} KB.`],
  [/^请裁剪(支付宝|微信)收款码后再上传。$/, (channel) => `Crop the ${qrLabel(channel)} payment QR code before uploading it.`],
];

export function localizeMessage(message: string, locale: "zh-CN" | "en" = "zh-CN"): string {
  if (locale !== "en") return message;
  const translated = messages.get(message) ?? publishIssues.get(message) ?? fieldError(message);
  if (translated) return translated;

  // Bulk publishing prefixes a validation error with the original platform name, which may itself contain colons.
  const separator = message.lastIndexOf("：");
  if (separator !== -1) {
    const issue = message.slice(separator + 1);
    const detail = publishIssues.get(issue) ?? fieldError(issue);
    if (detail) return separator ? `${message.slice(0, separator)}: ${detail}` : detail;
  }

  for (const [pattern, render] of templates) {
    const match = pattern.exec(message);
    if (match) return render(...match.slice(1));
  }
  return message;
}
