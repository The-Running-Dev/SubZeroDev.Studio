// Starts the real application under Electron (`probe.mjs`) and checks what its window shows against
// the engine called directly under Node. Needs a build: `npm test` builds first.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  buildValidatedContentRegistry,
  fromPortable,
  simulationKind,
  storyGraphKind,
  worldGraphKind,
  type KindRegistry,
  type PortableCampaign,
} from "@the-running-dev/game-engine";
import { checkCampaignReachability } from "@the-running-dev/game-engine/authoring";
import { HOLLOW_MOON_PATH, readHollowMoon, writeFiles } from "../support.ts";

const electron = createRequire(import.meta.url)("electron") as string;
const probe = fileURLToPath(new URL("./probe.mjs", import.meta.url));

interface ShownFinding {
  readonly stage: string;
  readonly severity: string;
  readonly code: string | null;
  readonly message: string;
}

interface ShownWindow {
  readonly state: string;
  readonly status: string;
  readonly findings: readonly ShownFinding[];
}

interface ProbeReport {
  readonly contextIsolation: boolean;
  readonly nodeIntegration: boolean;
  readonly typeofRequire: string;
  readonly typeofProcess: string;
  readonly typeofStudio: string;
  readonly format1: ShownWindow;
  readonly whileChecking: { milliseconds: number; result: unknown; stateAfter: string };
  readonly utilityProcesses: readonly string[];
  readonly hollowMoon: ShownWindow;
}

function runProbe(files: Record<string, string>): Promise<ProbeReport> {
  const env: NodeJS.ProcessEnv = { ...process.env, STUDIO_PROBE_FILES: JSON.stringify(files) };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(electron, [probe], { env, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString("utf8")));
  child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString("utf8")));
  return new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => {
      const line = output.split(/\r?\n/).find((text) => text.startsWith("PROBE:"));
      if (code === 0 && line) resolve(JSON.parse(line.slice("PROBE:".length)) as ProbeReport);
      else reject(new Error(`The probe exited with ${code}:\n${output}`));
    });
  });
}

/** What S1.1 compares against: the engine's own functions on the same file, without Studio. */
function expectedFindings(): ShownFinding[] {
  const { built } = fromPortable(readHollowMoon() as unknown as PortableCampaign);
  const kinds: KindRegistry = { "story-graph": storyGraphKind, simulation: simulationKind, "world-graph": worldGraphKind };
  const registry = buildValidatedContentRegistry([built], kinds);
  const describe = (issue: { code: string; path?: string; details?: unknown }) =>
    `${issue.code}${issue.path === undefined ? "" : ` at ${issue.path}`}${issue.details === undefined ? "" : ` ${JSON.stringify(issue.details)}`}`;
  const engine = [
    ...registry.errors.map((issue) => ({ stage: "engine", severity: "error", code: issue.code, message: describe(issue) })),
    ...registry.warnings.map((issue) => ({ stage: "engine", severity: "warning", code: issue.code, message: describe(issue) })),
  ];
  const report = checkCampaignReachability(built);
  const bound = report.bounded ? ` within the search bound of ${report.exploredStates} states` : "";
  const reachability: ShownFinding[] = [];
  for (const ending of report.endings) {
    if (ending.status === "unreachable")
      reachability.push({ stage: "reachability", severity: "error", code: null, message: `Ending "${ending.endingId}" at node "${ending.nodeId}" is unreachable.` });
    if (ending.status === "unknown")
      reachability.push({ stage: "reachability", severity: "warning", code: null, message: `Ending "${ending.endingId}" at node "${ending.nodeId}" was not shown reachable${bound}.` });
  }
  for (const choice of report.choiceRequirements) {
    if (choice.status === "unsatisfiable")
      reachability.push({ stage: "reachability", severity: "error", code: null, message: `Choice "${choice.choiceId}" at node "${choice.nodeId}" has a requirement that can never hold.` });
    if (choice.status === "unknown")
      reachability.push({ stage: "reachability", severity: "warning", code: null, message: `Choice "${choice.choiceId}" at node "${choice.nodeId}" was not shown satisfiable${bound}.` });
  }
  return [...engine, ...reachability];
}

describe("the Studio window", () => {
  it("opens and checks campaigns in a window without Node (S1.1, S1.2, S1.3, S1.7)", { timeout: 240_000 }, async () => {
    const folder = writeFiles({ "format1.json": '{"formatVersion": 1}' });
    const missing = join(folder, "missing.json");
    const running = runProbe({ format1: join(folder, "format1.json"), hollowMoon: HOLLOW_MOON_PATH, missing });
    // Computed while the application runs; Hollow Moon's bounded search takes tens of seconds.
    const expected = expectedFindings();
    const report = await running;

    // S1.7: the window has no Node.
    expect(report.contextIsolation).toBe(true);
    expect(report.nodeIntegration).toBe(false);
    expect(report.typeofRequire).toBe("undefined");
    expect(report.typeofProcess).toBe("undefined");
    expect(report.typeofStudio).toBe("object");

    // S1.3: a format-1 file is refused, with schema findings, and named as predating format 2.
    expect(report.format1.state).toBe("rejected");
    expect(report.format1.status).toContain("predates campaign format 2");
    expect(report.format1.findings.filter((finding) => finding.stage === "schema").length).toBeGreaterThanOrEqual(1);

    // S1.2: while the engine host checks Hollow Moon, a call the main process answers itself returns in time.
    expect(report.utilityProcesses).toContain("node.mojom.NodeService");
    expect(report.whileChecking.stateAfter).toBe("checking");
    expect(report.whileChecking.result).toEqual({ ok: false, error: { kind: "file", error: { kind: "not-found", path: missing } } });
    expect(report.whileChecking.milliseconds).toBeLessThan(250);

    // S1.1: the window shows exactly the engine's own findings, in count, code and message.
    expect(report.hollowMoon.state).toBe("opened");
    const shown = report.hollowMoon.findings.filter((finding) => finding.stage === "engine" || finding.stage === "reachability");
    expect(shown).toEqual(expected);
  });
});
