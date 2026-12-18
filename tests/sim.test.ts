import { describe, expect, it } from 'vitest';
import { maxRoundTime, SIM_DT } from '../src/sim/balance';
import { botInput, newBrain } from '../src/sim/bot';
import { aliveBlobs, createWorld, stepWorld, type SimInput } from '../src/sim/world';

/** Deterministic PRNG so the test is stable. */
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function botRound(n: number, seed: number) {
  const rand = mulberry32(seed);
  const ids = Array.from({ length: n }, (_, i) => `b${i}`);
  const w = createWorld(ids, rand);
  const brains = new Map(ids.map((id) => [id, newBrain(rand)]));
  const inputs = new Map<string, SimInput>();
  let bumps = 0;
  while (aliveBlobs(w).length > 1 && w.t < maxRoundTime(w.plan) + 5) {
    for (const b of w.blobs) inputs.set(b.id, botInput(w, b, brains.get(b.id)!, rand));
    stepWorld(w, inputs, SIM_DT);
    bumps += w.events.filter((e) => e.type === 'bump').length;
    w.events.length = 0;
  }
  return { t: w.t, alive: aliveBlobs(w).length, bumps, w };
}

describe('bot-only rounds', () => {
  it('spawns blobs evenly spaced on the platform', () => {
    const w = createWorld(['a', 'b', 'c', 'd'], mulberry32(1));
    const d = w.blobs.map((b) => Math.hypot(b.x, b.y));
    for (const x of d) expect(x).toBeCloseTo(d[0]);
    expect(d[0]).toBeLessThan(w.arenaR);
  });

  for (const n of [2, 4, 8, 12]) {
    it(`a ${n}-bot round always ends, before the arena is gone`, () => {
      const times: number[] = [];
      for (let s = 1; s <= 6; s++) {
        const r = botRound(n, s * 31 + n);
        expect(r.alive).toBeLessThanOrEqual(1);
        expect(r.t).toBeLessThanOrEqual(maxRoundTime(r.w.plan) + 1.5);
        expect(r.bumps).toBeGreaterThan(0);
        for (const b of r.w.blobs) for (const v of [b.x, b.y, b.vx, b.vy]) expect(Number.isFinite(v)).toBe(true);
        times.push(Math.round(r.t));
      }
      console.log(`n=${n} round lengths (s): ${times.join(', ')}`);
    });
  }
});
