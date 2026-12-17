// The assistant view: the author asks about the selected scene, a model on this computer answers, and
// what it proposes is shown beside what the scene says now. Nothing is applied until the author accepts,
// and then it is one edit (invariants 30 and 34). Asking, cancelling, failing and discarding change nothing.
import { applyOperations } from "../document/patch.js";
import { additionKind, assistantRequest, assistantTargets, assistantTexts, assistantVariables, canAddScene, choiceLabel, closableChoices, MAX_VARIABLES, needWords, proposalOf, type Adding, type Proposal, type ProposedEnding, type ProposedRequirement, type ProposedScene } from "../document/assistant.js";
import type { AssistantEffect, AssistantNewEnding, AssistantNewScene, AssistantRequirement, AssistantVariable, AssistantReply, AssistantSettings, AssistantTurn, Edit, Finding, OpenCampaign, PortableCampaign, Revision, StudioApi, StudioError } from "../shared/contract.js";

/**
 * The errors `after` has that `before` does not: a finding is the same one if it has the same stage, code and place.
 * An `internal` error is never the same one: it says the check did not run, not that the campaign is unchanged.
 */
export function newErrors(before: readonly Finding[], after: readonly Finding[]): Finding[] {
  const key = (finding: Finding): string => `${finding.stage}|${finding.code ?? ""}|${finding.location?.pointer ?? ""}`;
  const known = new Set(before.filter((finding) => finding.severity === "error").map(key));
  return after.filter((finding) => finding.severity === "error" && (finding.stage === "internal" || !known.has(key(finding))));
}

/** What stands between a proposal and Accept: null when nothing does, else the reason, in words. */
export function whyNotAccepted(asked: Revision, now: Revision | null, copy: "none" | "checking" | "unchecked" | readonly Finding[]): string | null {
  if (now !== asked) return "The campaign changed after this was asked, so the proposal no longer fits it. Discard it and ask again.";
  if (copy === "none") return "Nothing is kept, so there is nothing to accept. Keep at least one text, the new scene, the new ending or the new requirement, or discard.";
  if (copy === "checking") return "Checking the changed copy…";
  if (copy === "unchecked") return "Studio could not check the changed copy, so it is not offered.";
  // An internal error means the check itself did not run (the engine host was lost), whatever the original showed.
  if (copy.some((finding) => finding.stage === "internal" && finding.severity === "error")) return "Studio could not check the changed copy, so it is not offered.";
  const [first] = copy;
  if (first !== undefined) return `The changed copy would have an error the campaign does not have: ${first.message}`;
  return null;
}

/** The closing line of a scene that changes no variable. */
export const NO_VARIABLES_LINE = "The new scene holds only text and choices. It sets no variables.";

/** Names an effect of a drafted choice: the new choice (`"new"`) or the n-th choice of the new scene, and its place in that choice's list. */
export function effectKey(choice: "new" | number, index: number): string {
  return `${choice}.${index}`;
}

/** An effect by the variable's label (its name when it has none) and amount. */
export function effectText(effect: AssistantEffect, variables: readonly AssistantVariable[]): string {
  const found = variables.find((variable) => variable.name === effect.variable);
  const name = found?.label ?? effect.variable;
  if (effect.change === "add") return `Add ${String(effect.value)} to ${name}`;
  if (effect.change === "subtract") return `Subtract ${String(effect.value)} from ${name}`;
  return `Set ${name} to ${String(effect.value)}`;
}

/** The scene without the effects the author left out (their keys are `effectKey`s). */
export function withoutLeft(scene: AssistantNewScene, left: ReadonlySet<string>): AssistantNewScene {
  const kept = (effects: readonly AssistantEffect[] | undefined, choice: "new" | number): { effects: readonly AssistantEffect[] } | Record<string, never> => {
    const rest = (effects ?? []).filter((_, index) => !left.has(effectKey(choice, index)));
    return rest.length === 0 ? {} : { effects: rest };
  };
  return { label: scene.label, ...kept(scene.effects, "new"), text: scene.text, next: scene.next.map((next, index) => ({ label: next.label, ...kept(next.effects, index), goto: next.goto })) };
}

/** One line of what the view says of a drafted scene; an effect line has its key, and whether it is left out. */
export interface ScenePart {
  readonly text: string;
  readonly effect?: string;
  readonly left?: boolean;
}

/**
 * What the view says of a scene the assistant drafted, a line each: the choice to it with its effects, its text, each choice
 * with where it goes and its effects, a note beside each subtraction (a player with less can still choose it), a note for an
 * effect that comes more than once (counted over the effects kept), and, when none is kept, that it sets no variables.
 */
