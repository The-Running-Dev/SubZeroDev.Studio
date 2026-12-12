// The contract's shared types (design/20-contract.md). Engine types are imported, never redeclared.
// Only the pieces a landed slice uses are declared here; later slices add theirs.
import type { CampaignCheckReport } from "@the-running-dev/game-engine/authoring";
import type { PortableCampaign } from "@the-running-dev/game-engine";

export type { CampaignCheckReport, PortableCampaign };

export type Revision = number;

export type Result<T, E> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

export type FindingStage = "parse" | "schema" | "include" | "engine" | "reachability" | "internal";

export interface Location {
  readonly pointer: string;
  readonly graphId?: string;
  readonly nodeId?: string;
  readonly tableId?: string;
  readonly rowId?: string;
}

export interface Finding {
  readonly stage: FindingStage;
  readonly severity: "error" | "warning";
  readonly code: string | null;
  readonly message: string;
  readonly location: Location | null;
}

export interface CheckResult {
  readonly revision: Revision;
  readonly findings: readonly Finding[];
  readonly reachability: CampaignCheckReport | null;
}

export interface LoadedFile {
  readonly path: string;
  readonly document: unknown;
  readonly digest: string | null;
}

export type FileError =
  | { readonly kind: "not-found"; readonly path: string }
  | { readonly kind: "access-denied"; readonly path: string }
  | { readonly kind: "busy"; readonly path: string }
  | { readonly kind: "not-json"; readonly path: string; readonly line: number; readonly column: number; readonly message: string }
  | { readonly kind: "changed-on-disk"; readonly path: string; readonly diskDigest: string }
  | { readonly kind: "no-space"; readonly path: string }
  | { readonly kind: "io"; readonly path: string; readonly code: string };

export interface Layout {
  readonly studioLayout: 1;
  readonly campaignId: string;
  readonly graphs: Readonly<Record<string, Readonly<Record<string, { readonly x: number; readonly y: number }>>>>;
}

export interface RecoveryEntry {
  readonly studioRecovery: 1;
  readonly key: string;
  readonly campaignPath: string | null;
  readonly writtenAt: string;
  readonly document: PortableCampaign;
}

export interface OpenedCampaign {
  readonly path: string;
  readonly document: PortableCampaign;
  readonly digest: string;
  readonly layout: Layout | null;
  readonly recovery: RecoveryEntry | null;
  readonly findings: CheckResult;
}

export type StudioError =
  | { readonly kind: "file"; readonly error: FileError }
  | { readonly kind: "not-a-campaign"; readonly findings: readonly Finding[] }
  | { readonly kind: "already-open"; readonly path: string };

/** The window side of `bridge`. S1 lands `openDialog`, `openPath` and `check`; later slices add the rest. */
export interface StudioApi {
  openDialog(): Promise<Result<OpenedCampaign | null, StudioError>>;
  openPath(path: string): Promise<Result<OpenedCampaign, StudioError>>;
  check(document: PortableCampaign, revision: Revision): Promise<Result<CheckResult, StudioError>>;
}
