export const partnerContactMethods = [
  { id: "telegram", zh: "Telegram", en: "Telegram" },
  { id: "wechat", zh: "微信", en: "WeChat" },
  { id: "qq", zh: "QQ", en: "QQ" },
  { id: "email", zh: "邮箱", en: "Email" },
  { id: "other", zh: "其他", en: "Other" },
] as const;

export const partnerTracks = [
  { id: "claude", zh: "Claude", en: "Claude" },
  { id: "openai", zh: "OpenAI", en: "OpenAI" },
  { id: "azgpt", zh: "AZGPT", en: "AZGPT" },
  { id: "gcp300", zh: "GCP300", en: "GCP300" },
  { id: "gemini-as", zh: "Gemini AS", en: "Gemini AS" },
  { id: "vt", zh: "VT", en: "VT" },
  { id: "copilot", zh: "Copilot", en: "Copilot" },
  { id: "other", zh: "其他", en: "Other" },
] as const;

export type PartnerContactMethod = (typeof partnerContactMethods)[number]["id"];
export type PartnerTrack = (typeof partnerTracks)[number]["id"];
