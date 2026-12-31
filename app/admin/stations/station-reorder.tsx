"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { showFeedback } from "@/components/feedback-popup";
import { useI18n } from "@/components/i18n";
import { reorderStationsAction } from "./actions";
import styles from "../admin.module.css";

/**
 * Long-press (touch) or press-and-drag (mouse) the row handle to reorder
 * platforms. The new order is saved as the stations' sort_order values.
 */
export function StationReorder({ containerId }: { containerId: string }) {
  const router = useRouter();
  const { t } = useI18n();
  const pendingRef = useRef(false);

  useEffect(() => {
    const tbody = document.getElementById(containerId);
    if (!tbody) return;
    const rows = () => Array.from(tbody.querySelectorAll<HTMLTableRowElement>("tr[data-station-id]"));

    let dragRow: HTMLTableRowElement | null = null;
    let pointerId: number | null = null;
    let changed = false;
    let longPressTimer: number | null = null;
    let startX = 0;
    let startY = 0;
    let cancelPress: ((event: PointerEvent) => void) | null = null;

    const clearTimer = () => {
      if (longPressTimer !== null) {
        window.clearTimeout(longPressTimer);
        longPressTimer = null;
      }
      if (cancelPress) {
        window.removeEventListener("pointermove", cancelPress);
        cancelPress = null;
      }
    };

    const saveOrder = () => {
      if (pendingRef.current) return;
      const ids = rows().map((row) => row.dataset.stationId ?? "").filter(Boolean);
      if (ids.length < 2) return;
      pendingRef.current = true;
      const data = new FormData();
      data.set("order", JSON.stringify(ids));
      void reorderStationsAction(data).then((result) => {
        pendingRef.current = false;
        if (result?.error) {
          showFeedback({ tone: "error", message: result.error });
          router.refresh();
          return;
        }
        showFeedback({ tone: "success", message: t("排序已保存。", "Order saved.") });
        router.refresh();
      }).catch(() => {
        pendingRef.current = false;
        showFeedback({ tone: "error", message: t("排序保存失败，请刷新后重试。", "Could not save the order. Refresh and try again.") });
      });
    };

    const onMove = (event: PointerEvent) => {
      if (!dragRow || event.pointerId !== pointerId) return;
      event.preventDefault();
      const element = document.elementFromPoint(event.clientX, event.clientY);
      const over = element?.closest("tr[data-station-id]") as HTMLTableRowElement | null;
      if (!over || over === dragRow || over.parentElement !== tbody) return;
      const rect = over.getBoundingClientRect();
      if (event.clientY < rect.top + rect.height / 2) tbody.insertBefore(dragRow, over);
      else tbody.insertBefore(dragRow, over.nextSibling);
      changed = true;
    };

    const onEnd = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
      if (dragRow) dragRow.classList.remove(styles.dragging);
      dragRow = null;
      pointerId = null;
      if (changed) saveOrder();
    };

    const beginDrag = (row: HTMLTableRowElement, pointer: number) => {
      dragRow = row;
      pointerId = pointer;
      changed = false;
      row.classList.add(styles.dragging);
      window.addEventListener("pointermove", onMove, { passive: false });
      window.addEventListener("pointerup", onEnd);
      window.addEventListener("pointercancel", onEnd);
    };

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      const handle = target?.closest("[data-station-drag-handle]") as HTMLElement | null;
      if (!handle) return;
      const row = handle.closest("tr[data-station-id]") as HTMLTableRowElement | null;
      if (!row) return;
      if (event.pointerType === "mouse") {
        if (event.button !== 0) return;
        event.preventDefault();
        beginDrag(row, event.pointerId);
        return;
      }
      // Touch and pen: hold briefly before dragging so normal scrolling still works.
      event.preventDefault();
      const pointer = event.pointerId;
      startX = event.clientX;
      startY = event.clientY;
      clearTimer();
      cancelPress = (moveEvent: PointerEvent) => {
        if (moveEvent.pointerId !== pointer) return;
        if (Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) > 8) clearTimer();
      };
      window.addEventListener("pointermove", cancelPress);
      longPressTimer = window.setTimeout(() => {
        longPressTimer = null;
        if (cancelPress) {
          window.removeEventListener("pointermove", cancelPress);
          cancelPress = null;
        }
        beginDrag(row, pointer);
      }, 350);
    };

    const onPointerUpBeforeDrag = (event: PointerEvent) => {
      if (longPressTimer !== null) clearTimer();
      void event;
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      const target = event.target as HTMLElement | null;
      const handle = target?.closest("[data-station-drag-handle]");
      if (!handle) return;
      const row = handle.closest("tr[data-station-id]") as HTMLTableRowElement | null;
      if (!row) return;
      const sibling = (event.key === "ArrowUp" ? row.previousElementSibling : row.nextElementSibling) as HTMLTableRowElement | null;
      if (!sibling || !sibling.matches("tr[data-station-id]")) return;
      event.preventDefault();
      if (event.key === "ArrowUp") tbody.insertBefore(row, sibling);
      else tbody.insertBefore(sibling, row);
      saveOrder();
      const movedHandle = row.querySelector<HTMLElement>("[data-station-drag-handle]");
      movedHandle?.focus();
    };

    tbody.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointerup", onPointerUpBeforeDrag);
    window.addEventListener("pointercancel", onPointerUpBeforeDrag);
    tbody.addEventListener("keydown", onKeyDown);
    return () => {
      clearTimer();
      tbody.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerup", onPointerUpBeforeDrag);
      window.removeEventListener("pointercancel", onPointerUpBeforeDrag);
      tbody.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
    };
  }, [containerId, router, t]);

  return null;
}
