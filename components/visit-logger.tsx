"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";

export function VisitLogger() {
  const pathname = usePathname();
  const router = useRouter();
  const lastLoggedPath = useRef("");

  useEffect(() => {
    if (
      !pathname ||
      (pathname !== "/" && !pathname.startsWith("/stations/")) ||
      lastLoggedPath.current === pathname
    ) {
      return;
    }

    lastLoggedPath.current = pathname;
    fetch("/api/public/visits", {
      method: "POST",
    })
      .then((response) => {
        if (response.ok) router.refresh();
        else lastLoggedPath.current = "";
      })
      .catch(() => {
        lastLoggedPath.current = "";
      });
  }, [pathname, router]);

  return null;
}
