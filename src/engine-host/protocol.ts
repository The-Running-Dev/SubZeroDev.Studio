import type { ActionParams, CheckResult, IncludeResolution, PlaytestError, PlaytestView, PortableCampaign, Result, ResultReport, Revision, Script } from "../shared/contract.js";

/** Main to engine host. Every request carries an id; its reply carries it back. */
export type HostRequest =
  | {
      readonly id: number;
      readonly type: "check";
      readonly windowId: number;
      readonly revision: Revision;
      readonly document: unknown;
      readonly included: readonly IncludeResolution[];
    }
  | {
      readonly id: number;
      readonly type: "start-playtest";
      readonly windowId: number;
      readonly revision: Revision;
      readonly document: PortableCampaign;
      readonly included: readonly PortableCampaign[];
      readonly seed?: string;
    }
  | { readonly id: number; readonly type: "playtest-act"; readonly windowId: number; readonly actionId: string; readonly params?: ActionParams }
  | { readonly id: number; readonly type: "playtest-report"; readonly windowId: number; readonly report: ResultReport }
  | { readonly id: number; readonly type: "playtest-script"; readonly windowId: number }
  | { readonly id: number; readonly type: "stop-playtest"; readonly windowId: number };

/** Engine host to main. */
export type HostReply =
  | { readonly id: number; readonly type: "check"; readonly result: CheckResult }
  | { readonly id: number; readonly type: "playtest"; readonly result: Result<PlaytestView, PlaytestError> }
  | { readonly id: number; readonly type: "script"; readonly result: Result<Script, PlaytestError> }
  | { readonly id: number; readonly type: "stopped" };
