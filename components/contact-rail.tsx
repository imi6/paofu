"use client";

import { useI18n } from "./i18n";
import { Icon } from "./portal-icons";
import styles from "./contact-rail.module.css";

interface ContactRailProps {
  telegramUrl?: string;
  serviceUrl?: string;
  communityUrl?: string;
  contactUrl?: string;
}

type RailItem = {
  key: string;
  href: string;
  label: string;
  icon: "telegram" | "headset" | "users" | "chat";
  tone: "telegram" | "service" | "community" | "contact";
};

export function ContactRail({ telegramUrl = "", serviceUrl = "", communityUrl = "", contactUrl = "" }: ContactRailProps) {
  const { t } = useI18n();
  const all: RailItem[] = [
    { key: "telegram", href: telegramUrl, label: t("TG 频道", "TG channel"), icon: "telegram", tone: "telegram" },
    { key: "service", href: serviceUrl, label: t("在线客服", "Live support"), icon: "headset", tone: "service" },
    { key: "community", href: communityUrl, label: t("官方社群", "Community"), icon: "users", tone: "community" },
    { key: "contact", href: contactUrl, label: t("联系咨询", "Contact"), icon: "chat", tone: "contact" },
  ];
  const items = all.filter(item => item.href.trim().length > 0);

  if (!items.length) return null;

  return (
    <aside className={styles.rail} aria-label={t("快捷联系", "Quick contact")}>
      {items.map(item => (
        <a
          key={item.key}
          href={item.href}
          target="_blank"
          rel="noopener noreferrer"
          className={styles.item}
          data-tone={item.tone}
          aria-label={item.label}
          title={item.label}
        >
          <span className={styles.icon}>
            <Icon name={item.icon} size={18} />
          </span>
          <span className={styles.label}>{item.label}</span>
        </a>
      ))}
    </aside>
  );
}
