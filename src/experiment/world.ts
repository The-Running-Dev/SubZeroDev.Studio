// The world-graph adapter. Each parameter comes from the player view; which cell, rotation or price
// is legal is the engine's to decide, so every one the view names is offered.
import type { Scene } from "@the-running-dev/game-engine";
import type { KindAdapter, Move } from "./adapter.js";

interface Entry {
  readonly id: string;
}

/** The parts of the engine's `WorldGraphView` the adapter reads; the engine types the view per kind. */
interface View {
  readonly tick?: number;
  readonly finances?: { readonly cashCents?: number; readonly revenueTotalCents?: number; readonly expensesTotalCents?: number };
  readonly scenario?: { readonly maxTicksPerAction?: number };
  readonly definitions?: {
    readonly products?: readonly (Entry & { readonly price: { readonly minimumCents: number; readonly defaultCents: number; readonly maximumCents: number } })[];
  };
  readonly map?: { readonly width: number; readonly height: number; readonly zones: readonly Entry[] };
  readonly buildOptions?: readonly (Entry & { readonly allowedRotations: readonly number[] })[];
  readonly staffOptions?: readonly Entry[];
  readonly buildings?: readonly (Entry & { readonly status: string; readonly prices: readonly { readonly productId: string }[] })[];
  readonly staff?: readonly Entry[];
  readonly alerts?: readonly Entry[];
}

const viewOf = (scene: Scene): View => (scene.view.kindView ?? {}) as View;

/** For each offered action, the moves the view can fill. */
const MOVES: Readonly<Record<string, (view: View) => readonly Record<string, string | number>[]>> = {
  advance_ticks: (view) => [...new Set([1, view.scenario?.maxTicksPerAction ?? 1])].map((ticks) => ({ ticks })),
  build: (view) =>
    (view.buildOptions ?? []).flatMap((option) =>
      option.allowedRotations.flatMap((rotation) =>
        Array.from({ length: (view.map?.width ?? 0) * (view.map?.height ?? 0) }, (_, cell) => ({
          definitionId: option.id,
          x: cell % view.map!.width,
          y: Math.floor(cell / view.map!.width),
          rotation,
        })),
      ),
    ),
  demolish: (view) => (view.buildings ?? []).map((building) => ({ buildingId: building.id })),
  hire_staff: (view) => (view.staffOptions ?? []).map((option) => ({ definitionId: option.id })),
  fire_staff: (view) => (view.staff ?? []).map((member) => ({ staffId: member.id })),
  assign_staff: (view) =>
    (view.staff ?? []).flatMap(({ id: staffId }) => [
      { staffId },
      ...(view.buildings ?? []).map((building) => ({ staffId, buildingId: building.id })),
      ...(view.map?.zones ?? []).map((zone) => ({ staffId, zoneId: zone.id })),
    ]),
  set_price: (view) =>
    (view.buildings ?? []).flatMap((building) =>
      building.prices.flatMap(({ productId }) => {
        const price = view.definitions?.products?.find((product) => product.id === productId)?.price;
        if (!price) return [];
        return [...new Set([price.minimumCents, price.defaultCents, price.maximumCents])].map((priceCents) => ({
          buildingId: building.id,
          productId,
          priceCents,
        }));
      }),
    ),
  open_building: (view) => closedOrOpen(view, "closed"),
  close_building: (view) => closedOrOpen(view, "open"),
  dismiss_alert: (view) => (view.alerts ?? []).map((alert) => ({ alertId: alert.id })),
};

function closedOrOpen(view: View, status: string): Record<string, string>[] {
  return (view.buildings ?? []).filter((building) => building.status === status).map((building) => ({ buildingId: building.id }));
}

export const worldAdapter: KindAdapter = {
  metrics: [
    { id: "steps", label: "Steps taken", unit: null },
    { id: "ticks", label: "Ticks", unit: "ticks" },
    { id: "cash", label: "Cash", unit: "cents" },
    { id: "revenue", label: "Total revenue", unit: "cents" },
    { id: "expenses", label: "Total expenses", unit: "cents" },
  ],
  notExercised: [],

  moves(scene) {
    const view = viewOf(scene);
    return scene.actions
      .filter((action) => action.available)
      .flatMap((action): Move[] => (MOVES[action.id]?.(view) ?? []).map((params) => ({ actionId: action.id, params })));
  },

  measure(_first, last) {
    const view = viewOf(last);
    const shown: Record<string, number | undefined> = {
      ticks: view.tick,
      cash: view.finances?.cashCents,
      revenue: view.finances?.revenueTotalCents,
      expenses: view.finances?.expensesTotalCents,
    };
    return Object.fromEntries(Object.entries(shown).filter((entry): entry is [string, number] => entry[1] !== undefined));
  },
};
