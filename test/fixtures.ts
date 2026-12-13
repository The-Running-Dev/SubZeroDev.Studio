// The world, simulation and include fixtures, generated here from the engine's own builders and never edited
// by hand. Hollow Moon is the package's file, read by `readHollowMoon` in `support.ts`.
import {
  buildWorldGraphMvpCampaign,
  type BuiltCampaign,
  type CampaignInclude,
  type PortableCampaign,
  type PortableCatalog,
} from "@the-running-dev/game-engine";
import {
  buildCampaign,
  buildSimulationCampaign,
  toPortable,
  type SimulationCampaignSource,
  type StoryGraphCampaign,
} from "@the-running-dev/game-engine/authoring";

function catalog(title: string): PortableCatalog {
  return { title, description: `${title}, generated for Studio's tests.`, duration: "A test", contentNotice: "None.", featured: false };
}

/** The engine's world-graph MVP campaign, through `toPortable`. */
export function worldFixture(): PortableCampaign {
  const built = buildWorldGraphMvpCampaign();
  if (!built.ok || !built.value) throw new Error(`the world-graph MVP did not build: ${JSON.stringify(built.errors)}`);
  return toPortable(built.value, catalog("World Graph MVP"));
}

export const SIMULATION_FIXTURE_ID = "studio-simulation-fixture";

/** A small simulation: one housing, one location, one background and one scenario. */
export const simulationSource: SimulationCampaignSource = {
  description: { key: "studio-sim.campaign.description", text: "A small simulation for Studio's tests." },
  jobs: [], courses: [], items: [], events: [], npcs: [], opportunities: [], achievements: [], headlines: [],
  difficulties: [], traits: [], skills: [], projects: [], businesses: [], goals: [], employers: [],
  housing: [{
    id: "housing-free",
    name: { key: "studio-sim.housing.free.name", text: "Free Housing" },
    description: { key: "studio-sim.housing.free.description", text: "No rent." },
    upfrontCostCents: 0, weeklyCostCents: 0,
    capacity: 1, comfort: 50, safety: 50, prestige: 0, storage: 0,
    commuteModifier: 0, energyRecoveryModifier: 0, happinessModifier: 0, healthModifier: 0,
    maintenanceRisk: 0, requirements: [], tags: [],
  }],
  locations: [{
    id: "home",
    name: { key: "studio-sim.location.home.name", text: "Home" },
    description: { key: "studio-sim.location.home.description", text: "Where the week starts." },
    connections: [], travelTimeUnits: 0, actionTypes: ["eat", "rest"],
  }],
  backgrounds: [{
    id: "background-default",
    name: { key: "studio-sim.background.default.name", text: "A Fresh Start" },
    description: { key: "studio-sim.background.default.description", text: "No head start." },
    startingAttributes: { intelligence: 50, discipline: 50, charisma: 50, creativity: 50, resilience: 50, wisdom: 50, luck: 50 },
    startingSkills: {}, startingCredentials: [], startingTraits: [], startingCashModifierCents: 0,
  }],
  scenarios: [{
    id: "scenario-short",
    name: { key: "studio-sim.scenario.name", text: "A Short Run" },
    description: { key: "studio-sim.scenario.description", text: "Three weeks." },
    startingBackgroundIds: ["background-default"],
    startingCashCents: 0, startingHousingId: "housing-free", startingLocationId: "home",
    startingInventory: [], goalIds: [], weekLimit: 3, mode: "classic", goalFailurePrecedence: "goals_win",
  }],
  scenarioId: "scenario-short",
  goalFailurePrecedence: "goals_win",
  sceneTemplate: { key: "studio-sim.scene.status", text: "Week {week}." },
  actionLabels: {
    planAdd: { key: "studio-sim.action.plan-add.label", text: "Add to plan" },
    planRemove: { key: "studio-sim.action.plan-remove.label", text: "Remove from plan" },
    planClear: { key: "studio-sim.action.plan-clear.label", text: "Clear plan" },
    endWeek: { key: "studio-sim.action.end-week.label", text: "End week" },
  },
};

