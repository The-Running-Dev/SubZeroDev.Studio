// The simulation adapter. A week is planned one action at a time (`plan.add`), then `end_week` plays
// it. Each target comes from the player view; an action type whose target or amount the view does not
// list is not exercised.
import type { Scene } from "@the-running-dev/game-engine";
import type { KindAdapter, Move } from "./adapter.js";

/** The parts of the engine's `SimulationView` the adapter reads; the engine types the view per kind. */
interface View {
  readonly calendar?: { readonly currentWeek?: number };
  readonly finances?: { readonly cashCents?: number };
  readonly goals?: readonly { readonly status: string }[];
  readonly plan?: { readonly actions: readonly unknown[]; readonly availableActionTypes: readonly string[] };
  readonly pendingEventResponses?: readonly { readonly id: string; readonly availableChoiceIds: readonly string[] }[];
  readonly world?: {
    readonly locations?: readonly { readonly definitionId: string }[];
    readonly jobMarket?: { readonly openings?: readonly { readonly jobId: string }[] };
  };
  readonly activeOpportunities?: readonly { readonly id: string }[];
  readonly inventory?: readonly { readonly instanceId: string }[];
  readonly education?: { readonly enrollments?: readonly { readonly courseId: string }[] };
  readonly relationships?: readonly { readonly npcId: string }[];
}

const UNTARGETED = new Set(["work", "work_overtime", "search_for_work", "negotiate_job_terms", "eat", "rest", "exercise", "pay_bills"]);

/** Where the view lists what each targeted action type can name. */
const TARGETS: Readonly<Record<string, (view: View) => readonly string[]>> = {
  apply_for_job: (view) => (view.world?.jobMarket?.openings ?? []).map((opening) => opening.jobId),
  attend_class: enrolled,
  study: enrolled,
  withdraw_course: enrolled,
  travel: (view) => (view.world?.locations ?? []).map((location) => location.definitionId),
  socialize: (view) => (view.relationships ?? []).map((relationship) => relationship.npcId),
  maintain_item: items,
  repair_item: items,
  sell_item: items,
  accept_opportunity: opportunities,
  decline_opportunity: opportunities,
};

function enrolled(view: View): readonly string[] {
  return (view.education?.enrollments ?? []).map((enrollment) => enrollment.courseId);
}
function items(view: View): readonly string[] {
  return (view.inventory ?? []).map((item) => item.instanceId);
}
function opportunities(view: View): readonly string[] {
  return (view.activeOpportunities ?? []).map((opportunity) => opportunity.id);
}

function planned(view: View): Move[] {
  return (view.plan?.availableActionTypes ?? []).flatMap((actionType): Move[] => {
    if (actionType === "respond_to_event") {
      return (view.pendingEventResponses ?? []).flatMap((response) =>
        response.availableChoiceIds.map((choiceId) => ({ actionId: "plan.add", params: { actionType, targetId: response.id, choiceId } })),
      );
    }
    if (UNTARGETED.has(actionType)) return [{ actionId: "plan.add", params: { actionType } }];
    return (TARGETS[actionType]?.(view) ?? []).map((targetId) => ({ actionId: "plan.add", params: { actionType, targetId } }));
  });
}

const viewOf = (scene: Scene): View => (scene.view.kindView ?? {}) as View;

export const simulationAdapter: KindAdapter = {
  metrics: () => [
    { id: "steps", label: "Steps taken", unit: null },
    { id: "weeksElapsed", label: "Weeks elapsed", unit: "weeks" },
    { id: "cash", label: "Cash", unit: "cents" },
    { id: "goalsMet", label: "Goals met", unit: null },
  ],
  notExercised: [
    "enroll_course",
    "shop",
    "move_housing",
    "start_project",
    "work_on_project",
    "start_business",
    "operate_business",
    "borrow_money",
    "repay_debt",
    "deposit_savings",
    "invest",
  ],

  moves(scene) {
    const view = viewOf(scene);
    return scene.actions
      .filter((action) => action.available)
      .flatMap((action): Move[] => {
        switch (action.id) {
          case "plan.add":
            return planned(view);
          case "plan.remove":
            return (view.plan?.actions ?? []).map((_entry, index) => ({ actionId: action.id, params: { index } }));
          case "plan.clear":
          case "end_week":
            return [{ actionId: action.id }];
          default:
            return [];
        }
      });
  },

  measure(first, last) {
    const start = viewOf(first);
    const view = viewOf(last);
    const metrics: Record<string, number> = {};
    const week = view.calendar?.currentWeek;
    const firstWeek = start.calendar?.currentWeek;
    if (week !== undefined && firstWeek !== undefined) metrics["weeksElapsed"] = week - firstWeek;
    const cash = view.finances?.cashCents;
    if (cash !== undefined) metrics["cash"] = cash;
    if (view.goals !== undefined) metrics["goalsMet"] = view.goals.filter((goal) => goal.status === "completed").length;
    return metrics;
  },
};
