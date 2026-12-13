// When a dirty window writes its recovery copy: within 30 s of an unsaved edit, and at most once per
// 30 s (S9.1). Pure: the timers and the clock are passed in, so the tests drive them.
import type { Timers } from "./checks.js";

/** The code of the warning a failed recovery write shows. */
export const RECOVERY_WARNING = "studio-recovery";

/** What the offer to restore a copy calls its campaign: the file's name, or "New campaign" when it has none. */
export function recoveryName(campaignPath: string | null): string {
  if (campaignPath === null) return "New campaign";
  return campaignPath.split(/[\\/]/).pop() || campaignPath;
}

/** The most work a crash can lose, and the least time between two writes. */
export const RECOVERY_INTERVAL_MILLISECONDS = 30_000;
/** How long a first write waits, so a burst of typing is one write, not one per key. */
export const RECOVERY_SETTLE_MILLISECONDS = 1_000;

export interface RecoveryScheduler {
  /** An unsaved edit: write the copy once the interval since the last write has passed. */
  edited(): void;
  /** The campaign was saved: the write waiting has nothing to keep. */
  saved(): void;
  dispose(): void;
}

export function createRecoveryScheduler(write: () => void, timers: Timers, now: () => number): RecoveryScheduler {
  let lastWrite = Number.NEGATIVE_INFINITY;
  let pending: unknown = null;
  const cancel = () => {
    if (pending !== null) timers.clearTimeout(pending);
    pending = null;
  };
  return {
    edited() {
      // A write is already waiting: it writes the document as it is when it fires, this edit included.
      if (pending !== null) return;
      const delay = Math.max(RECOVERY_SETTLE_MILLISECONDS, lastWrite + RECOVERY_INTERVAL_MILLISECONDS - now());
      pending = timers.setTimeout(() => {
        pending = null;
        lastWrite = now();
        write();
      }, delay);
    },
    saved: cancel,
    dispose: cancel,
  };
}
