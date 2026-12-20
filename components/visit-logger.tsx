"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";

export function VisitLogger() {
  const pathname = usePathname();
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
      keepalive: true,
    })
      .then((response) => {
        if (!response.ok) lastLoggedPath.current = "";
      })
      .catch(() => {
        lastLoggedPath.current = "";
      });
  }, [pathname]);

  return null;
}
