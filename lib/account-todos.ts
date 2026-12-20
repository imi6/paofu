import type { BindingView } from "./binding-types";
import type { MarketStation } from "./portal-types";
import type { BoardSnapshot } from "./visit-changes";

// memberBindings is scoped to one member; an active binding blocks another submission.
export function bindingTodos(bindings: BindingView[]) {
  const active = new Set<string>();
  let pending = 0;
  for (const { stationId, status } of bindings) {
    if (status === "pending") pending++;
    if (status === "pending" || status === "approved") active.add(stationId);
  }
  const retryable = bindings.filter(b => b.status === "rejected" && !active.has(b.stationId));
  return { pending, retryable };
}

export function resumedFollowCount(previous: BoardSnapshot | null, stations: MarketStation[], ids: string[]) {
  if (!previous || !ids.length) return 0;
  const followed = new Set(ids);
  const resumed = new Set<string>();
  for (const { id, collectionStatus } of stations) {
    // A change in seat availability alone is not a change in intake.
    if (followed.has(id) && previous.rows[id]?.status === "paused" && collectionStatus === "collecting") {
      resumed.add(id);
    }
  }
  return resumed.size;
}
