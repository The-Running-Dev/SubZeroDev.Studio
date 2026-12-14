// The seeded random policy's draw (invariant 25): everything comes from the run's seed and the step
// number, so equal requests give equal runs.
import { createHash } from "node:crypto";
import type { Move } from "./adapter.js";

/** Draws whole numbers below a bound, from the run's seed and this step number. */
export function drawer(seed: string, step: number): (bound: number) => number {
  let count = 0;
  return (bound) => createHash("sha256").update(JSON.stringify([seed, step, count++])).digest().readUInt32BE(0) % bound;
}

/** What a move is drawn by, in order: the verb first, then each parameter. */
const PARTS: readonly ((move: Move) => unknown)[] = [
  (move) => move.actionId,
  (move) => move.params?.["actionType"],
  (move) => move.params?.["targetId"],
  (move) => move.params?.["choiceId"] ?? move.params?.["index"],
];

/** One of `moves`, which is not empty. A verb with many targets is no likelier than one with none. */
export function drawMove(moves: readonly Move[], draw: (bound: number) => number): Move {
  let left = moves;
  for (const part of PARTS) {
    const values = [...new Set(left.map(part))];
    const value = values[draw(values.length)];
    left = left.filter((move) => part(move) === value);
  }
  return left[draw(left.length)] as Move;
}
