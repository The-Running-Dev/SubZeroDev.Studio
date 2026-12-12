import type { CheckResult, Revision } from "../shared/contract.js";

/** Main to engine host. Requests carry an id; the reply carries it back. */
export interface CheckRequest {
  readonly id: number;
  readonly type: "check";
  readonly windowId: number;
  readonly revision: Revision;
  readonly document: unknown;
}

/** Engine host to main. */
export interface CheckReply {
  readonly id: number;
  readonly result: CheckResult;
}
