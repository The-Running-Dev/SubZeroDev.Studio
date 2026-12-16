// S25.6's rules for when Accept is offered, without a window.
import { describe, expect, it } from "vitest";
import type { AssistantTurn, Finding } from "../src/shared/contract.ts";
import { defaultChosen, exchangesOf, leftOutText, newErrors, newSceneLines, onlyScenes, settle, whyNotAccepted, withoutScene } from "../src/ui/assistant.ts";

const finding = (severity: Finding["severity"], code: string, pointer: string, message = code): Finding => ({ stage: "schema", severity, code, message, location: { pointer } as Finding["location"] });

describe("Accept (S25.6)", () => {
  it("is offered for the revision asked, once the copy is checked and has no new error", () => {
    expect(whyNotAccepted(3, 3, [])).toBeNull();
  });

  it("is withheld, with the reason, after an edit, while the copy is checked, and when it cannot be", () => {
    expect(whyNotAccepted(3, 4, [])).toContain("campaign changed");
    expect(whyNotAccepted(3, null, [])).toContain("campaign changed");
    expect(whyNotAccepted(3, 3, "checking")).toContain("Checking");
    expect(whyNotAccepted(3, 3, "unchecked")).toContain("could not check");
  });

  it("never takes an internal error for one the campaign already had: the check did not run", () => {
    const lost: Finding = { stage: "internal", severity: "error", code: null, message: "The engine stopped.", location: null };
    expect(newErrors([lost], [lost])).toEqual([lost]);
    expect(whyNotAccepted(1, 1, newErrors([lost], [lost]))).toContain("could not check");
  });

  it("names a new error, and is not troubled by one the campaign already had or by a warning", () => {
    const old = finding("error", "a", "/x");
    const fresh = finding("error", "b", "/y", "The new one.");
    expect(newErrors([old], [old, finding("warning", "w", "/z")])).toEqual([]);
    expect(newErrors([old], [old, fresh])).toEqual([fresh]);
    expect(whyNotAccepted(1, 1, newErrors([], [fresh]))).toContain("The new one.");
  });
});

describe("choosing and keeping texts (S26.1, S26.7)", () => {
  it("S26.1: a scene starts with its own text chosen, or nothing when it has none to change", () => {
    expect(defaultChosen(["scene.text", "choice.a.label"])).toEqual(["scene.text"]);
    expect(defaultChosen(["choice.a.label"])).toEqual([]);
    expect(defaultChosen([])).toEqual([]);
  });

  it("S26.7: with none kept, Accept is withheld and the reason says to keep a text", () => {
    expect(whyNotAccepted(2, 2, "none")).toContain("Keep at least one");
  });

  it("S26.7: a check that finishes for an earlier choice of kept texts is ignored", () => {
    const current: { run: number; copy: unknown } = { run: 1, copy: "checking" };
    current.run = 2;
    current.copy = "checking";
    expect(settle(current, 1, [])).toBe(false);
    expect(current.copy).toBe("checking");
    expect(settle(current, 2, [])).toBe(true);
    expect(current.copy).toEqual([]);
  });
});

describe("the conversation (S27.4, S27.7)", () => {
  const turn = (sceneId: string, message: string): AssistantTurn => ({ sceneId, message, answer: { reply: `re ${message}`, changes: [] } });
  const all = [turn("a", "one"), turn("b", "two"), turn("a", "three")];

  it("S27.4: shows the selected scene's exchanges oldest first, and another scene's when that is selected", () => {
    expect(exchangesOf(all, "a").map((each) => each.message)).toEqual(["one", "three"]);
    expect(exchangesOf(all, "b").map((each) => each.message)).toEqual(["two"]);
    expect(exchangesOf(all, "c")).toEqual([]);
  });

  it("S27.7: Start again removes the selected scene's exchanges and no other's", () => {
    expect(withoutScene(all, "a").map((each) => each.message)).toEqual(["two"]);
    expect(withoutScene(all, "c")).toEqual(all);
    // A scene taken out of the campaign takes its exchanges with it, so a scene added later under the same id starts clean.
    expect(onlyScenes(all, ["b"]).map((each) => each.message)).toEqual(["two"]);
    expect(onlyScenes(all, [])).toEqual([]);
  });

  it("S27.3: says which linked scenes and how many earlier exchanges were left out, or nothing", () => {
    expect(leftOutText({ sceneIds: [], turns: 0 })).toBe("");
    expect(leftOutText({ sceneIds: ["x", "y"], turns: 0 })).toBe("Left out to fit: x, y.");
    expect(leftOutText({ sceneIds: [], turns: 1 })).toBe("1 earlier message and its answer left out to fit.");
    expect(leftOutText({ sceneIds: ["x"], turns: 3 })).toBe("3 earlier messages and their answers left out to fit. Left out to fit: x.");
  });
});

describe("a new scene in the view (S28.4, S28.6)", () => {
  const scene = { label: "Search the well", text: "You lower the bucket.", next: [{ label: "Pull it up", goto: "town" }, { label: "Leave it", goto: "road" }] };

  it("S28.4: says the choice to it, its text, each choice with where it leads, and that it sets no variables", () => {
    const lines = newSceneLines(scene, "scene").join("\n");
    expect(lines).toContain("Search the well");
    expect(lines).toContain("scene");
    expect(lines).toContain("You lower the bucket.");
    expect(lines).toContain("Pull it up (goes to town)");
    expect(lines).toContain("Leave it (goes to road)");
    expect(lines).toContain("sets no variables");
  });

  it("S28.6: with nothing kept, Accept is not offered and the reason says to keep a text or the scene", () => {
    expect(whyNotAccepted(3, 3, "none")).toMatch(/Keep at least one/);
  });
});
