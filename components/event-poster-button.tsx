"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { useI18n } from "@/components/i18n";
import { Icon } from "@/components/portal-icons";
import type { EventPosterData } from "./event-poster";

const EventPoster = dynamic(() => import("./event-poster").then(module => module.EventPoster), { ssr: false });

export function EventPosterButton({ event, station, compact }: EventPosterData & { compact?: boolean }) {
  const { t } = useI18n();
  const [selection, openEventPoster] = useState<EventPosterData | null>(null);
  if (event.kind !== "price" || !event.after) return null;

  return (
    <>
      <button
        type="button"
        className={compact ? "pf-textlink" : "pf-btn pf-secondary"}
        aria-haspopup="dialog"
        onClick={() => openEventPoster({ event, station })}
      >
        <Icon name="poster" size={14} />{t("生成快讯图", "Create bulletin image")}
      </button>
      {selection && <EventPoster {...selection} onClose={() => openEventPoster(null)} />}
    </>
  );
}
