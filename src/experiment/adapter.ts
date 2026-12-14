// A kind adapter is the only per-kind balancing code (design/10-design.md): it turns the engine's
// offered actions and the player's view into moves, and reads the metrics from that view. It decides
// nothing about whether a move is legal: the engine accepts or refuses it.
import type { ActionParams, Scene } from "@the-running-dev/game-engine";
import type { MetricInfo } from "../shared/contract.js";

export interface Move {
  readonly actionId: string;
  readonly params?: ActionParams;
}

export interface KindAdapter {
  /** Every metric a run of this campaign can have, given its first scene and its strings. */
  metrics(first: Scene, strings: Readonly<Record<string, string>>): readonly MetricInfo[];
  /** What the view gives no way to fill the parameters of, so no run ever submits it. */
  readonly notExercised: readonly string[];
  /** Every move the scene's offered actions and view can fill. */
  moves(scene: Scene): readonly Move[];
  /** The metrics `last` shows, measured from `first`; one the view does not show is absent. */
  measure(first: Scene, last: Scene): Record<string, number>;
}