export function newSceneParts(scene: AssistantNewScene, id?: string, variables: readonly AssistantVariable[] = [], left: ReadonlySet<string> = new Set()): ScenePart[] {
  const named = id === undefined ? "the new scene" : `the new scene ${id}`;
  const effectParts = (effects: readonly AssistantEffect[] | undefined, choice: "new" | number): ScenePart[] =>
    (effects ?? []).map((effect, index) => {
      const key = effectKey(choice, index);
      const out = left.has(key);
      const name = variables.find((variable) => variable.name === effect.variable)?.label ?? effect.variable;
      const note = effect.change === "subtract" && !out ? `. A player with less than ${String(effect.value)} ${name} can still choose this.` : "";
      return { text: `Effect: ${effectText(effect, variables)}${note}`, effect: key, left: out };
    });
  const parts: ScenePart[] = [{ text: `New choice: ${scene.label} (goes to ${named})` }, ...effectParts(scene.effects, "new"), { text: `Text: ${scene.text}` }];
  scene.next.forEach((next, index) => parts.push({ text: `Choice: ${next.label} (goes to ${next.goto})` }, ...effectParts(next.effects, index)));
  const kept = withoutLeft(scene, left);
  const seen = new Map<string, { effect: AssistantEffect; where: string[] }>();
  const note = (effects: readonly AssistantEffect[] | undefined, where: string): void => {
    for (const effect of effects ?? []) {
      if (effect.change === "set") continue;
      const key = `${effect.variable}|${effect.change}|${String(effect.value)}`;
      const entry = seen.get(key) ?? { effect, where: [] };
      entry.where.push(where);
      seen.set(key, entry);
    }
  };
  note(kept.effects, "the new choice");
  kept.next.forEach((next) => note(next.effects, `the choice "${next.label}"`));
  for (const { effect, where } of seen.values()) {
    if (where.length > 1) parts.push({ text: `This comes ${where.length === 2 ? "twice" : `${where.length} times`}: ${effectText(effect, variables)} (on ${[...new Set(where)].join(" and ")}).` });
  }
  const sets = (kept.effects?.length ?? 0) + kept.next.reduce((sum, next) => sum + (next.effects?.length ?? 0), 0);
  if (sets === 0) parts.push({ text: NO_VARIABLES_LINE });
  return parts;
}

/** The same, as plain lines. */
export function newSceneLines(scene: AssistantNewScene, id?: string, variables: readonly AssistantVariable[] = [], left: ReadonlySet<string> = new Set()): string[] {
  return newSceneParts(scene, id, variables, left).map((part) => part.text);
}

/** What the view says of an ending the assistant drafted, a line each: the choice to it, its text and its outcome. */
export function newEndingLines(ending: AssistantNewEnding, id?: string): string[] {
  const named = id === undefined ? "the new ending" : `the new ending ${id}`;
  return [`New choice: ${ending.label} (goes to ${named})`, `Text: ${ending.text}`, `Outcome: ${ending.outcome}`];
}

/**
 * What the view says of a requirement the assistant drafted, a line each: the choice, its needs in words, the reason, what the choice
 * itself adds or takes away on those variables, and, when the choice was the scene's only open one, that no choice would be open.
 */
export function requirementLines(added: AssistantRequirement | ProposedRequirement, document: PortableCampaign, sceneId: string): string[] {
  const variables = assistantVariables(document);
  const name = (variable: string): string => variables.find((candidate) => candidate.name === variable)?.label ?? variable;
  const proposed = added as Partial<ProposedRequirement>;
  const lines = [`Choice: ${proposed.label ?? choiceLabel(document, sceneId, added.choice)}`, `Needs: ${needWords(document, added.needs)}`, `Reason: ${added.reason}`];
  for (const effect of proposed.effects ?? []) {
    lines.push(effect.change === "add" ? `This choice adds ${String(effect.value)} to ${name(effect.variable)}.` : `This choice takes ${String(effect.value)} from ${name(effect.variable)}.`);
  }
  if (proposed.noneAlwaysOpen === true) lines.push("A player could find no open choice in the scene.");
  return lines;
}

/** The texts chosen when a scene is first selected: its own text, if the assistant may change it. */
export function defaultChosen(targets: readonly string[]): string[] {
  return targets.includes("scene.text") ? ["scene.text"] : [];
}

/**
 * Records a finished check of the copy for kept texts, only if no later choice of kept texts has begun since
 * (a check for an earlier choice says nothing about this one). Says whether it was recorded.
 */
export function settle(current: { run: number; copy: unknown }, started: number, copy: "unchecked" | readonly Finding[]): boolean {
  if (current.run !== started) return false;
  current.copy = copy;
  return true;
}

/** The exchanges about one scene, oldest first. */
export function exchangesOf(turns: readonly AssistantTurn[], sceneId: string): AssistantTurn[] {
  return turns.filter((turn) => turn.sceneId === sceneId);
}

/** The conversation without that scene's exchanges. */
export function withoutScene(turns: readonly AssistantTurn[], sceneId: string): AssistantTurn[] {
  return turns.filter((turn) => turn.sceneId !== sceneId);
}

