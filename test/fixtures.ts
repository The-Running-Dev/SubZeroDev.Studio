// The world, simulation and include fixtures, generated here from the engine's own builders and never edited
// by hand. Hollow Moon is the package's file, read by `readHollowMoon` in `support.ts`.
import {
  buildWorldGraphCampaign,
  buildWorldGraphMvpCampaign,
  type BuiltCampaign,
  type CampaignInclude,
  type PortableCampaign,
  type PortableCatalog,
  type WorldGraphCampaignSource,
} from "@the-running-dev/game-engine";
import {
  buildCampaign,
  buildSimulationCampaign,
  toPortable,
  type EventDefinitionSource,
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
  return structuredClone(toPortable(built.value, catalog("World Graph MVP")));
}

export const LAYOUT_FIXTURE_ID = "studio-layout";

function definitionText(entityId: string): { name: { key: string; text: string }; description: { key: string; text: string } } {
  return {
    name: { key: `${LAYOUT_FIXTURE_ID}.${entityId}.name`, text: `${entityId} name` },
    description: { key: `${LAYOUT_FIXTURE_ID}.${entityId}.description`, text: `${entityId} description` },
  };
}

const guestSpawning = { everyTicks: 1, maxActiveGuests: 1, pool: [{ archetypeId: "guest", weight: 1 }] };

/**
 * A world whose two scenarios share one explicit map with zones and edges, and a second, orthogonal map no
 * scenario uses. Two terrains and one scenery definition give the editor something to choose between.
 */
export const layoutSource: WorldGraphCampaignSource = {
  startScenarioId: "harbour-day",
  ticksPerDay: 100,
  maxTicksPerAction: 10,
  maps: [
    {
      id: "plaza",
      text: definitionText("map-plaza"),
      width: 4,
      height: 3,
      defaultTerrainId: "grass",
      terrainOverrides: [{ position: { x: 0, y: 0 }, terrainId: "stone" }],
      topology: {
        kind: "explicit",
        edges: [
          { from: { x: 0, y: 1 }, to: { x: 1, y: 1 }, edgeCost: 1, allowed: true },
          { from: { x: 1, y: 1 }, to: { x: 2, y: 1 }, edgeCost: 2, allowed: true },
          { from: { x: 2, y: 1 }, to: { x: 3, y: 1 }, edgeCost: 1, allowed: true },
          { from: { x: 2, y: 1 }, to: { x: 1, y: 1 }, edgeCost: 1, allowed: false },
          { from: { x: 1, y: 1 }, to: { x: 1, y: 2 }, edgeCost: 1, allowed: true },
          { from: { x: 1, y: 2 }, to: { x: 1, y: 1 }, edgeCost: 1, allowed: true },
        ],
      },
      zones: [{ id: "market", text: definitionText("zone-market"), cells: [{ x: 1, y: 0 }, { x: 2, y: 0 }], serviceRadius: 1, maxOccupancy: 4 }],
      spawnPoints: [{ x: 0, y: 1 }],
      exits: [{ x: 3, y: 1 }],
      tags: [],
    },
    {
      id: "meadow",
      text: definitionText("map-meadow"),
      width: 3,
      height: 2,
      defaultTerrainId: "grass",
      terrainOverrides: [],
      topology: { kind: "orthogonal_grid" },
      zones: [],
      spawnPoints: [{ x: 0, y: 0 }],
      exits: [{ x: 2, y: 1 }],
      tags: [],
    },
  ],
  terrain: [
    { id: "grass", text: definitionText("terrain-grass"), walkable: true, buildable: true, moveCost: 1, tags: [] },
    { id: "stone", text: definitionText("terrain-stone"), walkable: true, buildable: false, moveCost: 2, tags: [] },
    { id: "water", text: definitionText("terrain-water"), walkable: false, buildable: false, moveCost: 1, tags: [] },
  ],
  scenery: [{ id: "palm", text: definitionText("scenery-palm"), footprint: { width: 1, height: 1 }, allowedRotations: [0, 90], placementRules: [], adjacencyEffects: [], tags: [] }],
  needs: [{ id: "thirst", text: definitionText("need-thirst"), minimum: 0, maximum: 100, criticalBelow: 20, satisfiedAtOrAbove: 70 }],
  opinions: [{ id: "price", text: definitionText("opinion-price"), minimum: -100, maximum: 100, neutral: 0 }],
  products: [{ id: "water", text: definitionText("product-water"), unitCostCents: 50, price: { minimumCents: 100, maximumCents: 300, defaultCents: 100 }, effects: [], litter: null, tags: [] }],
  buildings: [
    {
      id: "kiosk", text: definitionText("building-kiosk"), footprint: { width: 1, height: 1 }, entrances: [{ x: -1, y: 0 }], allowedRotations: [0],
      constructionCostCents: 500, constructionWork: 0, constructionTaskPriority: 0, operatingCostCentsPerDay: 10, initialWear: 90, initialCleanliness: 80,
      placementRules: [], adjacencyEffects: [],
      operation: { kind: "service", products: [{ productId: "water", serviceTicks: 2, initialUnits: null, capacity: null, restockTaskPriority: 0 }], queueMaxLength: 5, baseServiceTicks: 2, staffRequirements: [], staffingTaskPriority: 0, effects: [] },
      tags: [],
    },
  ],
  guestArchetypes: [{
    id: "guest", text: definitionText("guest-guest"), cashCents: { min: 100, max: 100 }, stayTicks: { min: 10, max: 10 }, patienceTicks: { min: 5, max: 5 }, initialSatisfaction: { min: 50, max: 50 },
    needs: [{ needId: "thirst", initial: { min: 50, max: 50 }, driftByCurrentValue: { interpolation: "step", points: [{ input: 0, output: -1 }] }, utilityByCurrentValue: { interpolation: "step", points: [{ input: 0, output: 1 }] } }],
    conditions: [], opinions: [{ definitionId: "price", initial: { min: 0, max: 0 } }], preferences: [], priceResistance: { interpolation: "step", points: [{ input: 0, output: 0 }] },
    preferenceUtilityPerPoint: 0, qualityUtilityPerPoint: 0, attractivenessUtilityPerPoint: 0, travelPenaltyPerCost: 1, queuePenaltyPerTick: 1, safetyPenaltyPerPoint: 1, switchThresholdUtility: 1,
    fallback: { kind: "leave" }, tags: [],
  }],
  staffRoles: [],
  incidents: [],
  objectives: [],
  failures: [{ id: "bankrupt", text: definitionText("failure-bankrupt"), condition: { kind: "compare", metric: { kind: "finance", field: "cashCents" }, op: "lt", value: 0 }, requiredDurationTicks: 1, onTriggered: [], tags: [] }],
  scenarios: [
    {
      id: "harbour-day", text: definitionText("scenario-harbour-day"), mapId: "plaza", startingCashCents: 2000,
      unlockedContent: [{ kind: "building", id: "kiosk" }], activePolicyIds: [], scheduledChanges: [],
      buildingPlacements: [{ definitionId: "kiosk", x: 1, y: 1, rotation: 0, open: true }],
      sceneryPlacements: [{ definitionId: "palm", x: 0, y: 2, rotation: 90 }],
      guestSpawning, objectiveIds: [], failureIds: ["bankrupt"], timeLimitTicks: null, timeLimitFailureId: null, resolutionPrecedence: "objectives_win",
      buildingLimits: [], staffLimits: [], tags: [],
    },
    {
      id: "harbour-night", text: definitionText("scenario-harbour-night"), mapId: "plaza", startingCashCents: 2000,
      unlockedContent: [{ kind: "building", id: "kiosk" }], activePolicyIds: [], scheduledChanges: [],
      buildingPlacements: [{ definitionId: "kiosk", x: 2, y: 2, rotation: 0, open: false }],
      sceneryPlacements: [],
      guestSpawning, objectiveIds: [], failureIds: ["bankrupt"], timeLimitTicks: null, timeLimitFailureId: null, resolutionPrecedence: "objectives_win",
      buildingLimits: [], staffLimits: [], tags: [],
    },
  ],
};

