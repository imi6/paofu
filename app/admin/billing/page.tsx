import { requireAdminPage } from "@/lib/admin-access";
import {
  billPeriod, billTime, formatCny, getAdminBills, getBillingQuotes, getMemberBills, type Bill,
} from "@/lib/billing";
import { billStatus, displayTier, displayUnit, localizeMessage } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n-server";
import { listMembers } from "@/lib/members";
import { getRequestAdminPath } from "@/lib/request-admin-path";
import { SelectDropdown } from "@/components/select-dropdown";
import { SegmentDetails } from "@/app/bills/segments";
import { billPrice } from "@/app/bills/statement";
import { AdminActionForm } from "../admin-action-form";
import { FeedbackNotice } from "@/components/feedback-popup";
import { AdminNavigation } from "../nav";
import { SettingsSubmitButton } from "../settings/submit-button";
import styles from "../admin.module.css";
import { billingAction } from "./actions";
import css from "./billing.module.css";

export const metadata = { robots: { index: false, follow: false } };

interface BillingProps {
  searchParams: Promise<{ memberId?: string; saved?: string; error?: string }>;
}

interface BillRowProps {
  bill: Bill;
  memberName: string;
  i18n: Awaited<ReturnType<typeof getI18n>>;
}

function BillRow({ bill, memberName, i18n: { locale, t } }: BillRowProps) {
  const unit = displayUnit(bill.unitText, locale);
  const pending = bill.status === "pending";
  return (
    <article className={css.row}>
      <div>
        <strong>{memberName} · {bill.stationName} {bill.quoteLabel && displayTier(bill.quoteLabel, locale)}</strong>
        <p className={styles.muted}>{t("账期：", "Billing period: ")}{billPeriod(bill, locale)}</p>
        <p className={styles.muted}>{t("单价", "Unit price")} {billPrice(bill, locale, unit)} · {t("汇率", "Exchange rate")} ¥{bill.rate}/U</p>
        <p className={styles.muted}>
          {t("录入", "Entered")} {billTime(bill.createdAt, locale)}
          {bill.verifiedAt && ` · ${t("核定", "Verified")} ${billTime(bill.verifiedAt, locale)}`}
        </p>
      </div>
      <div>
        <span className={styles.countPill}>{billStatus(bill.status, locale)}</span>
        {bill.usage !== null && bill.cnyFen !== null && (
          <>
            <p className={styles.muted}>{t("用量", "Usage")} {bill.usage} {unit}</p>
            <strong>¥{formatCny(bill.cnyFen)} / {bill.usdt} U</strong>
          </>
        )}
      </div>
      {bill.paidAt ? (
        <div>
          <strong>{t("回执：", "Receipt: ")}{bill.receipt}</strong>
          <p className={styles.muted}>{t("登记付款", "Payment recorded")} {billTime(bill.paidAt, locale)}</p>
        </div>
      ) : (
        <AdminActionForm action={billingAction} className={css.inline}>
          <input type="hidden" name="memberId" value={bill.memberId} />
          <input type="hidden" name="id" value={bill.id} />
          <input type="hidden" name="action" value={pending ? "verify" : "pay"} />
          <label className={styles.filterField}>
            {pending ? t(`核定用量（${unit}）`, `Verified usage (${unit})`) : t("已付款回执号（成员可见）", "Payment reference (visible to the member)")}
            {pending ? (
              <input className={styles.input} name="usage" inputMode="decimal" maxLength={14} placeholder={t("含 0，最多 4 位小数", "0 or more, up to 4 decimals")} required />
            ) : (
              <input className={styles.input} name="receipt" maxLength={160} placeholder={t("实际转账流水号", "Transfer transaction ID")} required />
            )}
          </label>
          <SettingsSubmitButton pendingLabel={t("提交中…", "Submitting…")}>
            {pending ? t("核定用量", "Verify usage") : t("登记已付", "Mark as paid")}
          </SettingsSubmitButton>
        </AdminActionForm>
      )}
      {!!bill.segments?.length && <SegmentDetails segments={bill.segments} unit={unit} locale={locale} />}
    </article>
  );
}

