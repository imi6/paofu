// Public slot names are also the allowlist for stored artwork and image requests.
function group<K extends string>(zh: string, en: string, items: [K, string, string][]) {
  return { zh, en, items: items.map(([key, zh, en]) => ({ key, zh, en })) };
}

const groups = [
  group("站点标识", "Site identity", [
    ["favicon", "浏览器标签页", "Browser tab (favicon)"],
    ["brand", "站点与分享海报 Logo", "Site & poster logo"],
    ["admin-brand", "后台 Logo", "Admin logo"],
    ["language", "切换语言", "Language switch"],
  ]),
  group("前台导航", "Main navigation", [
    ["home", "行情首页", "Status"],
    ["grid", "号台大厅", "Platforms"],
    ["pulse", "价格记录", "Price history"],
    ["ticket", "自助领号", "Claim a seat"],
    ["user", "我的账号", "Account"],
    ["bill", "我的账单", "Bills"],
  ]),
  group("站内标签页", "Tabs", [
    ["tab-all", "大厅 · 全部", "Platforms · All"],
    ["tab-open", "大厅 · 有号可领", "Platforms · Available"],
    ["tab-followed", "大厅 · 已关注", "Platforms · Following"],
    ["tab-changes", "价格记录 · 调价动态", "Prices · Updates"],
    ["tab-prices", "价格记录 · 历史价格", "Prices · Historical prices"],
    ["tab-notice", "通知 · 公告", "Notifications · Notice"],
    ["tab-timeline", "通知 · 动态", "Notifications · Timeline"],
    ["tab-following", "通知 · 关注", "Notifications · Following"],
  ]),
  group("平台与状态", "Platforms & status", [
    ["platform-Claude", "Claude", "Claude"],
    ["platform-Gemini", "Gemini", "Gemini"],
    ["platform-OpenAI", "OpenAI", "OpenAI"],
    ["platform-ChatGPT", "ChatGPT", "ChatGPT"],
    ["platform-GCP300", "GCP300", "GCP300"],
    ["status-operational", "正常", "Operational"],
    ["status-degraded", "受限", "Degraded"],
    ["status-paused", "暂停", "Paused"],
    ["status-danger", "异常", "Outage"],
    ["status-unknown", "未知", "Unknown"],
  ]),
  group("常用操作", "Actions", [
    ["refresh", "刷新", "Refresh"],
    ["search", "搜索", "Search"],
    ["copy", "复制", "Copy"],
    ["check", "确认与选中", "Confirm & select"],
    ["compare", "对比", "Compare"],
    ["sort", "排序", "Sort"],
    ["filter", "筛选", "Filter"],
    ["upRight", "外部链接", "External link"],
    ["arrow", "前往", "Go to"],
    ["right", "下一项", "Next"],
    ["chevronDown", "下拉", "Dropdown"],
    ["close", "关闭", "Close"],
    ["plus", "添加", "Add"],
    ["star", "关注", "Follow"],
  ]),
  group("工具与提示", "Tools & information", [
    ["calendar", "日历", "Calendar"],
    ["clock", "时间", "Time"],
    ["calculator", "计算器", "Calculator"],
    ["info", "平台公告提示", "Site notice"],
    ["question", "新手引导", "Guide"],
    ["shield", "安全", "Security"],
    ["announce", "公告", "Announcement"],
    ["bell", "通知", "Notifications"],
    ["history", "历史记录", "History log"],
    ["poster", "分享海报", "Poster"],
    ["upload", "上传图标", "Upload icon"],
    ["download", "下载", "Download"],
    ["zoomIn", "放大", "Zoom in"],
    ["eye", "显示金额", "Show amount"],
    ["eyeOff", "隐藏金额", "Hide amount"],
    ["users", "社区数据", "Community"],
  ]),
  group("联系入口", "Contact shortcuts", [
    ["telegram", "TG 频道", "TG channel"],
    ["headset", "在线客服", "Live support"],
    ["chat", "联系咨询", "Contact"],
  ]),
  group("后台导航", "Admin navigation", [
    ["admin-stations", "号台管理", "Platforms"],
    ["admin-market", "行情配置", "Market settings"],
    ["admin-announcements", "公告管理", "Announcements"],
    ["admin-guides", "图文教程", "Tutorials"],
    ["admin-inventory", "号池管理", "Inventory"],
    ["admin-partners", "合作工单", "Partner tickets"],
    ["admin-members", "会员总表", "Members"],
    ["admin-withdrawals", "提现申请", "Withdrawals"],
    ["admin-openings", "账号绑定", "Account bindings"],
    ["admin-usage", "用量计量", "Usage meters"],
    ["admin-suppliers", "供应商账号查询", "Supplier account lookup"],
    ["admin-apihub", "APIHub 未结算刀数", "APIHub unsettled knife USD"],
    ["admin-bykey", "量序云未结算刀数", "Liangxu unsettled knife USD"],
    ["admin-billing", "账单核算", "Billing"],
    ["admin-telegram", "机器人", "Bot"],
    ["admin-settings", "站点设置", "Settings"],
    ["admin-changes", "修改记录", "Activity log"],
    ["admin-security", "安全事件", "Security events"],
    ["admin-logout", "退出登录", "Sign out"],
  ]),
];

export type IconKey = (typeof groups)[number]["items"][number]["key"];
export type IconMap = Partial<Record<IconKey, string>>;
export const ICON_GROUPS: readonly {
  zh: string;
  en: string;
  items: readonly { key: IconKey; zh: string; en: string }[];
}[] = groups;

const iconKeys = new Set<string>(ICON_GROUPS.flatMap(group => group.items.map(item => item.key)));

export function isIconKey(key: string): key is IconKey {
  return iconKeys.has(key);
}

export function iconUrl(key: IconKey, version: string) {
  return `/api/public/icons/${key}?v=${encodeURIComponent(version)}`;
}
