"use client";

import { useState } from "react";
import { useI18n } from "@/components/i18n";
import type { AdminBinding } from "@/lib/binding-types";
import { useAdminFormPending } from "../admin-action-form";
import styles from "../admin.module.css";
import local from "./binding-review.module.css";

export function BindingReview({ accountId }: Pick<AdminBinding, "accountId">) {
  const { t } = useI18n();
  const pending = useAdminFormPending();
  const [confirmed, setConfirmed] = useState(false);

  return (
    <fieldset className={local.review} disabled={pending} aria-label={t(`审核账号 ${accountId}`, `Review account ${accountId}`)}>
      <label>
        <input type="checkbox" name="confirmed" value="on" required checked={confirmed}
          onChange={(event) => setConfirmed(event.currentTarget.checked)} />
        {t("已核实账号、密码及归属", "Account, password and ownership verified")}
      </label>
      <div className={styles.rowActions}>
        <button type="submit" name="decision" value="approve" className={styles.smallButton} disabled={!confirmed}>
          {t("批准", "Approve")}
        </button>
        <button type="submit" name="decision" value="reject" formNoValidate className={`${styles.smallButton} ${styles.smallButtonDanger}`}>
          {t("拒绝", "Reject")}
        </button>
        {pending && <span role="status">{t("提交中…", "Submitting…")}</span>}
      </div>
    </fieldset>
  );
}
