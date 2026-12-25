"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/components/i18n";
import type { PayoutMethod } from "@/lib/payout-method";
import styles from "./settlement-profile.module.css";

export type GuideKind = "binance-register" | "okx-register" | "binance-uid" | "okx-uid";

export function UsdtBadge() {
  return (
    <span className={styles.usdtPill} title="Tether USDT">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="11" fill="#26A17B" />
        <path
          d="M13.32 10.35V8.76h3.62V6.35H7.06v2.41h3.62v1.59c-2.95.14-5.17.73-5.17 1.44s2.22 1.3 5.17 1.44v5.15h2.64v-5.15c2.94-.14 5.16-.73 5.16-1.44s-2.22-1.3-5.16-1.44Zm-1.32 2.45c-2.66 0-4.53-.44-4.53-1.01 0-.48 1.5-.89 3.6-1v1.26h1.86v-1.26c2.1.11 3.59.52 3.59 1 0 .57-1.86 1.01-4.52 1.01Z"
          fill="#ffffff"
        />
      </svg>
      <span>USDT</span>
    </span>
  );
}

export function BinanceIcon({ size = 38 }: { size?: number }) {
  return (
    <span className={styles.brandTile} data-brand="binance" style={{ width: size, height: size }} aria-hidden="true">
      <svg width={Math.round(size * 0.6)} height={Math.round(size * 0.6)} viewBox="0 0 24 24" fill="none">
        <path
          d="M12 3.2 8.28 6.92l2.18 2.18L12 7.56l1.54 1.54 2.18-2.18L12 3.2ZM5.38 9.82 3.2 12l2.18 2.18L7.56 12 5.38 9.82Zm13.24 0L16.44 12l2.18 2.18L20.8 12l-2.18-2.18ZM12 9.82 9.82 12 12 14.18 14.18 12 12 9.82Zm-3.72 7.26L12 20.8l3.72-3.72-2.18-2.18L12 16.44l-1.54-1.54-2.18 2.18Z"
          fill="#F0B90B"
        />
      </svg>
    </span>
  );
}

export function OkxIcon({ size = 38 }: { size?: number }) {
  return (
    <span className={styles.brandTile} data-brand="okx" style={{ width: size, height: size }} aria-hidden="true">
      <svg width={Math.round(size * 0.56)} height={Math.round(size * 0.56)} viewBox="0 0 24 24" fill="none">
        <rect x="3" y="3" width="6" height="6" rx="1.1" fill="#ffffff" />
        <rect x="15" y="3" width="6" height="6" rx="1.1" fill="#ffffff" />
        <rect x="9" y="9" width="6" height="6" rx="1.1" fill="#ffffff" />
        <rect x="3" y="15" width="6" height="6" rx="1.1" fill="#ffffff" />
        <rect x="15" y="15" width="6" height="6" rx="1.1" fill="#ffffff" />
      </svg>
    </span>
  );
}

export function WalletIcon({ size = 38 }: { size?: number }) {
  return (
    <span className={styles.brandTile} data-brand="wallet" style={{ width: size, height: size }} aria-hidden="true">
      <svg width={Math.round(size * 0.56)} height={Math.round(size * 0.56)} viewBox="0 0 24 24" fill="none">
        <path
          d="M4.5 7.2A2.7 2.7 0 0 1 7.2 4.5h9.6a2.2 2.2 0 0 1 2.2 2.2v1.1h.3A1.7 1.7 0 0 1 21 9.5v7.8a2.7 2.7 0 0 1-2.7 2.7H6.8A2.8 2.8 0 0 1 4 17.2V8a.8.8 0 0 1 .5-.8Z"
          fill="#ffffff"
          fillOpacity="0.24"
        />
        <rect x="3.5" y="6.8" width="16.5" height="12.4" rx="2.6" stroke="#ffffff" strokeWidth="1.9" />
        <path d="M6 6.8V6a2 2 0 0 1 2-2h8.5a1.8 1.8 0 0 1 1.8 1.8v1" stroke="#ffffff" strokeWidth="1.8" strokeLinecap="round" />
        <rect x="14.2" y="11.2" width="5.8" height="3.6" rx="1.4" fill="#ffffff" />
        <circle cx="16.1" cy="13" r="0.85" fill="#16a36e" />
      </svg>
    </span>
  );
}

