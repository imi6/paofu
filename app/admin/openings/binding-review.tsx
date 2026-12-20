"use client";

import { useState } from "react";
import { useI18n } from "@/components/i18n";
import { bindingReasonText, rejectionReasons, type AdminBinding } from "@/lib/binding-types";
import { useAdminFormPending } from "../admin-action-form";
import styles from "../admin.module.css";
import local from "./binding-review.module.css";

export function BindingReview({ accountId }: Pick<AdminBinding, "accountId">) {
  const { locale, t } = useI18n();
  const pending = useAdminFormPending();
  const [confirmed, setConfirmed] = useState(false);
  const [reason, setReason] = useState("");

  return (
    <fieldset className={local.review} disabled={pending} aria-label={t(`审核账号 ${accountId}`, `Review account ${accountId}`)}>
      <label>
        <input type="checkbox" name="confirmed" value="on" required checked={confirmed}
          onChange={(event) => setConfirmed(event.currentTarget.checked)} />
        {t("已核实 APIHub 账号及归属", "APIHub account and ownership verified")}
      </label>
      <select name="reason" aria-label={t("拒绝原因", "Rejection reason")} value={reason}
        onChange={(event) => setReason(event.currentTarget.value)}>
        <option value="" disabled>{t("请选择拒绝原因", "Select rejection reason")}</option>
        {rejectionReasons.map(value => (
          <option key={value} value={value}>{bindingReasonText(value, locale === "en")}</option>
        ))}
      </select>
      <div className={styles.rowActions}>
        <button type="submit" name="decision" value="approve" className={styles.smallButton} disabled={!confirmed}>
          {t("批准", "Approve")}
        </button>
        <button type="submit" name="decision" value="reject" disabled={!reason} formNoValidate className={`${styles.smallButton} ${styles.smallButtonDanger}`}>
          {t("拒绝", "Reject")}
        </button>
        {pending && <span role="status">{t("提交中…", "Submitting…")}</span>}
      </div>
    </fieldset>
  );
}