/** The conversation of the scenes that are still in the campaign. */
export function onlyScenes(turns: readonly AssistantTurn[], sceneIds: readonly string[]): AssistantTurn[] {
  return turns.filter((turn) => sceneIds.includes(turn.sceneId));
}

/** What the view says was left out of a request to fit it: earlier exchanges, and linked scenes. Empty when nothing was. */
export function leftOutText(leftOut: { readonly sceneIds: readonly string[]; readonly turns: number }): string {
  const parts: string[] = [];
  if (leftOut.turns === 1) parts.push("1 earlier message and its answer left out to fit.");
  else if (leftOut.turns > 1) parts.push(`${leftOut.turns} earlier messages and their answers left out to fit.`);
  if (leftOut.sceneIds.length > 0) parts.push(`Left out to fit: ${leftOut.sceneIds.join(", ")}.`);
  return parts.join(" ");
}

type Describe = (error: StudioError) => string;

/** What the view holds of one question, from the moment it is sent. */
interface Asked {
  readonly revision: Revision;
  readonly sceneId: string;
  readonly document: PortableCampaign;
  readonly message: string;
}

interface Shown {
  readonly asked: Asked;
  readonly answer: AssistantReply;
  /** The targets the answer proposes new text for, in its order. */
  readonly proposed: readonly string[];
  /** The proposed targets the author keeps. */
  readonly kept: Set<string>;
  /** The scene or ending the answer adds, with the ids it would get; null when the answer adds none. */
  readonly added: ProposedScene | ProposedEnding | ProposedRequirement | null;
  /** Whether the new scene or ending is kept. */
  keptScene: boolean;
  /** The effects of the new scene the author left out, by `effectKey`. */
  readonly left: Set<string>;
  /** The edit of the kept texts and scene, whose copy is checked; null when none is kept. */
  proposal: Proposal | null;
  /** Counts the choices of kept texts, so a check finishing for an earlier one is ignored. */
  run: number;
  /** The check of the campaign as it stands, made once however many choices of kept texts follow. */
  original: Promise<Awaited<ReturnType<StudioApi["check"]>>> | null;
  /** The copy's check: nothing to check, pending, failed to run, or its new errors. */
  copy: "none" | "checking" | "unchecked" | readonly Finding[];
}

export interface AssistantView {
  /** The campaign and selected scene as they stand now. */
  update(campaign: OpenCampaign | null, selected: string | null): void;
  /** Another campaign is shown, or none: whatever was asked or proposed is dropped. */
  reset(): void;
}

type Studio = Pick<StudioApi, "assistantSettings" | "saveAssistantSettings" | "assistantModels" | "askAssistant" | "cancelAssistant" | "check">;