function PhoneMockup({ brand }: { brand: "binance" | "okx" }) {
  const isBinance = brand === "binance";
  return (
    <div className={styles.phoneScene} aria-hidden="true">
      <span className={styles.phoneCheck}>
        <svg width="11" height="11" viewBox="0 0 16 16" fill="none">
          <path d="M3.5 8.3 6.6 11.4 12.6 5.2" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
      <div className={styles.phoneFrame}>
        <span className={styles.phoneNotch} />
        <div className={styles.phoneScreen}>
          {isBinance ? <BinanceIcon size={28} /> : <OkxIcon size={28} />}
          <span className={styles.phoneBarPrimary} data-brand={brand} />
          <span className={styles.phoneBarMuted} />
          <span className={styles.phoneBarShort} />
        </div>
      </div>
    </div>
  );
}

export function PayoutGuidesCard({ onOpenGuide }: { onOpenGuide: (kind: GuideKind) => void }) {
  const { t } = useI18n();
  return (
    <aside className={styles.guidePanel} aria-labelledby="payout-guides-heading">
      <div className={styles.guideHeader}>
        <h3 id="payout-guides-heading">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M2 4.5A2.5 2.5 0 0 1 4.5 2H11v18H4.5A2.5 2.5 0 0 0 2 22V4.5Z" />
            <path d="M22 4.5A2.5 2.5 0 0 0 19.5 2H13v18h6.5A2.5 2.5 0 0 1 22 22V4.5Z" />
          </svg>
          <span>{t("注册图解", "Registration guides")}</span>
        </h3>
        <p>{t("还没有账号？选择一个平台，跟着图解注册。", "No exchange account yet? Pick a platform and follow the step-by-step guide.")}</p>
      </div>

      <div className={styles.guideBannerList}>
        <button
          type="button"
          className={styles.guideBanner}
          data-brand="binance"
          onClick={() => onOpenGuide("binance-register")}
        >
          <div className={styles.guideBannerText}>
            <strong>{t("币安 Binance", "Binance")}</strong>
            <span>{t("9 步注册图解", "9-step visual guide")}</span>
            <em>
              {t("查看教程", "View guide")}
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M5 12h14m-5-5 5 5-5 5" />
              </svg>
            </em>
          </div>
          <PhoneMockup brand="binance" />
        </button>

        <button
          type="button"
          className={styles.guideBanner}
          data-brand="okx"
          onClick={() => onOpenGuide("okx-register")}
        >
          <div className={styles.guideBannerText}>
            <strong>{t("欧易 OKX", "OKX")}</strong>
            <span>{t("5 步注册图解", "5-step visual guide")}</span>
            <em>
              {t("查看教程", "View guide")}
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M5 12h14m-5-5 5 5-5 5" />
              </svg>
            </em>
          </div>
          <PhoneMockup brand="okx" />
        </button>
      </div>
    </aside>
  );
}

