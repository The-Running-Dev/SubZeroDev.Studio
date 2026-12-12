import { describe, expect, it } from "vitest";
import { allocateKey, applyEdit, markSaved, openCampaign, redo, setText, undo } from "../src/document/index.ts";
import { applyOperations } from "../src/document/patch.ts";
import type { OpenCampaign, PortableCampaign } from "../src/shared/contract.ts";
import { readHollowMoon } from "./support.ts";

const hollowMoon = () => readHollowMoon() as unknown as PortableCampaign;
const open = () => openCampaign("hollow-moon.campaign.json", hollowMoon(), "sha-256:disk");

function applied(campaign: OpenCampaign, edit: Parameters<typeof applyEdit>[1]): OpenCampaign {
  const result = applyEdit(campaign, edit);
  if (!result.ok) throw new Error(`${result.error.kind} at ${result.error.path}`);
  return result.value;
}

/** A small seeded generator (mulberry32), so the property test runs the same 200 edits every time. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Every key field Hollow Moon's body and catalog hold, plus fields that hold no key yet, so new keys are allocated too. */
function textPointers(document: PortableCampaign): string[] {
  const pointers: string[] = [];
  const walk = (value: unknown, at: string) => {
    if (Array.isArray(value)) value.forEach((item, index) => walk(item, `${at}/${index}`));
    else if (typeof value === "object" && value !== null)
      for (const [key, child] of Object.entries(value)) {
        const here = `${at}/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`;
        if (key.endsWith("Key") && typeof child === "string") pointers.push(here);
        else walk(child, here);
      }
  };
  walk(document.campaign, "/campaign");
  walk(document.catalog, "/catalog");
  const variables = Object.keys((document.campaign.content as { variables: Record<string, { labelKey?: string }> }).variables);
  for (const name of variables) pointers.push(`/campaign/content/variables/${name}/labelKey`);
  return [...new Set(pointers)];
}

/** Every LocKey the body and catalog reference. */
function referencedKeys(document: PortableCampaign): string[] {
  const keys: string[] = [];
  const walk = (value: unknown, field: string | null) => {
    if (Array.isArray(value)) value.forEach((item) => walk(item, field));
    else if (typeof value === "object" && value !== null) for (const [key, child] of Object.entries(value)) walk(child, key);
    else if (typeof value === "string" && field?.endsWith("Key")) keys.push(value);
  };
  walk(document.campaign, null);
  walk(document.catalog, null);
  return keys;
}

describe("document: edits and their history", () => {
  it("S3.2 and S3.7: 200 random text edits to Hollow Moon undo back to each revision, and every key keeps its text", () => {
    const next = random(20261212);
    let campaign = open();
    const original = structuredClone(campaign.document);
    const pointers = textPointers(campaign.document);
    const byRevision = new Map<number, PortableCampaign>([[0, structuredClone(campaign.document)]]);
    let allocated = 0;

    for (let edit = 0; edit < 200; edit++) {
      const at = pointers[Math.floor(next() * pointers.length)] as string;
      const keysBefore = Object.keys(campaign.document.strings).length;
      campaign = applied(campaign, setText(campaign.document, at, `Edit ${edit} of ${at}`));
      allocated += Object.keys(campaign.document.strings).length - keysBefore;
      byRevision.set(campaign.revision, structuredClone(campaign.document));
      // S3.7: no edit leaves a referenced key without its text.
      const missing = referencedKeys(campaign.document).filter((key) => !Object.hasOwn(campaign.document.strings, key));
      expect(missing).toEqual([]);
      // And no text is left behind that nothing refers to: every key Studio added is referenced.
      const referenced = new Set(referencedKeys(campaign.document));
      const orphaned = Object.keys(campaign.document.strings).filter((key) => !Object.hasOwn(original.strings, key) && !referenced.has(key));
      expect(orphaned).toEqual([]);
    }
    expect(campaign.revision).toBe(200);
    expect(allocated).toBeGreaterThan(0);

    while (campaign.canUndo) {
      campaign = undo(campaign);
      expect(campaign.document).toEqual(byRevision.get(campaign.revision));
    }
    expect(campaign.revision).toBe(0);
    // Exact, key order included: the undone document is written back byte for byte.
    expect(JSON.stringify(campaign.document)).toBe(JSON.stringify(original));

    while (campaign.canRedo) campaign = redo(campaign);
    expect(campaign.revision).toBe(200);
    expect(campaign.document).toEqual(byRevision.get(200));
  });

  it("S3.3: a new edit after an undo gets an unused revision, and dirty is exactly revision ≠ saved revision", () => {
    const at = "/campaign/content/nodes/town/textKey";
    let campaign = open();
    expect(campaign).toMatchObject({ revision: 0, savedRevision: 0, dirty: false, canUndo: false, canRedo: false });

    campaign = applied(campaign, setText(campaign.document, at, "first"));
    expect(campaign).toMatchObject({ revision: 1, dirty: true, canUndo: true, undoLabel: "Change the text of town" });
    campaign = undo(campaign);
    expect(campaign).toMatchObject({ revision: 0, dirty: false, canRedo: true, redoLabel: "Change the text of town" });
    campaign = applied(campaign, setText(campaign.document, at, "second"));
    expect(campaign.revision).toBe(2);
    expect(campaign.canRedo).toBe(false);

    campaign = markSaved(campaign, "saved.campaign.json", "sha-256:saved");
    expect(campaign).toMatchObject({ path: "saved.campaign.json", savedRevision: 2, diskDigest: "sha-256:saved", dirty: false });
    campaign = applied(campaign, setText(campaign.document, at, "third"));
    expect(campaign).toMatchObject({ revision: 3, dirty: true });
    campaign = undo(campaign);
    expect(campaign).toMatchObject({ revision: 2, dirty: false });
    campaign = undo(campaign);
    expect(campaign).toMatchObject({ revision: 0, dirty: true });
    campaign = redo(campaign);
    expect(campaign).toMatchObject({ revision: 2, dirty: false });

    // Every state the window was in had its own number.
    const seen = new Map<number, string>();
    let walk = open();
    for (const text of ["a", "b"]) {
      walk = applied(walk, setText(walk.document, at, text));
      seen.set(walk.revision, text);
    }
    walk = undo(undo(walk));
    walk = applied(walk, setText(walk.document, at, "c"));
    expect(seen.has(walk.revision)).toBe(false);
  });

  it("S3.4: an edit whose second operation names a missing pointer changes nothing", () => {
    const campaign = open();
    const before = structuredClone(campaign.document);
    const result = applyEdit(campaign, {
      label: "Two changes",
      operations: [
        { op: "replace", path: "/strings/hollow-moon.town.text", value: "changed" },
        { op: "replace", path: "/campaign/content/nodes/no-such-node/textKey", value: "x" },
      ],
    });
    expect(result).toEqual({ ok: false, error: { kind: "path-not-found", path: "/campaign/content/nodes/no-such-node/textKey" } });
    expect(campaign.document).toEqual(before);
    expect(campaign.revision).toBe(0);
    expect(campaign.canUndo).toBe(false);
  });

  it("refuses to put a value of another JSON type where the document holds one", () => {
    const result = applyEdit(open(), { label: "Number", operations: [{ op: "replace", path: "/campaign/content/startNodeId", value: 5 }] });
    expect(result).toEqual({ ok: false, error: { kind: "type-mismatch", path: "/campaign/content/startNodeId", expected: "string" } });
  });

  it("refuses an add whose parent does not exist, and a remove of nothing", () => {
    const campaign = open();
    expect(applyEdit(campaign, { label: "x", operations: [{ op: "add", path: "/campaign/missing/child", value: 1 }] })).toEqual({
      ok: false,
      error: { kind: "path-not-found", path: "/campaign/missing/child" },
    });
    expect(applyEdit(campaign, { label: "x", operations: [{ op: "remove", path: "/strings/nope" }] })).toEqual({
      ok: false,
      error: { kind: "path-not-found", path: "/strings/nope" },
    });
  });
});

