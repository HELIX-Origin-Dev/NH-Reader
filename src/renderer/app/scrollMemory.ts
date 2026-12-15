/**
 * Per-route scroll-position memory for the shell's content region.
 *
 * Positions are keyed by route hash. Saving must happen at `hashchange`
 * time (outgoing page still mounted, scrollTop unclamped) — saving after
 * render is too late because the browser clamps scrollTop to the new
 * page's height first. Continuous saves from scroll events are guarded:
 * never save for a hash that no longer matches `location.hash` (the
 * clamp event after navigation), and never while a restore for that
 * hash is pending (its clamp-to-0 would erase the target).
 */
export interface ScrollMemory {
  save(hash: string, scrollTop: number): void;
  targetFor(hash: string): number;
  has(hash: string): boolean;
}

export function createScrollMemory(): ScrollMemory {
  const positions = new Map<string, number>();
  return {
    save(hash, scrollTop) {
      if (hash) positions.set(hash, scrollTop);
    },
    targetFor(hash) {
      return positions.get(hash) ?? 0;
    },
    has(hash) {
      return positions.has(hash);
    },
  };
}

/** Guard for continuous (scroll-event) saves. See module header. */
export function shouldSaveScroll(args: {
  /** Hash the save would be keyed by (the render-current hash). */
  key: string;
  /** `window.location.hash` at event time. */
  locationHash: string;
  /** Hash with a restore currently pending, if any. */
  restoringHash: string | null;
}): boolean {
  if (!args.key) return false;
  if (args.locationHash !== args.key) return false;
  if (args.restoringHash !== null && args.restoringHash === args.key) return false;
  return true;
}