export function PayoutFaqCard() {
  const { t } = useI18n();
  const items = [
    {
      q: t("之前上传过支付宝或微信收款码，还需要重新设置吗？", "I uploaded an Alipay or WeChat QR code before. Do I need to set this up again?"),
      a: t(
        "建议绑定一项 USDT 收款方式（币安 UID、欧易 UID 或链上钱包地址）。本站现支持 T+0 随时提现并以 USDT 高效结算，绑定后在「我的账单」申请提现时可直接选择，到账更稳定；已保存的原有资料不会被清空。",
        "We recommend linking a USDT payout option (Binance UID, OKX UID, or on-chain wallet address) for fast, reliable T+0 settlement in My Bills. Any previously saved QR codes remain intact if still enabled.",
      ),
    },
    {
      q: t("没有交易所账号，可以直接用钱包收款吗？", "Can I receive payouts directly to a crypto wallet without an exchange account?"),
      a: t(
        "可以。在上方选择「钱包地址 · 链上收款」，选定 BSC（BEP-20）或 Tron（TRC-20）网络并填写本人对应的公开 USDT 地址即可收款；也可以点击右上方「注册图解」按步骤注册币安或欧易账号（平台内转账免链上手续费）。",
        "Yes. Choose “Wallet · On-chain” above, pick either BSC (BEP-20) or Tron (TRC-20), and paste your public USDT address for that network. Or use the Registration Guides on the right to create a Binance or OKX account for zero-fee internal transfers.",
      ),
    },
    {
      q: t("更换收款方式会影响以前的账单吗？", "Will changing my payout method affect previous bills or withdrawal records?"),
      a: t(
        "不会。修改并保存收款方式仅对之后新提交的提现申请生效；历史已提交的提现申请和已出账单都会保留当时的收款快照与结算单价，不受影响。",
        "No. Updating your payout method only applies to future withdrawal requests. Existing withdrawal requests and historical bills keep their original payout snapshot and settlement rate.",
      ),
    },
  ];

  return (
    <section className={styles.faqPanel} aria-labelledby="payout-faq-heading">
      <h3 id="payout-faq-heading" className={styles.faqHeading}>
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9.5" />
          <path d="M9.4 9.2a2.7 2.7 0 1 1 4.3 2.2c-.8.6-1.7 1.1-1.7 2.2" />
          <circle cx="12" cy="17" r="0.9" fill="currentColor" stroke="none" />
        </svg>
        <span>{t("常见问题", "Frequently asked questions")}</span>
      </h3>

      <div className={styles.faqList}>
        {items.map((item, idx) => (
          <details key={idx} className={styles.faqItem}>
            <summary>
              <span>{item.q}</span>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m6 9 6 6 6-6" />
              </svg>
            </summary>
            <p>{item.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

export function PayoutGuideModal({
  kind,
  onClose,
  onSelectMethod,
}: {
  kind: GuideKind | null;
  onClose: () => void;
  onSelectMethod: (method: PayoutMethod) => void;
}) {
  const { t } = useI18n();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [activeStep, setActiveStep] = useState(0);

  useEffect(() => {
    setActiveStep(0);
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (kind) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [kind]);

  if (!kind) return null;

  const isUidHelp = kind === "binance-uid" || kind === "okx-uid";
  const isBinance = kind === "binance-register" || kind === "binance-uid";

  const binanceSteps = [
    {
      title: t("访问币安官网或下载官方 App", "Open Binance official site or App"),
      desc: t("使用浏览器打开 binance.com 注册页，或在应用商店下载官方「Binance 币安」客户端（iOS 需使用海外 Apple ID 下载）。", "Visit binance.com or install the official Binance App from Google Play / non-mainland App Store."),
      tag: t("准备账号", "Step 1 · Access"),
    },
    {
      title: t("输入常用邮箱或手机号创建账户", "Enter your email or mobile number"),
      desc: t("点击「注册」，推荐使用 Gmail、Outlook 或常用邮箱注册，勾选服务条款并进入下一步。", "Tap Sign Up, enter your personal email address or phone number, and accept the terms."),
      tag: t("填写邮箱", "Step 2 · Email"),
    },
    {
      title: t("查收并填写 6 位注册验证码", "Verify your 6-digit registration code"),
      desc: t("打开邮箱查收币安发送的 6 位数字验证码（有效期 30 分钟），输入后完成邮箱核验。", "Check your inbox for the 6-digit verification code from Binance and enter it."),
      tag: t("邮箱验证", "Step 3 · Verify"),
    },
    {
      title: t("设置高强度登录密码", "Create a strong account password"),
      desc: t("密码需至少 8 位，包含至少 1 个数字和 1 个大写字母。请妥善保管，切勿告知他人。", "Set a password with at least 8 characters, including 1 digit and 1 uppercase letter."),
      tag: t("安全密码", "Step 4 · Password"),
    },
    {
      title: t("登录 App 进入身份认证（KYC）", "Start identity verification (KYC)"),
      desc: t("登录后点击首页「去认证」或左上角头像 →「身份认证」，居住国家/地区按本人证件如实选择。", "Sign in to the App and tap Verify Identity from the home banner or top-left profile menu."),
      tag: t("开启认证", "Step 5 · KYC"),
    },
    {
      title: t("上传本人有效身份证件", "Submit your ID document"),
      desc: t("按页面指引拍摄或上传本人身份证正反面（或护照），确保边框完整、文字清晰无反光。", "Follow the camera prompts to capture clear photos of the front and back of your ID."),
      tag: t("证件核验", "Step 6 · ID Check"),
    },
    {
      title: t("完成人脸活体识别等待审核通过", "Complete facial recognition"),
      desc: t("光线充足处按提示完成眨眼或摇头识别，通常数分钟内即可收到「标准身份认证已通过」通知。", "Complete the quick liveness selfie check. Verification usually completes within minutes."),
      tag: t("人脸识别", "Step 7 · Selfie"),
    },
    {
      title: t("开启双重验证（2FA）保障资金安全", "Enable 2FA account protection"),
      desc: t("前往「账户安全」绑定身份验证器（Authenticator）或通行密钥，确保收款与提币安全。", "Open Security settings to bind an Authenticator app or Passkey for account protection."),
      tag: t("安全加固", "Step 8 · Security"),
    },
    {
      title: t("复制币安 UID 与用户名回填本站", "Copy your Binance UID & username"),
      desc: t("点击币安 App 左上角「头像」进入个人中心，顶部即可看到你的昵称（用户名）和一串纯数字「UID」，点击复制图标后粘贴回本站保存。", "Tap the top-left profile icon in Binance App to view and copy your numeric UID and username, then save them here."),
      tag: t("获取 UID", "Step 9 · Copy UID"),
    },
  ];

  const okxSteps = [
    {
      title: t("打开欧易 OKX 官方客户端或网站", "Open OKX official website or App"),
      desc: t("访问 okx.com 或安装官方「OKX 欧易」App，点击首页「注册账号」。", "Open okx.com or install the official OKX App, then tap Sign Up."),
      tag: t("下载打开", "Step 1 · Access"),
    },
    {
      title: t("验证邮箱与手机号并设置密码", "Verify email & set your password"),
      desc: t("选择居住国家/地区，填写个人邮箱并输入收到的 6 位验证码，随后设置包含大小写字母与数字的登录密码。", "Select your region, verify your email with the 6-digit code, and set a strong login password."),
      tag: t("创建账户", "Step 2 · Register"),
    },
    {
      title: t("完成基础身份认证（KYC）", "Complete identity verification"),
      desc: t("打开 App 左上角全功能图标 →「个人资料和设置」→「身份认证」，上传证件并完成人脸识别以开通收付款权限。", "Open the top-left menu → Profile & Settings → Identity Verification to unlock receiving funds."),
      tag: t("身份认证", "Step 3 · KYC"),
    },
    {
      title: t("进入个人资料页查看数字 UID", "Locate your numeric OKX UID"),
      desc: t("点击欧易 App 左上角九宫格/头像图标，再点击顶部自己的昵称进入「个人资料」，即可看到「UID」一栏。", "Tap the top-left menu icon, then tap your profile header to open Profile Details and find the UID row."),
      tag: t("定位 UID", "Step 4 · Find UID"),
    },
    {
      title: t("一键复制欧易 UID 并回填保存", "Copy OKX UID and save here"),
      desc: t("点击 UID 右侧复制按钮，回到本站「收款设置」选择欧易，粘贴数字 UID 后点击「核对并保存」即可。", "Tap Copy next to your numeric UID, return here, select OKX, paste it in, and click Verify & Save."),
      tag: t("回填保存", "Step 5 · Save"),
    },
  ];

  const steps = isBinance ? binanceSteps : okxSteps;
  const currentStep = steps[activeStep] ?? steps[0];

  return (
    <dialog
      ref={dialogRef}
      className={`pf-dialog ${styles.guideDialog}`}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={styles.guideModalSheet}>
        <header className={styles.guideModalHead}>
          <div className={styles.guideModalTitleWrap}>
            {isBinance ? <BinanceIcon size={36} /> : <OkxIcon size={36} />}
            <div>
              <h2 id={titleId}>
                {isUidHelp
                  ? isBinance
                    ? t("在哪里查看币安 UID 与用户名？", "Where to find your Binance UID & username")
                    : t("在哪里查看欧易 OKX UID？", "Where to find your OKX UID")
                  : isBinance
                    ? t("币安 Binance · 9 步注册图解", "Binance · 9-Step Registration Guide")
                    : t("欧易 OKX · 5 步注册图解", "OKX · 5-Step Registration Guide")}
              </h2>
              <p>
                {isUidHelp
                  ? t("仅需公开的数字 UID，切勿向任何人提供密码或验证码", "Only your public numeric UID is needed — never share passwords or codes")
                  : t(`第 ${activeStep + 1} / ${steps.length} 步 · ${currentStep.tag}`, `Step ${activeStep + 1} of ${steps.length}`)}
              </p>
            </div>
          </div>
          <button type="button" className={styles.modalCloseBtn} aria-label={t("关闭", "Close")} onClick={onClose}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </header>

        {isUidHelp ? (
          <div className={styles.uidGuideBody}>
            <div className={styles.uidMockCard} data-brand={isBinance ? "binance" : "okx"}>
              <div className={styles.uidMockTopBar}>
                <span className={styles.uidMockDot} />
                <span>{isBinance ? "Binance App · 个人中心" : "OKX App · 个人资料"}</span>
              </div>
              <div className={styles.uidMockProfile}>
                {isBinance ? <BinanceIcon size={40} /> : <OkxIcon size={40} />}
                <div className={styles.uidMockFields}>
                  <div className={styles.uidMockRow}>
                    <span>{t("用户名 / 昵称", "Username")}</span>
                    <strong>User_8829a</strong>
                  </div>
                  <div className={styles.uidMockRow} data-highlight="true">
                    <span>{isBinance ? "UID" : "OKX UID"}</span>
                    <strong>284910573 <em>{t("复制", "Copy")}</em></strong>
                  </div>
                </div>
              </div>
            </div>

            <ol className={styles.uidStepList}>
              <li>
                <span>1</span>
                <p>
                  {isBinance
                    ? t("打开币安 App，点击首页左上角的「个人中心 / 币安图标」。", "Open the Binance App and tap the top-left profile / menu icon.")
                    : t("打开欧易 OKX App，点击首页左上角的「九宫格菜单」图标。", "Open the OKX App and tap the top-left 9-dot menu icon.")}
                </p>
              </li>
              <li>
                <span>2</span>
                <p>
                  {isBinance
                    ? t("在顶部头像右侧即可看到你的「用户名（昵称）」和纯数字「UID」，点击 UID 旁的复制图标。", "Next to your avatar at the top, find your Username and numeric UID, then tap the Copy icon.")
                    : t("点击顶部头像区域进入「个人资料」，在「UID」一栏点击右侧复制图标即可获取纯数字 ID。", "Tap your avatar header to open Profile Details, then tap Copy on the numeric UID row.")}
                </p>
              </li>
              <li>
                <span>3</span>
                <p>
                  {t("回到当前页面粘贴并点击「核对并保存」，全程无需密码或短信验证码。", "Paste it into the input field here and click Verify & Save. No password or SMS code is ever needed.")}
                </p>
              </li>
            </ol>

            <div className={styles.guideModalFoot}>
              <button
                type="button"
                className={styles.guidePrimaryBtn}
                onClick={() => {
                  onSelectMethod(isBinance ? "binance" : "okx");
                  onClose();
                }}
              >
                {t("明白了，去填写", "Got it, fill in now")}
              </button>
            </div>
          </div>
        ) : (
          <div className={styles.regGuideBody}>
            <div className={styles.stepPills} role="tablist" aria-label={t("教程步骤", "Guide steps")}>
              {steps.map((s, idx) => (
                <button
                  key={idx}
                  type="button"
                  role="tab"
                  aria-selected={idx === activeStep}
                  className={styles.stepPill}
                  data-active={idx === activeStep ? "true" : "false"}
                  data-done={idx < activeStep ? "true" : "false"}
                  onClick={() => setActiveStep(idx)}
                >
                  {idx + 1}
                </button>
              ))}
            </div>

            <div className={styles.stepStageCard} data-brand={isBinance ? "binance" : "okx"}>
              <span className={styles.stepStageTag}>{currentStep.tag}</span>
              <h3>
                <span className={styles.stepStageNum}>{String(activeStep + 1).padStart(2, "0")}</span>
                {currentStep.title}
              </h3>
              <p>{currentStep.desc}</p>
            </div>

            <div className={styles.guideModalFoot}>
              <button
                type="button"
                className={styles.guideGhostBtn}
                disabled={activeStep === 0}
                onClick={() => setActiveStep((s) => Math.max(0, s - 1))}
              >
                {t("上一步", "Previous")}
              </button>
              {activeStep < steps.length - 1 ? (
                <button
                  type="button"
                  className={styles.guidePrimaryBtn}
                  onClick={() => setActiveStep((s) => Math.min(steps.length - 1, s + 1))}
                >
                  {t("下一步 →", "Next step →")}
                </button>
              ) : (
                <button
                  type="button"
                  className={styles.guidePrimaryBtn}
                  onClick={() => {
                    onSelectMethod(isBinance ? "binance" : "okx");
                    onClose();
                  }}
                >
                  {isBinance ? t("注册完成，去填币安 UID →", "Done — fill Binance UID →") : t("注册完成，去填欧易 UID →", "Done — fill OKX UID →")}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </dialog>
  );
}