export function createAssistantView(studio: Studio, describeError: Describe, accept: (edit: Edit, revision: Revision) => void): AssistantView {
  const element = <T extends HTMLElement>(id: string): T => {
    const found = document.getElementById(id);
    if (!found) throw new Error(`The page has no #${id}`);
    return found as T;
  };
  const section = element<HTMLElement>("assistant");
  const address = element<HTMLInputElement>("assistant-address");
  const model = element<HTMLSelectElement>("assistant-model");
  const refresh = element<HTMLButtonElement>("assistant-refresh");
  const setup = element<HTMLParagraphElement>("assistant-setup");
  const form = element<HTMLFormElement>("assistant-ask");
  const targetList = element<HTMLDivElement>("assistant-target-list");
  const targetsNone = element<HTMLParagraphElement>("assistant-targets-none");
  const message = element<HTMLTextAreaElement>("assistant-message");
  const newScene = element<HTMLInputElement>("assistant-new-scene");
  const newSceneLabel = element<HTMLLabelElement>("assistant-new-scene-label");
  const newEnding = element<HTMLInputElement>("assistant-new-ending");
  const newEndingLabel = element<HTMLLabelElement>("assistant-new-ending-label");
  const newRequirement = element<HTMLInputElement>("assistant-new-requirement");
  const newRequirementLabel = element<HTMLLabelElement>("assistant-new-requirement-label");
  const choiceBox = element<HTMLFieldSetElement>("assistant-choices");
  const choiceList = element<HTMLDivElement>("assistant-choice-list");
  const variablesLegend = element<HTMLElement>("assistant-variables-legend");
  const requirementMissing = element<HTMLParagraphElement>("assistant-requirement-missing");
  const variableBox = element<HTMLFieldSetElement>("assistant-variables");
  const variableList = element<HTMLDivElement>("assistant-variable-list");
  const send = element<HTMLButtonElement>("assistant-send");
  const cancel = element<HTMLButtonElement>("assistant-cancel");
  const elapsed = element<HTMLSpanElement>("assistant-elapsed");
  const status = element<HTMLParagraphElement>("assistant-status");
  const leftOut = element<HTMLParagraphElement>("assistant-left-out");
  const conversation = element<HTMLOListElement>("assistant-conversation");
  const restart = element<HTMLButtonElement>("assistant-restart");
  const reply = element<HTMLParagraphElement>("assistant-reply");
  const proposalFor = element<HTMLParagraphElement>("assistant-proposal-for");
  const changes = element<HTMLTableElement>("assistant-changes");
  const acceptButton = element<HTMLButtonElement>("assistant-accept");
  const discard = element<HTMLButtonElement>("assistant-discard");
  const reason = element<HTMLParagraphElement>("assistant-reason");

  let campaign: OpenCampaign | null = null;
  let selected: string | null = null;
  let settings: AssistantSettings | null = null;
  /** The models the server offers, or null when it could not be asked. */
  let offered: readonly string[] | null = null;
  let waiting: Asked | null = null;
  let timer: number | null = null;
  let shown: Shown | null = null;
  /** The exchanges so far, of every scene, oldest first. They live only here: nothing of them is saved (S27.8). */
  let turns: AssistantTurn[] = [];
  let conversationDrawn = "";
  /** The scene whose texts are chosen, and the names chosen: the author's choice, kept while that scene stays selected. */
  let chosenFor: string | null = null;
  let targetsDrawn = "";
  let chosen = new Set<string>();
  /** What the next question allows the model to add: one new scene or one new ending, never both; nothing to begin with, and nothing again for another scene (S28.1, S30.1). */
  let adding: "scene" | "ending" | "requirement" | null = null;
  /** The choice picked for the requirement: kept like the other picks (S31.1). */
  let closing: string | null = null;
  let choicesDrawn = "";
  /** The variables picked for the next question's new scene: kept while this scene stays selected and the option stays on (S29.1). */
  let picked = new Set<string>();
  let variablesDrawn = "";
  /** Counts resets, so an answer for a campaign that has gone is dropped. */
  let generation = 0;
  let listing = 0;

  const say = (text: string): void => {
    status.textContent = text;
  };
  const stopTimer = (): void => {
    if (timer !== null) window.clearInterval(timer);
    timer = null;
    elapsed.textContent = "";
  };
  const askable = (): boolean => campaign !== null && selected !== null && settings?.model !== undefined && settings.model !== null && waiting === null;
  const render = (): void => {
    renderTargets();
    renderChoices();
    renderVariables();
    const here = campaign !== null && selected !== null && sceneIds(campaign.document).includes(selected);
    const canAdd = here && campaign !== null && selected !== null && canAddScene(campaign.document, selected);
    newSceneLabel.hidden = !canAdd;
    newScene.checked = canAdd && adding === "scene";
    newEndingLabel.hidden = !canAdd;
    newEnding.checked = canAdd && adding === "ending";
    const closable = here && campaign !== null && selected !== null ? closableChoices(campaign.document, selected) : [];
    newRequirementLabel.hidden = closable.length === 0;
    newRequirement.checked = closable.length > 0 && adding === "requirement";
    section.hidden = campaign === null || !hasScenes(campaign.document);
    send.disabled = !askable() || !here;
    cancel.disabled = waiting === null;
    message.readOnly = false;
    renderConversation();
    if (shown === null) {
      acceptButton.disabled = true;
      discard.disabled = true;
      reason.textContent = "";
    } else {
      const why = whyNotAccepted(shown.asked.revision, campaign?.revision ?? null, shown.copy);
      acceptButton.disabled = why !== null;
      discard.disabled = false;
      reason.textContent = why ?? "";
    }
  };
  const renderConversation = (): void => {
    const own = campaign !== null && selected !== null ? exchangesOf(turns, selected) : [];
    restart.disabled = waiting !== null || own.length === 0;
    const drawn = JSON.stringify(own);
    if (drawn === conversationDrawn) return;
    conversationDrawn = drawn;
    conversation.replaceChildren(
      ...own.map((turn) => {
        const item = document.createElement("li");
        const asked = document.createElement("p");
        asked.textContent = `You: ${turn.message}`;
        const answered = document.createElement("p");
        answered.textContent = `Assistant: ${turn.answer.reply}`;
        item.append(asked, answered);
        for (const added of turn.answer.additions ?? []) {
          const scene = document.createElement("p");
          const kind = additionKind(added);
          scene.textContent =
            kind === "ending"
              ? `Assistant added an ending: ${newEndingLines(added as AssistantNewEnding).join(" · ")}`
              : kind === "requirement" && campaign !== null
                ? `Assistant added a requirement: ${requirementLines(added as AssistantRequirement, campaign.document, turn.sceneId).join(" · ")}`
                : `Assistant added a scene: ${newSceneLines(added as AssistantNewScene, undefined, campaign === null ? [] : assistantVariables(campaign.document)).filter((line) => line !== NO_VARIABLES_LINE).join(" · ")}`;
          item.append(scene);
        }
        return item;
      }),
    );
  };
  const renderVariables = (): void => {
    const here = campaign !== null && selected !== null && sceneIds(campaign.document).includes(selected);
    const wanted = here && campaign !== null && selected !== null && ((adding === "scene" && canAddScene(campaign.document, selected)) || (adding === "requirement" && closableChoices(campaign.document, selected).length > 0));
    const available = wanted && campaign !== null ? assistantVariables(campaign.document) : [];
    variableBox.hidden = available.length === 0;
    variablesLegend.textContent = adding === "requirement" ? "Variables the requirement may be about (up to 4)" : "Variables the new scene may change (up to 4)";
    const missing = adding === "requirement" && available.length > 0 ? (closing === null ? (picked.size === 0 ? "Pick the choice that gets the requirement and a variable it is about." : "Pick the choice that gets the requirement.") : picked.size === 0 ? "Pick a variable the requirement is about." : "") : "";
    requirementMissing.textContent = missing;
    requirementMissing.hidden = missing === "";
    picked = new Set([...picked].filter((name) => available.some((variable) => variable.name === name)));
    const drawn = JSON.stringify([selected, available.map((variable) => [variable.name, variable.label ?? null])]);
    if (drawn !== variablesDrawn) {
      variablesDrawn = drawn;
      variableList.replaceChildren(
        ...available.map((variable) => {
          const label = document.createElement("label");
          const box = document.createElement("input");
          box.type = "checkbox";
          box.dataset["variable"] = variable.name;
          box.addEventListener("change", () => {
            if (box.checked) picked.add(variable.name);
            else picked.delete(variable.name);
            renderVariables();
          });
          label.append(box, variable.label === undefined ? ` ${variable.name}` : ` ${variable.name} (${variable.label})`);
          return label;
        }),
      );
    }
    syncVariables();
  };
  /** The choices a requirement may go on, drawn when the option is on: one may be picked, none to begin with. */
  const renderChoices = (): void => {
    const here = campaign !== null && selected !== null && sceneIds(campaign.document).includes(selected);
    const closable = here && campaign !== null && selected !== null && adding === "requirement" ? closableChoices(campaign.document, selected) : [];
    choiceBox.hidden = closable.length === 0;
    if (closing !== null && !closable.some((choice) => choice.id === closing)) closing = null;
    const drawn = JSON.stringify([selected, closable]);
    if (drawn !== choicesDrawn) {
      choicesDrawn = drawn;
      choiceList.replaceChildren(
        ...closable.map((choice) => {
          const label = document.createElement("label");
          const box = document.createElement("input");
          box.type = "radio";
          box.name = "assistant-choice";
          box.dataset["choice"] = choice.id;
          box.addEventListener("change", () => {
            if (box.checked) closing = choice.id;
            render();
          });
          label.append(box, ` ${choice.label}`);
          return label;
        }),
      );
    }
    for (const box of Array.from(choiceList.querySelectorAll<HTMLInputElement>("input"))) box.checked = box.dataset["choice"] === closing;
  };
  /** Ticks the picked variables and withholds the rest once four are picked. */
  const syncVariables = (): void => {
    for (const box of Array.from(variableList.querySelectorAll<HTMLInputElement>("input"))) {
      const name = box.dataset["variable"] ?? "";
      box.checked = picked.has(name);
      box.disabled = !box.checked && picked.size >= MAX_VARIABLES;
    }
  };
  const renderTargets = (): void => {
    const here = campaign !== null && selected !== null && sceneIds(campaign.document).includes(selected);
    if (!here || campaign === null || selected === null) {
      chosenFor = null;
      adding = null;
      closing = null;
      picked = new Set();
      chosen = new Set();
      targetsDrawn = "";
      targetList.replaceChildren();
      targetsNone.textContent = "";
      return;
    }
    const names = assistantTargets(campaign.document, selected);
    if (chosenFor !== selected) {
      chosenFor = selected;
      adding = null;
      closing = null;
      picked = new Set();
      chosen = new Set(defaultChosen(names));
    }
    chosen = new Set([...chosen].filter((name) => names.includes(name)));
    const texts = assistantTexts(campaign.document, selected);
    // The boxes are redrawn only when what they show changed, so a check finishing does not take the keyboard's place from the author.
    const drawn = JSON.stringify([selected, texts]);
    if (drawn === targetsDrawn) return;
    targetsDrawn = drawn;
    targetList.replaceChildren(
      ...texts.map(({ name, text }) => {
        const label = document.createElement("label");
        const box = document.createElement("input");
        box.type = "checkbox";
        box.dataset["target"] = name;
        box.checked = chosen.has(name);
        box.addEventListener("change", () => {
          if (box.checked) chosen.add(name);
          else chosen.delete(name);
        });
        label.append(box, name === "scene.text" ? " Scene text" : ` Choice: ${text}`);
        return label;
      }),
    );
    targetsNone.textContent = names.length === 0 ? "This scene has no text the assistant may change. You can still ask it a question." : "";
  };
  const clearProposal = (): void => {
    shown = null;
    reply.textContent = "";
    proposalFor.textContent = "";
    changes.replaceChildren();
  };
  const row = (cells: readonly string[], cell: "td" | "th" = "td"): HTMLTableRowElement => {
    const line = document.createElement("tr");
    for (const text of cells) line.appendChild(document.createElement(cell)).textContent = text;
    return line;
  };

  /** The setup line: what the author must do, or which models the server offers. */
  const describeSetup = (problem: string | null): void => {
    const where = settings?.address ?? address.value;
    if (problem !== null) setup.textContent = problem;
    else if (offered === null) setup.textContent = "";
    else if (offered.length === 0) setup.textContent = `The model server at ${where} has no models. Pull one, then list the models again.`;
    else if (settings === null || settings.model === null) setup.textContent = `Choose a model to ask. The model server at ${where} offers: ${offered.join(", ")}.`;
    else setup.textContent = "";
    if ((settings === null || settings.model === null) && problem === null && offered === null) setup.textContent = `Run a model server on this computer, then choose a model. Studio looks for one at ${where}.`;
  };
  const showModels = (): void => {
    const chosen = settings?.model ?? null;
    const names = [...(offered ?? [])];
    if (chosen !== null && !names.includes(chosen)) names.push(chosen);
    model.replaceChildren(new Option("Choose a model", ""), ...names.map((name) => new Option(name, name)));
    model.value = chosen ?? "";
  };
  const listModels = async (): Promise<void> => {
    const mine = ++listing;
    const asked = address.value.trim();
    let result: Awaited<ReturnType<StudioApi["assistantModels"]>>;
    try {
      result = await studio.assistantModels(asked);
    } catch (error) {
      if (mine === listing) {
        offered = null;
        showModels();
        describeSetup(`Studio could not ask for the models: ${error instanceof Error ? error.message : String(error)}`);
        render();
      }
      return;
    }
    if (mine !== listing) return;
    offered = result.ok ? result.value : null;
    showModels();
    describeSetup(result.ok ? null : describeError(result.error));
    render();
  };
  const remember = async (next: AssistantSettings): Promise<boolean> => {
    let saved: Awaited<ReturnType<StudioApi["saveAssistantSettings"]>>;
    try {
      saved = await studio.saveAssistantSettings(next);
    } catch (error) {
      describeSetup(`Studio could not keep the choice: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
    if (!saved.ok) {
      describeSetup(describeError(saved.error));
      return false;
    }
    settings = saved.value;
    address.value = saved.value.address;
    return true;
  };

  const check = async (current: Shown, started: number): Promise<void> => {
    const mine = generation;
    const { asked, proposal } = current;
    if (proposal === null) return;
    const copy = applyOperations(asked.document, proposal.edit.operations);
    if (!copy.ok) {
      if (settle(current, started, "unchecked")) render();
      return;
    }
    const failed = { ok: false, error: { kind: "file", error: { kind: "io", path: "", code: "CHECK_FAILED" } } } as const;
    current.original ??= studio.check(asked.document, asked.revision).catch(() => failed);
    const [before, after] = await Promise.all([current.original, studio.check(copy.value.document as PortableCampaign, asked.revision).catch(() => failed)]);
    if (mine !== generation || shown !== current) return;
    // A check that failed is not kept: the next choice asks again.
    if (!before.ok) current.original = null;
    if (settle(current, started, before.ok && after.ok ? newErrors(before.value.findings, after.value.findings) : "unchecked")) render();
  };

  /** Makes the edit of the kept texts alone, and checks its copy: what is applied is what was checked. */
  const keep = (current: Shown): void => {
    current.run += 1;
    const kept = current.answer.changes.filter((change) => current.kept.has(change.target));
    const whole = current.keptScene ? current.answer.additions?.[0] : undefined;
    const scene = whole === undefined ? undefined : additionKind(whole) === "scene" ? withoutLeft(whole as AssistantNewScene, current.left) : whole;
    current.proposal = current.kept.size === 0 && scene === undefined ? null : proposalOf(current.asked.document, current.asked.sceneId, kept, scene);
    current.copy = current.proposal === null ? "none" : "checking";
    render();
    void check(current, current.run);
  };

  const ask = async (): Promise<void> => {
    if (campaign === null || selected === null || waiting !== null || settings?.model === undefined || settings.model === null) return;
    const text = message.value.trim();
    if (text === "") {
      say("Write what you want to ask first.");
      return;
    }
    // An earlier proposal stays on screen until a new one replaces it (S27.5).
    const addition: Adding | undefined = adding === "requirement" ? (closing === null ? undefined : { requirementOn: closing }) : adding ?? undefined;
    const built = assistantRequest(campaign.document, selected, [...chosen], turns, text, addition, [...picked]);
    if (!built.ok) {
      say(
        picked.size > 0 && adding === "scene"
          ? "The scene and the variables you picked are too large to send together. Pick fewer variables, or shorten the message."
          : picked.size > 0 && adding === "requirement"
            ? "The requirement and the variables you picked are too large to send together. Pick fewer variables, or shorten the message."
            : describeError({ kind: "assistant", error: built.error }),
      );
      render();
      return;
    }
    const asked: Asked = { revision: campaign.revision, sceneId: selected, document: campaign.document, message: text };
    const mine = generation;
    waiting = asked;
    message.value = "";
    leftOut.textContent = leftOutText(built.value.leftOut);
    const began = Date.now();
    const tick = (): void => {
      elapsed.textContent = `${Math.floor((Date.now() - began) / 1000)} s`;
    };
    tick();
    timer = window.setInterval(tick, 1000);
    say("Waiting for the model…");
    render();
    let answer: Awaited<ReturnType<StudioApi["askAssistant"]>>;
    try {
      answer = await studio.askAssistant(built.value.request);
    } catch (error) {
      answer = { ok: false, error: { kind: "assistant", error: { kind: "server", status: 0, message: error instanceof Error ? error.message : String(error) } } };
    }
    if (mine !== generation) return;
    waiting = null;
    stopTimer();
    if (!answer.ok) {
      // Nothing was proposed, so the question goes back into the box for another try.
      message.value = asked.message;
      say(describeError(answer.error));
      render();
      return;
    }
    // The exchange joins the scene it was asked about, whichever scene is selected now (S27.4).
    if (campaign !== null && sceneIds(campaign.document).includes(asked.sceneId)) turns = [...turns, { sceneId: asked.sceneId, message: asked.message, answer: answer.value }];
    present(asked, answer.value);
  };

  const present = (asked: Asked, answer: AssistantReply): void => {
    const proposal = proposalOf(asked.document, asked.sceneId, answer.changes, answer.additions?.[0]);
    if (proposal === null) {
      // Words alone leave an earlier proposal as it was.
      say(`The model answered without proposing a change to ${asked.sceneId}.`);
      render();
      return;
    }
    clearProposal();
    reply.textContent = answer.reply;
    proposalFor.textContent = `Proposal for ${asked.sceneId}.`;
    say("The model proposes this change. Nothing has been applied. Untick a text to leave it out.");
    const current: Shown = { asked, answer, proposed: proposal.texts.map((text) => text.target), kept: new Set(proposal.texts.map((text) => text.target)), added: proposal.added, keptScene: proposal.added !== null, left: new Set(), proposal, original: null, run: 0, copy: "checking" };
    shown = current;
    changes.replaceChildren(
      row(["Keep", "Text", "Now", "Proposed"], "th"),
      ...proposal.texts.map((text) => {
        const line = row(["", text.target, text.before, text.after]);
        const box = document.createElement("input");
        box.type = "checkbox";
        box.checked = true;
        box.dataset["keep"] = text.target;
        box.setAttribute("aria-label", `Keep the new ${text.target}`);
        box.addEventListener("change", () => {
          if (shown !== current) return;
          if (box.checked) current.kept.add(text.target);
          else current.kept.delete(text.target);
          keep(current);
        });
        line.firstElementChild?.appendChild(box);
        return line;
      }),
      ...(proposal.added === null ? [] : [addedRow(proposal.added, current, asked)]),
    );
    render();
    void check(current, current.run);
  };

  const addedRow = (added: ProposedScene | ProposedEnding | ProposedRequirement, current: Shown, asked: Asked): HTMLTableRowElement => {
    const kind = additionKind(added);
    if (kind === "ending") return endingRow(added as ProposedEnding, current);
    if (kind === "requirement") return requirementRow(added as ProposedRequirement, current, asked);
    return sceneRow(added as ProposedScene, current, assistantVariables(asked.document));
  };

  /** The row of the new requirement: kept or left out as a whole, with its choice, needs, reason and what the choice does. */
  const requirementRow = (added: ProposedRequirement, current: Shown, asked: Asked): HTMLTableRowElement => {
    const line = row(["", "New requirement", "None", ""]);
    line.lastElementChild?.replaceChildren(
      ...requirementLines(added, asked.document, asked.sceneId).map((text) => {
        const div = document.createElement("div");
        div.textContent = text;
        return div;
      }),
    );
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = true;
    box.dataset["keep"] = "new-requirement";
    box.setAttribute("aria-label", "Keep the new requirement");
    box.addEventListener("change", () => {
      if (shown !== current) return;
      current.keptScene = box.checked;
      keep(current);
    });
    line.firstElementChild?.appendChild(box);
    return line;
  };

  /** The row of the new ending: kept or left out as a whole, with its label, text and outcome. */
  const endingRow = (added: ProposedEnding, current: Shown): HTMLTableRowElement => {
    const line = row(["", "New ending", "Not in the campaign", ""]);
    line.lastElementChild?.replaceChildren(
      ...newEndingLines(added, added.sceneId).map((text) => {
        const div = document.createElement("div");
        div.textContent = text;
        return div;
      }),
    );
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = true;
    box.dataset["keep"] = "new-ending";
    box.setAttribute("aria-label", "Keep the new ending");
    box.addEventListener("change", () => {
      if (shown !== current) return;
      current.keptScene = box.checked;
      keep(current);
    });
    line.firstElementChild?.appendChild(box);
    return line;
  };

  /** The row of the new scene: kept or left out as a whole, with all it holds, and each effect kept or left out alone. */
  const sceneRow = (added: ProposedScene, current: Shown, variables: readonly AssistantVariable[]): HTMLTableRowElement => {
    const line = row(["", "New scene", "Not in the campaign", ""]);
    const proposed = line.lastElementChild;
    const fill = (focus?: string): void => {
      proposed?.replaceChildren(
        ...newSceneParts(added, added.sceneId, variables, current.left).map((part) => {
          const div = document.createElement("div");
          if (part.effect === undefined) {
            div.textContent = part.text;
            return div;
          }
          const key = part.effect;
          const box = document.createElement("input");
          box.type = "checkbox";
          box.checked = part.left !== true;
          box.disabled = !current.keptScene;
          box.dataset["effect"] = key;
          box.setAttribute("aria-label", `Keep the effect: ${part.text}`);
          box.addEventListener("change", () => {
            if (shown !== current) return;
            if (box.checked) current.left.delete(key);
            else current.left.add(key);
            keep(current);
            fill(key);
          });
          div.append(box, " ", part.text);
          return div;
        }),
      );
      if (focus !== undefined) proposed?.querySelector<HTMLInputElement>(`[data-effect="${focus}"]`)?.focus();
    };
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = true;
    box.dataset["keep"] = "new-scene";
    box.setAttribute("aria-label", "Keep the new scene");
    box.addEventListener("change", () => {
      if (shown !== current) return;
      current.keptScene = box.checked;
      keep(current);
      fill();
    });
    line.firstElementChild?.appendChild(box);
    fill();
    return line;
  };

  newScene.addEventListener("change", () => {
    adding = newScene.checked ? "scene" : null;
    // The picks go with the option: turned off and on again, none is picked (S29.1).
    picked = new Set();
    closing = null;
    render();
  });
  newRequirement.addEventListener("change", () => {
    adding = newRequirement.checked ? "requirement" : null;
    picked = new Set();
    closing = null;
    render();
  });
  newEnding.addEventListener("change", () => {
    // The ending takes the other option's place, and with it the variables offered and picked (S30.1).
    adding = newEnding.checked ? "ending" : null;
    picked = new Set();
    closing = null;
    render();
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void ask();
  });
  cancel.addEventListener("click", () => {
    void studio.cancelAssistant();
  });
  restart.addEventListener("click", () => {
    if (selected === null || waiting !== null) return;
    turns = withoutScene(turns, selected);
    render();
  });
  discard.addEventListener("click", () => {
    clearProposal();
    say("Discarded. Nothing was changed.");
    render();
  });
  acceptButton.addEventListener("click", () => {
    const current = shown;
    if (current === null || current.proposal === null || whyNotAccepted(current.asked.revision, campaign?.revision ?? null, current.copy) !== null) return;
    clearProposal();
    if (current.proposal.added !== null) {
      adding = null;
      closing = null;
      picked = new Set();
    }
    say("Applied as one change. Undo takes it back.");
    accept(current.proposal.edit, current.asked.revision);
    render();
  });
  refresh.addEventListener("click", () => void listModels());
  address.addEventListener("change", () => {
    void (async () => {
      const kept = await remember({ address: address.value.trim(), model: settings?.model ?? null });
      if (kept) await listModels();
    })();
  });
  model.addEventListener("change", () => {
    void (async () => {
      if (!(await remember({ address: settings?.address ?? address.value.trim(), model: model.value === "" ? null : model.value }))) {
        showModels();
        return;
      }
      describeSetup(null);
      render();
    })();
  });

  void (async () => {
    const loaded = await studio.assistantSettings().catch(() => null);
    if (loaded?.ok) {
      settings = loaded.value;
      address.value = loaded.value.address;
    }
    showModels();
    describeSetup(null);
    render();
    await listModels();
  })();

  return {
    update(next, picked) {
      // A scene taken out of the campaign takes its messages with it, so a scene added later under the same id starts clean.
      turns = next === null ? turns : onlyScenes(turns, sceneIds(next.document));
      campaign = next;
      selected = picked;
      render();
    },
    reset() {
      generation++;
      campaign = null;
      selected = null;
      const wasWaiting = waiting !== null;
      waiting = null;
      turns = [];
      stopTimer();
      clearProposal();
      leftOut.textContent = "";
      say("");
      if (wasWaiting) void studio.cancelAssistant();
      render();
    },
  };
}

function sceneIds(document: PortableCampaign): string[] {
  const nodes = (document.campaign.content as { nodes?: unknown }).nodes;
  return typeof nodes === "object" && nodes !== null ? Object.keys(nodes) : [];
}

function hasScenes(document: PortableCampaign): boolean {
  return document.campaign.kindId === "story-graph";
}
