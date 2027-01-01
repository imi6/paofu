import "server-only";
import nodemailer from "nodemailer";

const domainLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const localPart = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+$/i;
const lineBreak = /[\r\n\u2028\u2029]/;

function isMailbox(value: string | undefined): value is string {
  if (typeof value !== "string" || value.length > 254) return false;
  const [local, domain, extra] = value.split("@");
  if (!local || local.length > 64 || !domain?.includes(".") || extra !== undefined) return false;
  return local.split(".").every(part => localPart.test(part)) &&
    domain.split(".").every(label => domainLabel.test(label));
}

function smtpConfig() {
  const host = process.env.SMTP_HOST;
  const portText = process.env.SMTP_PORT ?? "587";
  const port = Number(portText);
  const secure = port === 465;
  const secureSetting = process.env.SMTP_SECURE;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASSWORD;
  const from = process.env.SMTP_FROM;

  if (
    !host || /[\s/@?#]/.test(host) ||
    !/^\d{1,5}$/.test(portText) || port < 1 || port > 65535 ||
    (secureSetting !== undefined && secureSetting !== String(secure)) ||
    !user?.trim() || lineBreak.test(user) ||
    !pass?.trim() || lineBreak.test(pass) ||
    !isMailbox(from)
  ) return null;

  return {
    from,
    transport: {
      host, port, secure,
      requireTLS: !secure,
      tls: { rejectUnauthorized: true },
      auth: { user, pass },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
      disableFileAccess: true,
      disableUrlAccess: true,
    },
  };
}

export function registrationMailReady(): boolean {
  return smtpConfig() !== null;
}

async function deliverMail(address: string, code: string, subject: string, text: string): Promise<void> {
  const config = smtpConfig();
  if (!config) throw new Error("Registration mail is not configured.");
  if (!isMailbox(address) || typeof code !== "string" || !/^\d{6}$/.test(code)) {
    throw new Error("Invalid registration mail input.");
  }

  try {
    const info = await nodemailer.createTransport(config.transport).sendMail({
      from: config.from,
      to: address,
      subject,
      text,
    });
    if (
      !info.rejected?.length &&
      (info.accepted === undefined || info.accepted.length === 1) &&
      (info.response === undefined || /^2\d\d(?:[ -]|$)/.test(info.response))
    ) return;
  } catch {
    // SMTP errors and replies can contain private message or account data.
  }
  throw new Error("Registration mail delivery failed.");
}

export function sendRegistrationCode(address: string, code: string): Promise<void> {
  return deliverMail(
    address, code,
    "跑付注册验证码 / Registration verification code",
    `跑付注册验证码 / Registration verification code: ${code}\n\n` +
      "验证码在 10 分钟内有效，请勿与他人分享。\n" +
      "This code expires in 10 minutes. Do not share it with anyone.",
  );
}

export function sendPasswordResetCode(address: string, code: string): Promise<void> {
  return deliverMail(
    address, code,
    "跑付找回密码验证码 / Password reset code",
    `跑付找回密码验证码 / Password reset code: ${code}\n\n` +
      "验证码在 10 分钟内有效，请勿与他人分享。如非本人操作，请忽略此邮件。\n" +
      "This code expires in 10 minutes. Do not share it with anyone. If you did not request a reset, ignore this email.",
  );
}
