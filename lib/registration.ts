import "server-only";
import { DataValidationError } from "./db";
import { emailAllowed, parseEmail } from "./email-policy";
import { emailRegistered } from "./member-email";
import { issueRegistrationCode } from "./registration-codes";
import { registrationMailReady } from "./registration-mail";
import { admitEmailSend } from "./registration-rate";
import { getRegistrationPolicy } from "./registration-settings";
import { publicRegistration, type RegistrationPolicy } from "./registration-types";

export function registrationEmail(policy: RegistrationPolicy, raw = "") {
  const { registrationOpen, emailMode } = publicRegistration(policy);
  if (!registrationOpen) throw new DataValidationError("本地会员注册暂未开放。");
  if (!raw.trim()) {
    if (emailMode === "optional") return null;
    throw new DataValidationError("请填写邮箱地址。");
  }
  const email = parseEmail(raw);
  if (!emailAllowed(email, policy)) throw new DataValidationError("该邮箱后缀不允许注册。");
  return email;
}

export async function requestRegistrationCode(raw: string, ip: string) {
  const policy = await getRegistrationPolicy();
  const email = registrationEmail(policy, raw);
  if (!email || policy.emailMode !== "verified") {
    throw new DataValidationError("当前无需邮箱验证码。");
  }
  if (!registrationMailReady()) return { error: "邮箱验证暂不可用，请稍后再试。", status: 503 };
  if (!await admitEmailSend(ip, email.canonical)) {
    return { error: "验证码发送过于频繁，请稍后再试。", status: 429 };
  }
  if (await emailRegistered(email)) throw new DataValidationError("该邮箱已被使用，请直接登录。");
  const emailRef = await issueRegistrationCode(email);
  return { state: "emailSent", emailRef, retryAfter: 60 };
}