/** `simulationSource`, through `buildSimulationCampaign` and `toPortable`. */
export function simulationFixture(): PortableCampaign {
  const { content, authoredText } = buildSimulationCampaign(simulationSource);
  const built = buildCampaign(
    { id: SIMULATION_FIXTURE_ID, kindId: "simulation", version: "1.0.0", titleKey: "studio-sim.campaign.title", content },
    [{ key: "studio-sim.campaign.title", text: "Studio Simulation Fixture" }, ...authoredText],
  );
  if (!built.ok || !built.value) throw new Error(`the simulation fixture did not build: ${JSON.stringify(built.errors)}`);
  return toPortable(built.value, catalog("Studio Simulation Fixture"));
}

export const INCLUDE_HOST_ID = "studio-town";
export const INCLUDE_MODULE_ID = "studio-errand";
export const INCLUDE_MODULE_VERSION = "1.0.0";
/** The module's first scene text, which a playtest of the host reaches through the include. */
export const INCLUDE_MODULE_START_KEY = "studio-errand.start";

function storyGraph(id: string, content: StoryGraphCampaign, strings: [string, string][], includes?: CampaignInclude[]): BuiltCampaign {
  return {
    campaign: { id, kindId: "story-graph", version: INCLUDE_MODULE_VERSION, titleKey: `${id}.title`, content, ...(includes ? { includes } : {}) },
    strings: new Map(strings),
  };
}

/**
 * The include fixtures: a town that sends the player on an errand, and the errand module it includes.
 * The errand's `done` ending returns to the town's `home`.
 */
export function includeFixtures(): { readonly host: PortableCampaign; readonly module: PortableCampaign } {
  const module = storyGraph(
    INCLUDE_MODULE_ID,
    {
      descriptionKey: "studio-errand.description",
      variables: {},
      startNodeId: "start",
      achievements: [],
      nodes: {
        start: {
          id: "start",
          kind: "choice",
          textKey: INCLUDE_MODULE_START_KEY,
          choices: [{ id: "deliver", labelKey: "studio-errand.deliver", goto: "delivered" }],
        },
        delivered: { id: "delivered", kind: "ending", textKey: "studio-errand.delivered", endingId: "done" },
      },
      module: { inputs: [], outputs: [] },
    },
    [
      ["studio-errand.title", "The Errand"],
      ["studio-errand.description", "An errand a town sends you on."],
      [INCLUDE_MODULE_START_KEY, "You carry the parcel across the square."],
      ["studio-errand.deliver", "Deliver it"],
      ["studio-errand.delivered", "Delivered."],
    ],
  );
  const host = storyGraph(
    INCLUDE_HOST_ID,
    {
      descriptionKey: "studio-town.description",
      variables: {},
      startNodeId: "square",
      achievements: [],
      nodes: {
        square: {
          id: "square",
          kind: "choice",
          textKey: "studio-town.square",
          choices: [
            { id: "run-errand", labelKey: "studio-town.run-errand", goto: "errand" },
            { id: "go-home", labelKey: "studio-town.go-home", goto: "home" },
          ],
        },
        home: { id: "home", kind: "ending", textKey: "studio-town.home", endingId: "home" },
      },
    },
    [
      ["studio-town.title", "The Town"],
      ["studio-town.description", "A town with one errand."],
      ["studio-town.square", "The square is busy."],
      ["studio-town.run-errand", "Run the errand"],
      ["studio-town.go-home", "Go home"],
      ["studio-town.home", "Home again."],
    ],
    [{ alias: "errand", ref: { id: INCLUDE_MODULE_ID, version: INCLUDE_MODULE_VERSION }, binding: { exits: { done: "home" } } }],
  );
  return { host: toPortable(host, catalog("Studio Include Host")), module: toPortable(module, catalog("Studio Include Module")) };
}
