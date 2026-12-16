import { Icon } from "@/components/portal-icons";
import { price } from "@/lib/catalog";
import { displayUnit, translate, type Locale } from "@/lib/i18n";
import type { MarketEvent } from "@/lib/portal-types";
import styles from "./updates.module.css";

export function KindBadge({ kind, locale }: { kind: MarketEvent["kind"]; locale: Locale }) {
  return <span className={styles.badge} data-kind={kind}>
    <Icon name={kind === "notice" ? "announce" : "pulse"} size={15} />
    {kind === "notice" ? translate(locale, "号台公告", "Platform notice") : translate(locale, "团队调价", "Team price change")}
  </span>;
}

export function PriceChange({ event, locale, detail = false }: { event: MarketEvent; locale: Locale; detail?: boolean }) {
  if (event.kind !== "price" || !event.before || !event.after) return null;
  return <div className={detail ? styles.quoteDetail : styles.quote}>
    <span>{detail && <small>{translate(locale, "调整前", "Before")}</small>}¥{price(event.before, locale)}</span>
    <Icon name="arrow" size={detail ? 20 : 16} />
    <strong>{detail && <small>{translate(locale, "调整后", "After")}</small>}¥{price(event.after, locale)}</strong>
    {event.unit && <small>/ {displayUnit(event.unit, locale)}</small>}
  </div>;
}

export function BillingNote({ locale }: { locale: Locale }) {
  return <p className={styles.billing}>
    <Icon name="bill" size={16} />
    {translate(locale, "调价不影响历史账单，已生成的账单保留当时的单价和汇率。", "Price changes do not affect existing bills. Each bill keeps its original unit price and exchange rate.")}
  </p>;
}
