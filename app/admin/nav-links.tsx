"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { SiteIcon } from "@/components/icon-provider";
import type { IconKey } from "@/lib/icon-catalog";
import styles from "./admin.module.css";

export interface AdminNavItem {
  href: string;
  label: string;
  iconKey: IconKey;
}

export function AdminNavLinks({ items }: { items: AdminNavItem[] }) {
  const pathname = usePathname();
  const router = useRouter();
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  const prefetched = useRef<Set<string>>(new Set());

  useEffect(() => {
    setPendingHref(null);
  }, [pathname]);

  useEffect(() => {
    if (!pendingHref) return;
    const timer = window.setTimeout(() => setPendingHref(null), 5000);
    return () => window.clearTimeout(timer);
  }, [pendingHref]);

  const effective = pendingHref ?? pathname;

  return (
    <>
      {items.map(({ href, label, iconKey }) => {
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
            <SiteIcon iconKey={iconKey} size={14} className={styles.navIcon} />
            {label}
          </Link>
        );
      })}
    </>
  );
}
