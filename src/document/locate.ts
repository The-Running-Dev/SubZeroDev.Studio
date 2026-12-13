// `locate`: an engine validation path, mapped to the JSON Pointer of what it names in the portable
// document (contract, unresolved item 1). The engine's paths are not one grammar. World-graph paths,
// and every kind's shape errors, are rooted at `content` with `.field` and `[i]` steps. A story graph
// names a node's own blocks `<node>.awaits.values…` and `<node>.<choice id>.params…`, and an include
// `<campaign>.<alias>…`. A simulation's tuning paths are relative to its content. Most other errors
// name only a value: an id, a key, a goto target. A value is located when the document names it in
// one place. A path that names nothing, or a value found in more than one place, has no location.
import type { Location, PortableCampaign } from "../shared/contract.js";
import { STORY_GRAPH_ID, NODES_POINTER } from "./graph.js";
import { escapeToken } from "./patch.js";

const CONTENT_POINTER = "/campaign/content";

type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };

export function locate(document: PortableCampaign, enginePath: string): Location | null {
  if (enginePath === "") return null;
  const content = contentSteps(enginePath);
  if (content !== null) return at(document, pointerOf(CONTENT_POINTER, content));
  if (enginePath.startsWith("content.") || enginePath.startsWith("content[")) return null;

  const steps = enginePath.split(".");
  if (document.campaign.kindId === "story-graph") {
    // A node id may itself hold a dot, so the whole path is tried as one before it is split.
    if (Object.hasOwn(objectAt(objectAt(document.campaign.content)["nodes"]), enginePath)) {
      return at(document, pointerOf(NODES_POINTER, [enginePath]));
    }
    const found = storyPath(document, steps);
    if (found !== null) return found;
  }
  if (document.campaign.kindId === "simulation" && steps[0] !== undefined && Object.hasOwn(objectAt(document.campaign.content), steps[0])) {
    return at(document, pointerOf(CONTENT_POINTER, steps));
  }
  return named(document, enginePath);
}

/** The steps after `content`, for a path of `content` then `.field` and `[i]` steps; null for any other path. */
function contentSteps(path: string): string[] | null {
  if (!path.startsWith("content")) return null;
  const rest = path.slice("content".length);
  const steps: string[] = [];
  const step = /\.([^.[\]]+)|\[(\d+)\]/y;
  while (step.lastIndex < rest.length) {
    const match = step.exec(rest);
    if (match === null) return null;
    steps.push(match[1] ?? match[2] ?? "");
  }
  return steps;
}

/** `<node>`, `<node>.awaits…`, `<node>.<choice id>.params…` and `<campaign id>.<alias>…`. */
function storyPath(document: PortableCampaign, steps: readonly string[]): Location | null {
  const [first, second, third] = steps;
  if (first === undefined) return null;
  const nodes = objectAt(objectAt(document.campaign.content)["nodes"]);
  if (Object.hasOwn(nodes, first)) {
    const node = pointerOf(NODES_POINTER, [first]);
    if (second === undefined) return at(document, node);
    if (second === "awaits") return at(document, pointerOf(node, steps.slice(1)));
    const choices = objectAt(nodes[first])["choices"];
    const index = Array.isArray(choices) ? choices.findIndex((choice) => objectAt(choice)["id"] === second) : -1;
    if (index >= 0 && third === "params") return at(document, pointerOf(`${node}/choices/${index}`, steps.slice(2)));
  }
  if (first === document.campaign.id && second !== undefined) {
    const includes = objectAt(document.campaign)["includes"];
    const index = Array.isArray(includes) ? includes.findIndex((include) => objectAt(include)["alias"] === second) : -1;
    if (index >= 0) return { pointer: `/campaign/includes/${index}` };
  }
  return null;
}

/** A path that is a value: a field of the campaign, a string key, or a value the content holds in one place. */
function named(document: PortableCampaign, value: string): Location | null {
  const { campaign } = document;
  if (value === campaign.id) return { pointer: "/campaign/id" };
  if (value === campaign.titleKey) return { pointer: "/campaign/titleKey" };
  if (value === campaign.kindId) return { pointer: "/campaign/kindId" };
  if (Object.hasOwn(document.strings, value)) return { pointer: pointerOf("/strings", [value]) };
  const places = placesOf(document).get(value) ?? [];
  return places.length === 1 && places[0] !== undefined ? at(document, places[0]) : null;
}

const placeIndexes = new WeakMap<PortableCampaign, Map<string, string[]>>();

/** Every string value in the content, with the pointers it sits at. Built once per document. */
function placesOf(document: PortableCampaign): Map<string, string[]> {
  const known = placeIndexes.get(document);
  if (known !== undefined) return known;
  const places = new Map<string, string[]>();
  const walk = (value: Json, pointer: string): void => {
    if (typeof value === "string") {
      const list = places.get(value);
      if (list === undefined) places.set(value, [pointer]);
      else list.push(pointer);
    } else if (Array.isArray(value)) {
      value.forEach((child: Json, index) => walk(child, `${pointer}/${index}`));
    } else if (typeof value === "object" && value !== null) {
      for (const [key, child] of Object.entries(value)) walk(child as Json, `${pointer}/${escapeToken(key)}`);
    }
  };
  walk(document.campaign.content as unknown as Json, CONTENT_POINTER);
  placeIndexes.set(document, places);
  return places;
}

/** A pointer as a location, naming the story node it is in when there is one. */
function at(document: PortableCampaign, pointer: string): Location {
  if (document.campaign.kindId !== "story-graph" || !pointer.startsWith(`${NODES_POINTER}/`)) return { pointer };
  const token = pointer.slice(NODES_POINTER.length + 1).split("/")[0] ?? "";
  const nodeId = token.replaceAll("~1", "/").replaceAll("~0", "~");
  const nodes = objectAt(objectAt(document.campaign.content)["nodes"]);
  return Object.hasOwn(nodes, nodeId) ? { pointer, graphId: STORY_GRAPH_ID, nodeId } : { pointer };
}

function pointerOf(base: string, steps: readonly string[]): string {
  return steps.reduce((pointer, step) => `${pointer}/${escapeToken(step)}`, base);
}

function objectAt(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}