export default async function BillingPage({ searchParams }: BillingProps) {
  await requireAdminPage();
  const adminPath = await getRequestAdminPath();
  const i18n = await getI18n();
  const { locale, t } = i18n;
  const params = await searchParams;
  const members = await listMembers();
  const names = new Map(members.map((item) => [item.id, `${item.name} · ${item.id.slice(0, 8)}`]));
  const memberId = names.has(params.memberId ?? "") ? params.memberId : undefined;
  const [quotes, bills] = await Promise.all([
    memberId ? getBillingQuotes(memberId) : [],
    memberId ? getMemberBills(memberId) : getAdminBills(),
  ]);
  const saved = params.saved === "pay" ? t("已登记付款回执。", "Payment receipt recorded.")
    : params.saved === "verify" ? t("用量已核定。", "Usage verified.") : t("账单已录入。", "Bill added.");

  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <AdminNavigation />
        <div className={styles.heading}>
          <div>
            <h1>{t("人工对账", "Manual reconciliation")}</h1>
            <p className={styles.muted}>{t("选择成员后录入账单。请在线下完成付款后再登记回执，本页不会发起转账。", "Select a member to add a bill. Complete payment outside this site before recording the receipt. This page does not initiate transfers.")}</p>
          </div>
        </div>
        {typeof params.error === "string" && params.error && (
          <FeedbackNotice tone="error" message={localizeMessage(params.error, locale)} clearParams={["error"]} triggerKey={Date.now()} />
        )}
        {params.saved && (
          <FeedbackNotice tone="success" message={saved} clearParams={["saved"]} triggerKey={Date.now()} />
        )}
        <section className={styles.card}>
          <h2>{t("选择成员", "Select a member")}</h2>
          {members.length === 0 ? <p className={styles.muted}>{t("暂无注册成员。", "No registered members yet.")}</p> : (
            <form className={css.inline} method="get" action={adminPath + "/billing"}>
              <SelectDropdown
                name="memberId"
                ariaLabel={t("成员", "Member")}
                defaultValue={memberId ?? ""}
                options={[
                  { value: "", label: t("全部成员 · 选择具体成员可新增账单", "All members · Select a member to add a bill") },
                  ...members.map((item) => ({ value: item.id, label: names.get(item.id) ?? item.name })),
                ]}
              />
              <button type="submit" className={styles.buttonSecondary}>{t("查看账单与报价", "View bills and quotes")}</button>
            </form>
          )}
        </section>
        {memberId && (
          <section key={memberId} className={styles.card}>
            <h2>{t("新增账单", "Add bill")} · {names.get(memberId)}</h2>
            {quotes.length === 0 ? <p className={styles.muted}>{t("该成员暂无可对账的号台，请先确认号台分配、报价和汇率。", "No platforms are available for billing this member. Check platform assignments, quotes and the exchange rate.")}</p> : (
              <AdminActionForm action={billingAction} resetOnSuccess>
                <input type="hidden" name="memberId" value={memberId} />
                <input type="hidden" name="action" value="create" />
                <div className={styles.grid}>
                  <label className={`${styles.field} ${styles.label}`}>
                    {t("号台与报价 · 提交时锁定汇率", "Platform and quote · Rate locked on submit")}
                    <SelectDropdown
                      name="quoteKey"
                      ariaLabel={t("号台与报价", "Platform and quote")}
                      required
                      defaultValue=""
                      options={[
                        { value: "", label: t("请选择已分配的号台及报价", "Select an assigned platform and quote"), disabled: true },
                        ...quotes.map((quote) => ({
                          value: quote.key,
                          label: `${quote.stationName} · ${quote.quoteLabel ? displayTier(quote.quoteLabel, locale) : t("默认", "Default")} · ¥${quote.amount}/${displayUnit(quote.unitText, locale)} · ${t("汇率", "Rate")} ¥${quote.rate}/U`,
                        })),
                      ]}
                    />
                  </label>
                  <label className={`${styles.field} ${styles.label}`}>
                    {t("核定用量（可选）", "Verified usage (optional)")}
                    <input className={styles.input} name="usage" inputMode="decimal" maxLength={14} placeholder={t("留空待核；填 0 表示确认无用量", "Blank if pending; 0 if no usage")} />
                  </label>
                  <label className={`${styles.field} ${styles.label}`}>
                    {t("账期开始日", "Billing period start")}
                    <input className={styles.input} name="startDate" type="date" lang={locale} required />
                  </label>
                  <label className={`${styles.field} ${styles.label}`}>
                    {t("账期结束日（含当天）", "Billing period end (inclusive)")}
                    <input className={styles.input} name="endDate" type="date" lang={locale} required />
                  </label>
                </div>
                <SettingsSubmitButton pendingLabel={t("录入中…", "Adding…")}>{t("录入账单", "Add bill")}</SettingsSubmitButton>
                <p className={styles.muted}>{t("填写用量将直接核定，核定后不可修改。手工账单按录入时的单价和汇率结算，计量账单按各段单价和出账时的汇率结算。", "Entering usage verifies it immediately. Verified usage cannot be changed. Manual bills use the price and exchange rate at entry. Metered bills use each segment’s price and the exchange rate at billing.")}</p>
              </AdminActionForm>
            )}
          </section>
        )}
        <section className={styles.card}>
          <div className={styles.tableHeading}>
            <h2>{memberId ? t("成员账单", "Member bills") : t("全部账单", "All bills")}</h2>
            <span className={styles.countPill}>{t(`${bills.length} 笔`, `${bills.length} ${bills.length === 1 ? "bill" : "bills"}`)}</span>
          </div>
          {bills.length === 0 && <p className={styles.muted}>{t("暂无账单。", "No bills yet.")}</p>}
          {bills.map((bill) => <BillRow key={bill.id} bill={bill} memberName={names.get(bill.memberId) ?? bill.memberId} i18n={i18n} />)}
        </section>
      </div>
    </main>
  );
}
