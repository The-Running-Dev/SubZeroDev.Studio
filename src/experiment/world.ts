// The world-graph adapter. A move is one of the engine's actions with parameters the view can fill:
// a building from `buildOptions` on any buildable terrain cell and rotation it allows, a hire from
// `staffOptions`, an action on a building, staff member or alert the view lists, a price the product
// allows, or `advance_ticks`. The engine accepts or refuses every move, so a build that covers the
// only exit is offered like any other.
import type { Scene } from "@the-running-dev/game-engine";
import type { KindAdapter, Move } from "./adapter.js";

/** The parts of the engine's `WorldGraphView` the adapter reads; the engine types the view per kind. */
interface View {
  readonly tick?: number;
  readonly finances?: { readonly cashCents?: number; readonly revenueTotalCents?: number; readonly expensesTotalCents?: number };
  readonly scenario?: { readonly maxTicksPerAction?: number };
  readonly definitions?: {
    readonly terrain?: readonly { readonly id: string; readonly buildable: boolean }[];
    readonly products?: readonly { readonly id: string; readonly price: { readonly minimumCents: number; readonly maximumCents: number; readonly defaultCents: number } }[];
  };
  readonly map?: { readonly terrain?: readonly { readonly x: number; readonly y: number; readonly terrainId: string }[] };
  readonly buildOptions?: readonly { readonly id: string; readonly allowedRotations: readonly number[]; readonly canBuild: boolean }[];
  readonly staffOptions?: readonly { readonly id: string; readonly canHire: boolean }[];
  readonly buildings?: readonly { readonly id: string; readonly prices: readonly { readonly productId: string }[] }[];
  readonly staff?: readonly { readonly id: string }[];
  readonly alerts?: readonly { readonly id: string }[];
}

const viewOf = (scene: Scene): View => (scene.view.kindView ?? {}) as View;

function builds(view: View): Move[] {
  const buildable = new Set((view.definitions?.terrain ?? []).filter((terrain) => terrain.buildable).map((terrain) => terrain.id));
  const cells = (view.map?.terrain ?? []).filter((cell) => buildable.has(cell.terrainId));
  return (view.buildOptions ?? [])
    .filter((option) => option.canBuild)
    .flatMap((option) =>
      option.allowedRotations.flatMap((rotation) =>
        cells.map((cell) => ({ actionId: "build", params: { definitionId: option.id, x: cell.x, y: cell.y, rotation } })),
      ),
    );
}

function prices(view: View): Move[] {
  const products = new Map((view.definitions?.products ?? []).map((product) => [product.id, product.price]));
  return (view.buildings ?? []).flatMap((building) =>
    building.prices.flatMap((entry) => {
      const price = products.get(entry.productId);
      if (!price) return [];
      const cents = [...new Set([price.minimumCents, price.defaultCents, price.maximumCents])];
      return cents.map((priceCents) => ({ actionId: "set_price", params: { buildingId: building.id, productId: entry.productId, priceCents } }));
    }),
  );
}

export const worldAdapter: KindAdapter = {
  metrics: () => [
    { id: "steps", label: "Steps taken", unit: null },
    { id: "ticks", label: "Ticks elapsed", unit: "ticks" },
    { id: "cash", label: "Cash", unit: "cents" },
    { id: "revenueTotal", label: "Total revenue", unit: "cents" },
    { id: "expensesTotal", label: "Total expenses", unit: "cents" },
  ],
  notExercised: [],

  moves(scene) {
    const view = viewOf(scene);
    const buildings = view.buildings ?? [];
    return scene.actions
      .filter((action) => action.available)
      .flatMap((action): Move[] => {
        switch (action.id) {
          case "advance_ticks": {
            const most = view.scenario?.maxTicksPerAction;
            return [...new Set([1, ...(most && most > 1 ? [most] : [])])].map((ticks) => ({ actionId: action.id, params: { ticks } }));
          }
          case "build":
            return builds(view);
          case "demolish":
          case "open_building":
          case "close_building":
            return buildings.map((building) => ({ actionId: action.id, params: { buildingId: building.id } }));
          case "hire_staff":
            return (view.staffOptions ?? []).filter((option) => option.canHire).map((option) => ({ actionId: action.id, params: { definitionId: option.id } }));
          case "fire_staff":
            return (view.staff ?? []).map((member) => ({ actionId: action.id, params: { staffId: member.id } }));
          case "assign_staff":
            return (view.staff ?? []).flatMap((member) => buildings.map((building) => ({ actionId: action.id, params: { staffId: member.id, buildingId: building.id } })));
          case "set_price":
            return prices(view);
          case "dismiss_alert":
            return (view.alerts ?? []).map((alert) => ({ actionId: action.id, params: { alertId: alert.id } }));
          default:
            return [];
        }
      });
  },

  measure(first, last) {
    const start = viewOf(first);
    const view = viewOf(last);
    const metrics: Record<string, number> = {};
    if (view.tick !== undefined && start.tick !== undefined) metrics["ticks"] = view.tick - start.tick;
    const { cashCents, revenueTotalCents, expensesTotalCents } = view.finances ?? {};
    if (cashCents !== undefined) metrics["cash"] = cashCents;
    if (revenueTotalCents !== undefined) metrics["revenueTotal"] = revenueTotalCents;
    if (expensesTotalCents !== undefined) metrics["expensesTotal"] = expensesTotalCents;
    return metrics;
  },
};
