// The world and simulation fixtures, generated here from the engine's own builders and never edited
// by hand. Hollow Moon is the package's file, read by `readHollowMoon` in `support.ts`.
import { buildWorldGraphMvpCampaign, type PortableCampaign, type PortableCatalog } from "@the-running-dev/game-engine";
import { buildCampaign, buildSimulationCampaign, toPortable, type SimulationCampaignSource } from "@the-running-dev/game-engine/authoring";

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
