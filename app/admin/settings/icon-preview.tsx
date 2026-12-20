import { LanguageIcon, useI18n } from "@/components/i18n";
import { SiteIcon } from "@/components/icon-provider";
import { PlatformIcon } from "@/components/platform-icon";
import { BrandMark, Icon, isPortalIcon, NotificationTabIcon, StatusGlyph, type StatusTone } from "@/components/portal-icons";
import type { IconKey } from "@/lib/icon-catalog";
import type { PlatformGroup } from "@/lib/types";
import styles from "../admin.module.css";

export function IconPreview({ iconKey, size }: { iconKey: IconKey; size: number }) {
  const { t } = useI18n();
  if (isPortalIcon(iconKey)) return <Icon name={iconKey} size={size} />;
  if (iconKey === "brand") return <BrandMark size={size} />;
  if (iconKey === "language") return <LanguageIcon size={size} />;
  if (iconKey === "tab-notice" || iconKey === "tab-timeline" || iconKey === "tab-following") {
    return <NotificationTabIcon iconKey={iconKey} size={size} />;
  }
  if (iconKey.startsWith("platform-")) {
    return <PlatformIcon platform={iconKey.slice("platform-".length) as PlatformGroup} size={size} />;
  }
  if (iconKey.startsWith("status-")) {
    return <StatusGlyph tone={iconKey.slice("status-".length) as StatusTone} size={size} />;
  }
  return (
    <SiteIcon iconKey={iconKey} size={size}>
      {iconKey === "favicon" ? (
        <img src="/favicon.ico" width={size} height={size} alt="" />
      ) : iconKey === "admin-brand" ? (
        <span className={styles.brandMark} style={{ width: size, height: size }} aria-hidden="true">{t("跑", "P")}</span>
      ) : (
        <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" opacity="0.45">
          <rect x="3" y="3" width="18" height="18" rx="5" strokeDasharray="3 2" />
        </svg>
      )}
    </SiteIcon>
  );
}
