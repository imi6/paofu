"use client";

import { useId, useRef } from "react";
import { useI18n } from "@/components/i18n";
import { formatKnifeUsd } from "@/lib/knife-usd";
import {
  cnyToUsdAmount,
  formatCnyAmount,
  formatSettlementPrice,
  type SettlementSegment,
} from "@/lib/settlement-pricing-math";
import { AdminActionForm } from "../admin-action-form";
import { reviewWithdrawalAction } from "./actions";
import adminStyles from "../admin.module.css";
import styles from "./withdrawal-detail.module.css";

export type PayoutQrLink = {
  label: string;
  href: string;
};

export type FallbackPayout = {
  text: string;
  qrLinks: PayoutQrLink[];
};

export type WithdrawalDetail = {
  id: string;
  memberName: string;
  memberId: string;
  stationName: string;
  accountId: string;
  payoutText: string | null;
  qrLinks: PayoutQrLink[];
  fallbackPayouts: FallbackPayout[];
  amountUsd: string;
  payableCny: string | null;
  payableUsd: string | null;
  payableSegments: SettlementSegment[];
  unitPrice: string;
  rate: string;
  totalUsd: string;
  settledUsd: string;
  previousAmountUsd: string | null;
  previousApprovedBeforeUsd: string;
  previousSubmittedAt: string | null;
  remainingAfterUsd: string;
  memberApprovedUsd: string;
  memberPendingUsd: string;
  memberApprovedCount: number;
  memberPendingCount: number;
  seatApprovedUsd: string;
  submittedAt: string;
  createdAt: string;
  status: "pending" | "approved" | "rejected";
  reviewedAt: string | null;
  reviewedBy: string | null;
  rejectionReason: string | null;
};