describe("document: text and keys", () => {
  it("changes only the string behind an existing key, never the key", () => {
    const campaign = open();
    const edit = setText(campaign.document, "/campaign/content/nodes/town/choices/0/labelKey", "Take the road");
    expect(edit).toEqual({
      label: "Change the text of town.travel-road",
      operations: [{ op: "replace", path: "/strings/hollow-moon.town.travel-road", value: "Take the road" }],
    });
  });

  it("allocates <campaign>.<entity>.<field> for a field with no key, and adds key and text in one edit", () => {
    let campaign = open();
    const edit = setText(campaign.document, "/campaign/content/variables/visited_town/labelKey", "Visited town");
    expect(edit.operations).toEqual([
      { op: "add", path: "/campaign/content/variables/visited_town/labelKey", value: "hollow-moon.visited_town.label" },
      { op: "add", path: "/strings/hollow-moon.visited_town.label", value: "Visited town" },
    ]);
    campaign = applied(campaign, edit);
    expect(campaign.document.strings["hollow-moon.visited_town.label"]).toBe("Visited town");
    // Undo takes both away again.
    expect(undo(campaign).document).toEqual(hollowMoon());
  });

  it("adds a numeric suffix when the key is taken", () => {
    const document = hollowMoon();
    expect(allocateKey(document, "town", "text")).toBe("hollow-moon.town.text-2");
    const taken = { ...document, strings: { ...document.strings, "hollow-moon.town.text-2": "" } };
    expect(allocateKey(taken, "town", "text")).toBe("hollow-moon.town.text-3");
    expect(allocateKey(document, "town", "fresh")).toBe("hollow-moon.town.fresh");
  });

  it("escapes ~ and / in a key it writes a pointer for", () => {
    const document = hollowMoon();
    const strange = "hollow-moon.a/b~c";
    const withKey = {
      ...document,
      campaign: { ...document.campaign, titleKey: strange },
      strings: { ...document.strings, [strange]: "old" },
    } as PortableCampaign;
    const edit = setText(withKey, "/campaign/titleKey", "new");
    expect(edit.operations).toEqual([{ op: "replace", path: "/strings/hollow-moon.a~1b~0c", value: "new" }]);
    const campaign = applied(openCampaign("x", withKey, "d"), edit);
    expect(campaign.document.strings[strange]).toBe("new");
  });
});

describe("patch", () => {
  it("inverts array adds and removes, and removing an object member puts it back where it was", () => {
    const document = { list: [1, 2, 3], object: { a: 1, b: 2, c: 3 } };
    const result = applyOperations(document, [
      { op: "add", path: "/list/1", value: 9 },
      { op: "add", path: "/list/-", value: 4 },
      { op: "remove", path: "/list/0" },
      { op: "remove", path: "/object/b" },
    ]);
    if (!result.ok) throw new Error(result.error.kind);
    expect(result.value.document).toEqual({ list: [9, 2, 3, 4], object: { a: 1, c: 3 } });
    expect(document).toEqual({ list: [1, 2, 3], object: { a: 1, b: 2, c: 3 } });
    const back = applyOperations(result.value.document, result.value.inverse);
    if (!back.ok) throw new Error(back.error.kind);
    expect(JSON.stringify(back.value.document)).toBe(JSON.stringify(document));
  });
});
