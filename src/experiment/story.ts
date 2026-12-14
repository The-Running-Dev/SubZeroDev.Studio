// The story-graph adapter. A move is one offered choice; a choice that takes numbers or words from
// the player is filled from the declarations in the view: both booleans, every enum value, and the
// lowest, middle and highest whole number.
import type { Scene } from "@the-running-dev/game-engine";
import type { KindAdapter, Move } from "./adapter.js";

type Decl =
  | { readonly type: "int"; readonly min: number; readonly max: number }
  | { readonly type: "bool" }
  | { readonly type: "enum"; readonly values: readonly string[] };

/** The parts of the engine's `StoryGraphView` the adapter reads; the engine types the view per kind. */
interface View {
  readonly stats?: readonly { readonly var: string; readonly labelKey: string; readonly value: unknown }[];
  readonly choiceParams?: Readonly<Record<string, Readonly<Record<string, Decl>>>>;
}

const viewOf = (scene: Scene): View => (scene.view.kindView ?? {}) as View;

function valuesOf(decl: Decl): readonly (string | number | boolean)[] {
  switch (decl.type) {
    case "bool":
      return [false, true];
    case "enum":
      return decl.values;
    case "int":
      return decl.min > decl.max ? [] : [...new Set([decl.min, Math.floor((decl.min + decl.max) / 2), decl.max])];
  }
}

function filled(actionId: string, decls: Readonly<Record<string, Decl>>): Move[] {
  let sets: Readonly<Record<string, string | number | boolean>>[] = [{}];
  for (const [name, decl] of Object.entries(decls)) {
    sets = sets.flatMap((params) => valuesOf(decl).map((value) => ({ ...params, [name]: value })));
  }
  return sets.map((params) => ({ actionId, params }));
}

const numbers = (scene: Scene) => (viewOf(scene).stats ?? []).filter((stat) => typeof stat.value === "number");

export const storyAdapter: KindAdapter = {
  // The numeric variables the player can see are the campaign's own, so they are read from the view.
  metrics: (first, strings) => [
    { id: "steps", label: "Steps taken", unit: null },
    ...numbers(first).map((stat) => ({ id: `var:${stat.var}`, label: strings[stat.labelKey] ?? stat.var, unit: null })),
  ],
  notExercised: [],

  moves(scene) {
    const { choiceParams } = viewOf(scene);
    return scene.actions
      .filter((action) => action.available)
      .flatMap((action) => {
        const decls = choiceParams && Object.hasOwn(choiceParams, action.id) ? choiceParams[action.id] : undefined;
        return decls ? filled(action.id, decls) : [{ actionId: action.id }];
      });
  },

  measure(_first, last) {
    return Object.fromEntries(numbers(last).map((stat) => [`var:${stat.var}`, stat.value as number]));
  },
};
