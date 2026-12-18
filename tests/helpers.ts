import { createWorld, stepWorld, type SimInput, type World } from '../src/sim/world';

/** Seeded PRNG so tests are repeatable. */
export function seeded(seed: number) {
  return () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
}

/** A world with no shrinking, no pickups and blobs on the usual spawn ring. */
export function makeWorld(ids = ['a', 'b'], seed = 7): World {
  const w = createWorld(ids, seeded(seed));
  w.plan.delay = 1e9;
  return w;
}

/** Make the platform huge so nothing falls off during a test. */
export function bigArena(w: World, r = 5000) {
  w.plan.startRadius = r;
  w.arenaR = r;
  return w;
}

export const STILL = new Map<string, SimInput>();

/** Step `frames` fixed steps, keeping natural pickup spawns out of the way unless `keepPickups`. */
export function run(w: World, frames: number, inputs: Map<string, SimInput> = STILL, keepPickups = false) {
  for (let i = 0; i < frames; i++) {
    stepWorld(w, inputs);
    if (!keepPickups) w.pickups.length = 0;
  }
}

export const secs = (s: number) => Math.round(s * 60);