/** `layoutSource`, through `buildWorldGraphCampaign`, `buildCampaign` and `toPortable`. */
export function layoutFixture(): PortableCampaign {
  const { content, authoredText } = buildWorldGraphCampaign(layoutSource);
  const built = buildCampaign(
    { id: LAYOUT_FIXTURE_ID, kindId: "world-graph", version: "1.0.0", titleKey: `${LAYOUT_FIXTURE_ID}.campaign.title`, content },
    [{ key: `${LAYOUT_FIXTURE_ID}.campaign.title`, text: "Studio Layout Fixture" }, ...authoredText],
  );
  if (!built.ok || !built.value) throw new Error(`the layout fixture did not build: ${JSON.stringify(built.errors)}`);
  return structuredClone(toPortable(built.value, catalog("Studio Layout Fixture")));
}

export const SIMULATION_FIXTURE_ID = "studio-simulation-fixture";

/** A small simulation: one housing, one location, one background and one scenario. */
export const simulationSource: SimulationCampaignSource = {
  description: { key: "studio-sim.campaign.description", text: "A small simulation for Studio's tests." },
  jobs: [], courses: [], items: [], npcs: [], opportunities: [], achievements: [], headlines: [],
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
  // One event chain, its events out of step order, one step without a number and one event outside it.
  // Weight 0 keeps each out of the weekly draw, so no playtest of the fixture ever fires one.
  eventChains: [{ id: "chain-move", scope: "game", label: { key: "studio-sim.chain.move.label", text: "Moving House" } }],
  events: [
    chainEvent("event-move-day", "Moving Day", { chainId: "chain-move", chainStep: 2 }),
    chainEvent("event-move-after", "Settling In", { chainId: "chain-move" }),
    chainEvent("event-quiet", "A Quiet Week", {}),
    chainEvent("event-move-plan", "Planning the Move", { chainId: "chain-move", chainStep: 1, scheduledEvents: [{ eventId: "event-move-day", inWeeks: 2 }] }),
  ],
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

/** An event, in the chain and at the step `step` names, whose automatic outcome schedules `scheduledEvents`. */
function chainEvent(
  id: string,
  title: string,
  step: { readonly chainId?: string; readonly chainStep?: number; readonly scheduledEvents?: { eventId: string; inWeeks: number }[] },
): EventDefinitionSource {
  return {
    id,
    category: "life",
    title: { key: `studio-sim.event.${id}.title`, text: title },
    description: { key: `studio-sim.event.${id}.description`, text: `${title}.` },
    weight: 0,
    conditions: { all: [] },
    tags: [],
    ...(step.chainId === undefined ? {} : { chainId: step.chainId }),
    ...(step.chainStep === undefined ? {} : { chainStep: step.chainStep }),
    automaticOutcome: { effects: [], messages: [], ...(step.scheduledEvents === undefined ? {} : { scheduledEvents: step.scheduledEvents }) },
  };
}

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
