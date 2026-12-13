// Starts the real application under Electron (`probe.mjs`) and checks what its window shows against
// the engine called directly under Node. Needs a build: `npm test` builds first.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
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
import { checkCampaignReachability, createPlaytest } from "@the-running-dev/game-engine/authoring";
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

/** Where a finding's jump left the window: the canvas's and the editor's selection, and whether the scene's form is on screen. */
interface Jumped {
  canvasSelected: string | null;
  formSelected: string | null;
  formOnScreen: boolean;
  selection: string;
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
  readonly edit: { titleOpened: string; titleEdited: string; titleSaved: string; textUndone: string; titleUndone: string };
  readonly playtest: {
    readonly seed: string;
    readonly revision: string;
    readonly pending: string | null;
    readonly texts: readonly string[];
    readonly staleAfterEdit: string;
    readonly textAfterEdit: string;
    readonly startDisabledWhileUnchecked: boolean;
    readonly restarted: { revision: string; stale: string; seed: string; text: string };
  };
  readonly broken: {
    window: ShownWindow;
    startDisabled: boolean;
    paneAfterMenu: { state: string; status: string };
    jump: { errors: { code: string | null; nodeId: string | null }[]; unreachableButtons: number; before: Jumped; after: Jumped };
  };
  readonly graph: {
    readonly nodes: number;
    readonly lines: number;
    readonly townBefore: { x: number; y: number };
    readonly townDragged: { x: number; y: number };
    readonly dirtyAfterDrag: boolean;
    readonly nodesAfterAdd: number;
    readonly sidecar: unknown;
    readonly reopened: { town: { x: number; y: number }; nodes: number; window: ShownWindow };
  };
  readonly badLayout: { window: ShownWindow; nodes: number };
}

/** S4's route under Node: the same campaign and seed, the import reported with 100 hit points, then the road. */
async function nodePlaytest(document: PortableCampaign, seed: string): Promise<string[]> {
  const created = createPlaytest([fromPortable(document).built]);
  if (!created.ok || !created.value) throw new Error("Hollow Moon did not build");
  const { client, sessions } = created.value;
  const session = await client.createSession({ campaignId: document.campaign.id, seed });
  const texts = [session.text];
  const pending = await sessions.pendingResult(session.value.sessionId);
  if (pending === null) throw new Error("Hollow Moon starts waiting on its import");
  const values: Record<string, string | number | boolean> = {};
  for (const [name, decl] of Object.entries(pending.values)) {
    values[name] = name === "hp" ? 100 : decl.type === "int" ? decl.min : decl.type === "bool" ? false : (decl.values[0] ?? "");
  }
  await sessions.reportResult(session.value.sessionId, { resultId: pending.resultId, ticket: pending.ticket, values });
  texts.push((await client.getScene(session.value.sessionId)).text);
  texts.push((await client.submitAction(session.value.sessionId, "travel-road")).text);
  return texts;
}