function PayoutFallbackList({ payouts }: { payouts: FallbackPayout[] }) {
  const { t } = useI18n();
  return (
    <div className={styles.fallback}>
      <p className={styles.fallbackNote}>
        {payouts.length
          ? t("旧申请未记录申请时的收款方式，以下为会员当前绑定的收款方式，请先与会员确认后再打款。",
            "This older request did not record the payout method chosen at submission. The member's currently linked payout methods are listed below; confirm with the member before paying.")
          : t("旧申请未记录收款方式，且会员当前未绑定收款方式，请先联系会员确认。",
            "This older request has no payout record and the member has no linked payout method. Contact the member before paying.")}
      </p>
      {payouts.length > 0 && (
        <ul className={styles.payoutList}>
          {payouts.map((item, index) => (
            <li key={index}>
              <bdi>{item.text}</bdi>
              {item.qrLinks.length > 0 && <QrImages links={item.qrLinks} />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function WithdrawalDetailDialog({ detail }: { detail: WithdrawalDetail }) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const statusLabel = detail.status === "approved" ? t("已批准", "Approved")
    : detail.status === "rejected" ? t("已拒绝", "Rejected") : t("待处理", "Pending");
  const statusClass = detail.status === "approved" ? adminStyles.publicationpublished
    : detail.status === "rejected" ? adminStyles.publicationarchived : "";

  return (
    <>
      <button type="button" className={styles.eyeButton} aria-label={t("查看完整信息", "View full details")}
        title={t("查看完整信息", "View full details")} aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}>
        <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M2.5 12c2.3-4.2 5.6-6.5 9.5-6.5s7.2 2.3 9.5 6.5c-2.3 4.2-5.6 6.5-9.5 6.5S4.8 16.2 2.5 12Z" />
          <circle cx="12" cy="12" r="2.8" />
        </svg>
      </button>
      <dialog ref={dialog} className={`pf-dialog ${styles.dialog}`} aria-labelledby={titleId}
        onClick={(event) => { if (event.target === dialog.current) dialog.current?.close(); }}>
        <div className={styles.content}>
          <div className={styles.header}>
            <h2 id={titleId}>{t("提现申请详情", "Withdrawal request details")}</h2>
            <span className={`${adminStyles.status} ${statusClass}`}>{statusLabel}</span>
          </div>
          <dl className={styles.list}>
            <div><dt>{t("会员", "Member")}</dt><dd><bdi>{detail.memberName}</bdi></dd></div>
            <div><dt>{t("会员 ID", "Member ID")}</dt><dd><bdi>{detail.memberId}</bdi></dd></div>
            <div><dt>{t("号台", "Platform")}</dt><dd><bdi>{detail.stationName}</bdi></dd></div>
            <div><dt>{t("绑定账号", "Linked account")}</dt><dd><bdi>{detail.accountId}</bdi></dd></div>
            <div>
              <dt>{t("收款信息", "Payout details")}</dt>
              <dd>
                {detail.payoutText ? <>
                  <bdi>{detail.payoutText}</bdi>
                  {detail.qrLinks.length > 0 && <QrImages links={detail.qrLinks} />}
                </> : <>
                  <span className={styles.muted}>{t("未记录（旧申请）", "Not recorded (older request)")}</span>
                  <PayoutFallbackList payouts={detail.fallbackPayouts} />
                </>}
              </dd>
            </div>
            <div><dt>{t("申请金额（USD）", "Requested (USD)")}</dt><dd>{detail.amountUsd}</dd></div>
            {detail.payableCny && (
              <>
                <div><dt>{t("结算单价（CNY/刀）", "Unit price (CNY/USD)")}</dt><dd>{detail.unitPrice}</dd></div>
                <div>
                  <dt>{t("应结 U（USDT）", "Payable (USDT)")}</dt>
                  <dd>
                    {detail.payableUsd ? <strong>{detail.payableUsd} U</strong> : "—"}
                    <span className={styles.formula}>
                      {t(`汇率 ¥${detail.rate}/U · 申请金额 ÷ 汇率 × 单价`, `Rate ¥${detail.rate}/U · Requested ÷ rate × unit price`)}
                    </span>
                    {detail.payableSegments.length > 1 && (
                      <ul className={styles.segments}>
                        {detail.payableSegments.map((segment, index) => {
                          const segmentUsd = cnyToUsdAmount(segment.cny, detail.rate);
                          return (
                            <li key={index}>
                              {formatKnifeUsd(segment.usd)} × ¥{formatSettlementPrice(segment.priceCny)} = {formatCnyAmount(segment.cny)}
                              {segmentUsd ? ` ≈ ${segmentUsd} U` : ""}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </dd>
                </div>
                <div><dt>{t("应结金额（CNY）", "Payable (CNY)")}</dt><dd>{formatCnyAmount(detail.payableCny)}</dd></div>
              </>
            )}
            <div><dt>{t("累计提现总额（USD）", "Cumulative withdrawal total (USD)")}</dt><dd>{detail.totalUsd}</dd></div>
            <div><dt>{t("已结算总额（USD）", "Settled total (USD)")}</dt><dd>{detail.settledUsd}</dd></div>
            <div>
              <dt>{t("总提现", "Total withdrawn")}</dt>
              <dd>
                {detail.previousAmountUsd ? <>
                  {detail.previousAmountUsd}
                  <span className={styles.formula}>
                    {t(`已提现 ${detail.previousApprovedBeforeUsd}`, `Withdrawn ${detail.previousApprovedBeforeUsd}`)}
                    {detail.previousSubmittedAt ? ` · ${detail.previousSubmittedAt}` : ""}
                  </span>
                </> : <>
                  {t("首次提现", "First withdrawal")}
                  <span className={styles.formula}>
                    {t(`已提现 ${detail.previousApprovedBeforeUsd}`, `Withdrawn ${detail.previousApprovedBeforeUsd}`)}
                  </span>
                </>}
              </dd>
            </div>
            <div>
              <dt>{t("申请后剩余（USD）", "Remaining after request (USD)")}</dt>
              <dd>
                {detail.remainingAfterUsd}
                {detail.status === "rejected" && (
                  <span className={styles.formula}>{t("已拒绝，额度未扣减", "Rejected, balance unchanged")}</span>
                )}
              </dd>
            </div>
            <div>
              <dt>{t("该会员累计已批准（USD）", "Member total approved (USD)")}</dt>
              <dd>
                {detail.memberApprovedUsd}
                <span className={styles.formula}>{t(`${detail.memberApprovedCount} 笔已批准`, `${detail.memberApprovedCount} approved`)}</span>
              </dd>
            </div>
            <div>
              <dt>{t("该会员待审核（USD）", "Member pending (USD)")}</dt>
              <dd>
                {detail.memberPendingUsd}
                <span className={styles.formula}>{t(`${detail.memberPendingCount} 笔待处理`, `${detail.memberPendingCount} pending`)}</span>
              </dd>
            </div>
            <div><dt>{t("该会员本号台累计已批准（USD）", "Member approved on this platform (USD)")}</dt><dd>{detail.seatApprovedUsd}</dd></div>
            <div><dt>{t("提交时间", "Submitted")}</dt><dd><time dateTime={detail.createdAt}>{detail.submittedAt}</time></dd></div>
            <div><dt>{t("审核时间", "Reviewed at")}</dt><dd>{detail.reviewedAt ?? "—"}</dd></div>
            <div><dt>{t("审核人", "Reviewed by")}</dt><dd><bdi>{detail.reviewedBy ?? "—"}</bdi></dd></div>
            {detail.status === "rejected" && (
              <div>
                <dt>{t("拒绝原因", "Rejection reason")}</dt>
                <dd>{detail.rejectionReason ? <bdi>{detail.rejectionReason}</bdi> : "—"}</dd>
              </div>
            )}
          </dl>
          <div className={styles.actions}>
            <button type="button" className={adminStyles.buttonSecondary} onClick={() => dialog.current?.close()}>
              {t("关闭", "Close")}
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}

function QrImages({ links }: { links: PayoutQrLink[] }) {
  return (
    <div className={styles.qrImages}>
      {links.map(link => (
        <figure key={link.href} className={styles.qrFigure}>
          <img src={link.href} alt={link.label} loading="lazy" />
          <figcaption>{link.label}</figcaption>
        </figure>
      ))}
    </div>
  );
}

/** Clickable payout info: opens QR codes for wallets/Alipay/WeChat, or a details popup for Binance/OKX. */
export function PayoutQrButton({ text, qrLinks, payableUsd }: { text: string; qrLinks: PayoutQrLink[]; payableUsd: string | null }) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const hasQr = qrLinks.length > 0;
  return (
    <>
      <button type="button" className={styles.payoutTrigger} aria-haspopup="dialog"
        title={hasQr ? t("点击查看收款码", "Click to view QR code") : t("点击查看收款信息", "Click to view payout details")}
        onClick={() => dialog.current?.showModal()}>
        <bdi>{text}</bdi>
      </button>
      <dialog ref={dialog} className={`pf-dialog ${styles.dialog}`} aria-labelledby={titleId}
        onClick={(event) => { if (event.target === dialog.current) dialog.current?.close(); }}>
        <div className={styles.content}>
          <div className={styles.header}>
            <h2 id={titleId}>{hasQr ? t("收款码", "Payout QR code") : t("收款信息", "Payout details")}</h2>
          </div>
          <p className={styles.payoutPopupText}><bdi>{text}</bdi></p>
          {payableUsd && (
            <p className={styles.payoutAmount}>
              <span>{t("应结 U", "Payable (USDT)")}</span>
              <strong>{payableUsd} U</strong>
            </p>
          )}
          {hasQr && <QrImages links={qrLinks} />}
          <div className={styles.actions}>
            <button type="button" className={adminStyles.buttonSecondary} onClick={() => dialog.current?.close()}>
              {t("关闭", "Close")}
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}

export function RejectWithdrawalButton({
  id, filter, station, member,
}: { id: string; filter: string; station: string | null; member: string | null }) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  return (
    <>
      <button type="button" className={`${adminStyles.smallButton} ${adminStyles.smallButtonDanger}`}
        aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
        {t("拒绝", "Reject")}
      </button>
      <dialog ref={dialog} className={`pf-dialog ${styles.rejectDialog}`} aria-labelledby={titleId}
        onClick={(event) => { if (event.target === dialog.current) dialog.current?.close(); }}>
        <AdminActionForm action={reviewWithdrawalAction} className={styles.rejectContent}>
          <div className={styles.header}>
            <h2 id={titleId}>{t("拒绝提现申请", "Reject withdrawal request")}</h2>
          </div>
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="filter" value={filter} />
          {station && <input type="hidden" name="station" value={station} />}
          {member && <input type="hidden" name="member" value={member} />}
          <label className={styles.rejectField}>
            <span>{t("拒绝原因（必填）", "Rejection reason (required)")}</span>
            <textarea className={styles.reasonTextarea} name="reason" required maxLength={500} rows={4}
              placeholder={t("请填写拒绝原因，会员将在账单页看到。", "Enter the reason; the member will see it on the Bills page.")} />
          </label>
          <p className={styles.rejectHint}>{t("拒绝不会修改已结算刀数，会员可以重新申请。", "Rejecting leaves settled knife USD unchanged; the member can submit again.")}</p>
          <div className={styles.actions}>
            <button type="button" className={adminStyles.buttonSecondary} onClick={() => dialog.current?.close()}>
              {t("取消", "Cancel")}
            </button>
            <button type="submit" name="decision" value="reject" className={adminStyles.buttonDanger}>
              {t("确认拒绝", "Confirm reject")}
            </button>
          </div>
        </AdminActionForm>
      </dialog>
    </>
  );
}

export function PayoutFallbackDialog({ payouts }: { payouts: FallbackPayout[] }) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  return (
    <>
      <button type="button" className={styles.fallbackButton} aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}>
        {t("未记录（旧申请）", "Not recorded (older request)")}
      </button>
      <dialog ref={dialog} className={`pf-dialog ${styles.dialog}`} aria-labelledby={titleId}
        onClick={(event) => { if (event.target === dialog.current) dialog.current?.close(); }}>
        <div className={styles.content}>
          <div className={styles.header}>
            <h2 id={titleId}>{t("会员收款方式", "Member payout methods")}</h2>
          </div>
          <PayoutFallbackList payouts={payouts} />
          <div className={styles.actions}>
            <button type="button" className={adminStyles.buttonSecondary} onClick={() => dialog.current?.close()}>
              {t("关闭", "Close")}
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
