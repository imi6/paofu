"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { SiteIcon } from "@/components/icon-provider";
import type { IconKey } from "@/lib/icon-catalog";
import styles from "./admin.module.css";

export interface AdminNavItem {
  href: string;
  label: string;
  iconKey: IconKey;
}

export interface AdminNavGroup {
  title: string;
  items: AdminNavItem[];
}

export function AdminNavLinks({
  groups,
  menuLabel,
  footer,
}: {
  groups: AdminNavGroup[];
  menuLabel: string;
  footer?: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const prefetched = useRef<Set<string>>(new Set());

  useEffect(() => {
    setPendingHref(null);
    setMobileOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!pendingHref) return;
    const timer = window.setTimeout(() => setPendingHref(null), 5000);
    return () => window.clearTimeout(timer);
  }, [pendingHref]);

  const effective = pendingHref ?? pathname;
  const activeItem = groups
    .flatMap(g => g.items)
    .find(({ href }) => effective === href || effective.startsWith(`${href}/`));

  return (
    <>
      <input
        id="pf-admin-nav-toggle"
        type="checkbox"
        className={styles.mobileCheck}
        checked={mobileOpen}
        aria-label={menuLabel}
        onChange={e => setMobileOpen(e.target.checked)}
      />
      <label
        htmlFor="pf-admin-nav-toggle"
        className={styles.mobileToggle}
      >
        <span className={styles.mobileActiveLabel}>{activeItem?.label ?? menuLabel}</span>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          {mobileOpen ? <path d="M6 6l12 12M6 18L18 6" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
        </svg>
      </label>

      <div className={styles.sidebarBody} data-open={mobileOpen ? "true" : "false"}>
        <nav className={styles.navScroll}>
          {groups.map(group => (
            <div key={group.title} className={styles.navGroup}>
              <span className={styles.navGroupTitle}>{group.title}</span>
              <div className={styles.navList}>
                {group.items.map(({ href, label, iconKey }) => {
                  const active = effective === href || effective.startsWith(`${href}/`);
                  const prefetch = () => {
                    if (href === pathname || prefetched.current.has(href)) return;
                    prefetched.current.add(href);
                    router.prefetch(href);
                  };
                  return (
                    <Link
                      key={href}
                      href={href}
                      className={styles.navLink}
                      aria-current={active ? "page" : undefined}
                      onPointerEnter={prefetch}
                      onFocus={prefetch}
                      onClick={(event) => {
                        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
                        if (href !== pathname) setPendingHref(href);
                      }}
                    >
                      <SiteIcon iconKey={iconKey} size={15} className={styles.navIcon} />
                      <span>{label}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>
        {footer}
      </div>
    </>
  );
}
