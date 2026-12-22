export type YesCaptchaNode = "intl" | "cn";

export interface YesCaptchaConfig {
  clientKey: string;
  /** Public proxy used for YesCaptcha's CloudFlareTaskS3; YesCaptcha rejects the task without it. */
  proxy: string;
  node: YesCaptchaNode;
}

export class YesCaptchaConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "YesCaptchaConfigError";
  }
}

export function validateYesCaptchaClientKey(raw: string): string {
  const value = raw.trim();
  if (!value || value.length > 500 || !/^[\x21-\x7e]+$/.test(value)) {
    throw new YesCaptchaConfigError("YesCaptcha Client Key 格式无效。");
  }
  return value;
}

function privateHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost")) return true;
  if (host.includes(":") && (host === "::1" || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe8") || host.startsWith("fe9") || host.startsWith("fea") || host.startsWith("feb"))) return true;
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!ipv4) return false;
  const [a, b, c, d] = ipv4.slice(1).map(Number);
  if ([a, b, c, d].some(part => part > 255)) return true;
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 192 && b === 0 && c === 0) || (a === 198 && (b === 18 || b === 19));
}

/** YesCaptcha's CloudFlareTaskS3 requires a public proxy; blank input is rejected. */
export function validateYesCaptchaProxy(raw: string): string {
  const value = raw.trim();
  if (!value) {
    throw new YesCaptchaConfigError("请填写过盾代理：YesCaptcha 过盾必须使用公网 http:// 或 socks5:// 代理。");
  }
  if (value.length > 1000 || /[\s\p{Cc}]/u.test(value)) {
    throw new YesCaptchaConfigError("过盾代理格式无效，应为 http:// 或 socks5:// 公网代理地址。");
  }
  let url: URL;
  try { url = new URL(value); } catch { throw new YesCaptchaConfigError("过盾代理格式无效，应为 http:// 或 socks5:// 公网代理地址。"); }
  if (url.protocol !== "http:" && url.protocol !== "socks5:") {
    throw new YesCaptchaConfigError("过盾代理只支持 http:// 或 socks5://。");
  }
  if (!url.hostname || !url.port || url.hash || privateHost(url.hostname)) {
    throw new YesCaptchaConfigError("过盾代理必须是带端口的公网代理地址。");
  }
  if (url.protocol === "socks5:" && (url.username || url.password)) {
    throw new YesCaptchaConfigError("带账号密码的代理请使用 http://，socks5:// 不支持认证。");
  }
  return value;
}

export function validateYesCaptchaNode(raw: unknown): YesCaptchaNode {
  if (raw !== "intl" && raw !== "cn") throw new YesCaptchaConfigError("请选择有效的 YesCaptcha 接口节点。");
  return raw;
}

export function yesCaptchaBase(node: YesCaptchaNode): string {
  return node === "cn" ? "https://cn.yescaptcha.com" : "https://api.yescaptcha.com";
}
