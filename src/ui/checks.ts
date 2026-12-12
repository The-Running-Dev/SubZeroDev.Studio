// When the window asks the engine host to check, and which answers it shows. Pure: the timer
// functions are passed in, so the tests drive them with fake timers.
import type { Revision } from "../shared/contract.js";

/** How long the window waits after the last edit before it checks (the design's *Editing and checking*). */
export const CHECK_DELAY_MILLISECONDS = 300;

export interface CheckScheduler {
  /** An edit made `revision` current: check it once no further edit comes for the delay. */
  edited(revision: Revision): void;
  /** True when an answer for `revision` may be shown: it is still the revision the window holds. */
  isCurrent(revision: Revision): boolean;
  dispose(): void;
}

export interface Timers {
  readonly setTimeout: (run: () => void, milliseconds: number) => unknown;
  readonly clearTimeout: (handle: unknown) => void;
}

export function createCheckScheduler(check: (revision: Revision) => void, timers: Timers, delay = CHECK_DELAY_MILLISECONDS): CheckScheduler {
  let current: Revision | null = null;
  let pending: unknown = null;
  const cancel = () => {
    if (pending !== null) timers.clearTimeout(pending);
    pending = null;
  };
  return {
    edited(revision) {
      current = revision;
      cancel();
      pending = timers.setTimeout(() => {
        pending = null;
        check(revision);
      }, delay);
    },
    isCurrent: (revision) => revision === current,
    dispose: cancel,
  };
}