function runProbe(files: Record<string, string>): Promise<ProbeReport> {
  const env: NodeJS.ProcessEnv = { ...process.env, STUDIO_PROBE_FILES: JSON.stringify(files) };
  delete env.ELECTRON_RUN_AS_NODE;
  // A user-data folder of its own, so the probe writes no recovery copy into the author's.
  const child = spawn(electron, [probe, `--user-data-dir=${writeFiles({})}`], { env, stdio: ["ignore", "pipe", "pipe"] });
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
  it("opens, checks, edits, plays and lays out campaigns in a window without Node (S1.1, S1.2, S1.3, S1.7, S3, S4, S5)", { timeout: 540_000 }, async () => {
    const original = readFileSync(HOLLOW_MOON_PATH, "utf8");
    const broken = readHollowMoon() as { campaign: { content: { startNodeId: string; nodes: Record<string, { textKey: string }> } } };
    broken.campaign.content.startNodeId = "nowhere";
    // S6.3: an error in the last scene, whose form starts below the fold.
    const lastScene = broken.campaign.content.nodes["beacon-lit"];
    if (lastScene === undefined) throw new Error("Hollow Moon has no beacon-lit scene");
    lastScene.textKey = "hollow-moon.beacon-lit.no-such-text";
    const folder = writeFiles({
      "format1.json": '{"formatVersion": 1}',
      "editable.campaign.json": original,
      "broken.campaign.json": JSON.stringify(broken),
      "laid.campaign.json": original,
      "bad-layout.campaign.json": original,
      "bad-layout.studio.json": JSON.stringify({ studioLayout: 2, campaignId: "hollow-moon", graphs: { story: { town: { x: 1, y: 2 } } } }),
    });
    const missing = join(folder, "missing.json");
    const editable = join(folder, "editable.campaign.json");
    const running = runProbe({
      format1: join(folder, "format1.json"),
      hollowMoon: HOLLOW_MOON_PATH,
      missing,
      editable,
      broken: join(folder, "broken.campaign.json"),
      laid: join(folder, "laid.campaign.json"),
      badLayout: join(folder, "bad-layout.campaign.json"),
    });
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

    // S3: an edit marks the window dirty, Save writes it and clears the mark, Undo restores the text.
    const saved = JSON.parse(readFileSync(editable, "utf8")) as PortableCampaign;
    const before = readHollowMoon() as unknown as PortableCampaign;
    expect(report.edit.titleOpened).toBe("editable.campaign.json — SubZeroDev Studio");
    expect(report.edit.titleEdited).toBe("● editable.campaign.json — SubZeroDev Studio");
    expect(report.edit.titleSaved).toBe("editable.campaign.json — SubZeroDev Studio");
    expect(saved.strings["hollow-moon.town.text"]).toBe("The town, edited.");
    expect(saved).toEqual({ ...before, strings: { ...before.strings, "hollow-moon.town.text": "The town, edited." } });
    expect(readFileSync(editable, "utf8").endsWith("}\n")).toBe(true);
    expect(report.edit.textUndone).toBe(before.strings["hollow-moon.town.text"]);
    expect(report.edit.titleUndone).toBe("● editable.campaign.json — SubZeroDev Studio");

    // S4.1 and S4.2 through the window: the start scene, the import reported through the form, and
    // the road, each exactly the TextClient's text for the same campaign and seed under Node.
    expect(report.playtest.pending).toBe("import");
    expect(report.playtest.texts).toEqual(await nodePlaytest(before, report.playtest.seed));
    // S4.4: an edit marks the playtest stale and leaves its scene; start waits for the edit's check;
    // the restart plays the new revision.
    expect(report.playtest.staleAfterEdit).toBe("true");
    expect(report.playtest.textAfterEdit).toBe(report.playtest.texts[2]);
    expect(report.playtest.startDisabledWhileUnchecked).toBe(true);
    expect(Number(report.playtest.restarted.revision)).toBeGreaterThan(Number(report.playtest.revision));
    expect(report.playtest.restarted.stale).toBe("false");
    const edited = { ...before, strings: { ...before.strings, "hollow-moon.town.text": "The town, edited again." } };
    expect(report.playtest.restarted.text).toBe((await nodePlaytest(edited, report.playtest.restarted.seed))[0]);

    // S4.3: a campaign with an error opens, its start control is disabled, and F5 sends nothing:
    // had it been sent, the shell's own gate would have answered not-valid into the pane.
    expect(report.broken.window.state).toBe("opened");
    expect(report.broken.window.findings.some((finding) => finding.severity === "error")).toBe(true);
    expect(report.broken.startDisabled).toBe(true);
    expect(report.broken.paneAfterMenu).toEqual({ state: "idle", status: "" });

    // S6.3: the error in the last scene is a button; clicking it selects that scene on the canvas and
    // brings its form on screen. The dangling start id names no scene, so it is not a button. With no
    // start, all 85 scenes are unreachable, and each of those warnings is a button to its scene.
    expect(report.broken.jump.errors).toEqual([
      { code: "dangling_reference", nodeId: null },
      { code: "missing_string_key", nodeId: "beacon-lit" },
    ]);
    expect(report.broken.jump.unreachableButtons).toBe(85);
    expect(report.broken.jump.before).toEqual({ canvasSelected: null, formSelected: null, formOnScreen: false, selection: "" });
    expect(report.broken.jump.after).toEqual({ canvasSelected: "beacon-lit", formSelected: "beacon-lit", formOnScreen: true, selection: "Selected: beacon-lit" });

    // S5.1 in the window: one node per scene and one line per transition.
    expect(report.graph.nodes).toBe(85);
    expect(report.graph.lines).toBe(699);
    // S5.4: the dragged node moved by the mouse's distance, the layout alone does not dirty the
    // campaign, and the save wrote the sidecar with that position; reopening puts it back there.
    expect(report.graph.townDragged).toEqual({ x: report.graph.townBefore.x + 40, y: report.graph.townBefore.y + 32 });
    expect(report.graph.dirtyAfterDrag).toBe(false);
    expect(report.graph.nodesAfterAdd).toBe(86);
    expect(report.graph.sidecar).toEqual({ studioLayout: 1, campaignId: "hollow-moon", graphs: { story: { town: report.graph.townDragged } } });
    const laid = JSON.parse(readFileSync(join(folder, "laid.campaign.json"), "utf8")) as PortableCampaign;
    expect(laid.strings["hollow-moon.scene.text"]).toBe("");
    expect(report.graph.reopened.town).toEqual(report.graph.townDragged);
    expect(report.graph.reopened.nodes).toBe(86);
    expect(report.graph.reopened.window.findings.filter((finding) => finding.code === "studio-layout")).toEqual([]);

    // S5.5: an unreadable sidecar opens the campaign with automatic layout and exactly one warning.
    expect(report.badLayout.window.state).toBe("opened");
    expect(report.badLayout.nodes).toBe(85);
    const layoutWarnings = report.badLayout.window.findings.filter((finding) => finding.code === "studio-layout");
    expect(layoutWarnings).toHaveLength(1);
    expect(layoutWarnings[0]).toMatchObject({ stage: "internal", severity: "warning" });
  });
});
