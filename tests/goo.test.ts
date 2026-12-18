import { describe, expect, it } from 'vitest';
import * as B from '../src/sim/balance';
import { collide } from '../src/sim/physics';
import { giveBig, spawnPickup, stepWorld, targetScale } from '../src/sim/world';
import { bigArena, makeWorld, run, secs, STILL } from './helpers';

/** Put a goo pickup right on blob `a` and let it be eaten. */
function eat(w: ReturnType<typeof makeWorld>, id = 'a') {
  const b = w.blobs.find((x) => x.id === id)!;
  spawnPickup(w, 'goo', b.x, b.y);
  stepWorld(w, STILL);
  return b;
}

describe('Big (goo) state', () => {
  it('eating goo makes the blob Big for BIG_DURATION and removes the pickup', () => {
    const w = makeWorld();
    const a = eat(w);
    expect(a.bigT).toBeCloseTo(B.BIG_DURATION, 1);
    expect(w.pickups.length).toBe(0);
    expect(w.events.some((e) => e.type === 'eat' && e.id === 'a' && !e.refill)).toBe(true);
    expect(targetScale(a)).toBe(B.BIG_SCALE);
  });

  it('grows smoothly (squishily) to the fixed Big radius and mass', () => {
    const w = makeWorld();
    const a = eat(w);
    expect(a.radius).toBeLessThan(B.BLOB_BASE_RADIUS * 1.2); // not instant
    run(w, secs(1.5));
    expect(a.radius).toBeCloseTo(B.BLOB_BASE_RADIUS * B.BIG_SCALE, 0);
    expect(a.mass).toBeCloseTo(B.BIG_MASS, 1);
  });

  it('does not stack: more goo while Big only refills the timer', () => {
    const w = makeWorld();
    const a = eat(w);
    run(w, secs(1.5));
    const timeBefore = a.bigT;
    expect(timeBefore).toBeLessThan(B.BIG_DURATION - 1);
    eat(w);
    expect(a.bigT).toBeCloseTo(B.BIG_DURATION, 1);
    expect(w.events.some((e) => e.type === 'eat' && e.refill)).toBe(true);
    run(w, secs(2));
    expect(a.radius).toBeCloseTo(B.BLOB_BASE_RADIUS * B.BIG_SCALE, 0); // same size, not bigger
    expect(a.mass).toBeCloseTo(B.BIG_MASS, 1);
  });

  it('runs out after BIG_DURATION, shrinks back to normal and emits a pop event once', () => {
    const w = makeWorld();
    const a = eat(w);
    let pops = 0;
    for (let i = 0; i < secs(B.BIG_DURATION + 3); i++) {
      stepWorld(w, STILL);
      w.pickups.length = 0;
      pops += w.events.filter((e) => e.type === 'bigEnd' && e.id === 'a').length;
      w.events.length = 0;
    }
    expect(pops).toBe(1);
    expect(a.bigT).toBe(0);
    expect(a.radius).toBeCloseTo(B.BLOB_BASE_RADIUS, 0);
    expect(a.mass).toBeCloseTo(1, 1);
  });

  it('the shrink overshoots a little (squishy) instead of creeping down', () => {
    const w = makeWorld();
    const a = eat(w);
    run(w, secs(B.BIG_DURATION - 0.5));
    let minScale = 9;
    for (let i = 0; i < secs(2.5); i++) {
      stepWorld(w, STILL);
      w.pickups.length = 0;
      minScale = Math.min(minScale, a.scale);
    }
    expect(minScale).toBeLessThan(1);
    expect(minScale).toBeGreaterThan(0.7);
  });

  /** A dashing attacker slams into a stationary Big blob. */
  function slam(bigT: number) {
    const w = bigArena(makeWorld());
    const [a, b] = w.blobs;
    b.x = 0; b.y = 0; b.bigT = bigT; b.scale = B.BIG_SCALE; b.radius = B.blobRadius(B.BIG_SCALE); b.mass = B.BIG_MASS;
    a.x = -(a.radius + b.radius) + 2; a.y = 0; a.vx = 1400; a.vy = 0; a.dashT = 0.2;
    return { w, a, b };
  }

  it('a hard hit takes BIG_HIT_PENALTY off the bar (and not the old mass shedding)', () => {
    const { w, b } = slam(B.BIG_DURATION);
    stepWorld(w, STILL);
    expect(w.events.some((e) => e.type === 'bigHit' && e.id === 'b')).toBe(true);
    expect(b.bigT).toBeCloseTo(B.BIG_DURATION - B.BIG_HIT_PENALTY, 1);
    expect(b.bigT).toBeGreaterThan(0);
  });

  it('one collision cannot drain the bar twice (hit cooldown)', () => {
    const { w, a, b } = slam(B.BIG_DURATION);
    stepWorld(w, STILL);
    a.x = b.x - (a.radius + b.radius) + 2; a.y = b.y; a.vx = 1400; a.dashT = 0.2; // slam again at once
    stepWorld(w, STILL);
    expect(b.bigT).toBeGreaterThan(B.BIG_DURATION - B.BIG_HIT_PENALTY - 0.1);
  });

  it('if the hit empties the bar the blob goes back to normal size', () => {
    const { w, b } = slam(1);
    stepWorld(w, STILL);
    expect(b.bigT).toBe(0);
    expect(w.events.some((e) => e.type === 'bigEnd' && e.id === 'b')).toBe(true);
    expect(targetScale(b)).toBe(1);
    run(w, secs(2));
    expect(b.radius).toBeCloseTo(B.BLOB_BASE_RADIUS, 0);
  });

  it('a gentle bump does not touch the bar', () => {
    const w = makeWorld();
    const [a, b] = w.blobs;
    b.x = 0; b.y = 0; b.bigT = 5; b.scale = B.BIG_SCALE; b.radius = B.blobRadius(B.BIG_SCALE); b.mass = B.BIG_MASS;
    a.x = -(a.radius + b.radius) + 1; a.y = 0; a.vx = 60;
    stepWorld(w, STILL);
    expect(b.bigT).toBeGreaterThan(4.9);
  });

  it('Big is harder to shove (more mass) but dashes with more knockback', () => {
    const params = { restitution: 0.75, dashKnockback: B.DASH_KNOCKBACK, minBumpSpeed: B.MIN_BUMP_SPEED };
    // same shove on a normal vs a Big blob
    const shove = (mass: number) => {
      const victim = { x: 0, y: 0, vx: 0, vy: 0, mass, radius: 30 };
      collide({ x: -59, y: 0, vx: 500, vy: 0, mass: 1, radius: 30 }, victim, params);
      return victim.vx;
    };
    expect(shove(B.BIG_MASS)).toBeLessThan(shove(1) * 0.6);
    // same dash from a normal vs a Big attacker (equal speed)
    const dashHit = (power: number) => {
      const victim = { x: 0, y: 0, vx: 0, vy: 0, mass: 1, radius: 30 };
      collide({ x: -59, y: 0, vx: 500, vy: 0, mass: 1, radius: 30, dashing: true, dashPower: power }, victim, params);
      return victim.vx;
    };
    expect(dashHit(B.BIG_DASH_POWER)).toBeGreaterThan(dashHit(1));
  });

  it('...but slower: a Big blob accelerates and tops out below a normal one', () => {
    const w = bigArena(makeWorld());
    const [a, b] = w.blobs;
    a.x = -300; a.y = -200; b.x = 300; b.y = 200;
    giveBig(w, b);
    const go = new Map([['a', { x: 1, y: 0, b: false }], ['b', { x: -1, y: 0, b: false }]]);
    run(w, secs(2.5), go);
    expect(Math.hypot(b.vx, b.vy)).toBeLessThan(Math.hypot(a.vx, a.vy) * 0.8);
  });
});

describe('pickup rarity and rules', () => {
  it('goo is rare: nothing early, never above the cap, only a few per round', () => {
    const w = makeWorld(['a', 'b', 'c', 'd']);
    run(w, secs(B.GOO_SPAWN_DELAY - 1), STILL, true);
    expect(w.pickups.length).toBe(0);
    let spawned = 0;
    let peak = 0;
    for (let i = 0; i < secs(60); i++) {
      stepWorld(w, STILL);
      spawned += w.events.filter((e) => e.type === 'spawn' && e.kind === 'goo').length;
      w.events.length = 0;
      peak = Math.max(peak, w.pickups.filter((p) => p.kind === 'goo').length);
    }
    expect(peak).toBeLessThanOrEqual(B.gooMaxOnArena(4));
    // only ONE goo at a time, and nobody eats it here, so exactly one appears
    expect(peak).toBe(1);
    expect(spawned).toBe(1);
  });

  it('there is only ever one goo at a time, at any player count', () => {
    for (let n = 2; n <= 12; n++) expect(B.gooMaxOnArena(n)).toBe(1);
  });

  it('a new goo shows up reasonably soon after one is eaten (more often than before)', () => {
    const w = makeWorld(['a', 'b', 'c', 'd']);
    w.t = B.GOO_SPAWN_DELAY + 1;
    const gaps: number[] = [];
    for (let k = 0; k < 4; k++) {
      let t = 0;
      while (!w.pickups.some((p) => p.kind === 'goo') && t < 120) {
        stepWorld(w, STILL);
        w.events.length = 0;
        t += B.SIM_DT;
      }
      gaps.push(t);
      w.pickups = w.pickups.filter((p) => p.kind !== 'goo'); // "eaten"
      w.gooAcc = 0;
    }
    const avg = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    expect(Math.max(...gaps)).toBeLessThan(60);
    expect(avg).toBeLessThan(30);
    expect(1 / B.gooSpawnRate(4)).toBeLessThan(20);
  });

  it('ghosts and knocked-out blobs cannot collect pickups', () => {
    const w = makeWorld(['a', 'b', 'c']);
    const a = w.blobs[0];
    a.x = 0; a.y = 0;
    a.status = 'out';
    spawnPickup(w, 'goo', 0, 0);
    spawnPickup(w, 'gift', 0, 0);
    stepWorld(w, STILL);
    expect(w.pickups.length).toBe(2);
    expect(a.bigT).toBe(0);
  });

  it('pickups swallowed by the shrinking edge disappear', () => {
    const w = makeWorld();
    const old = spawnPickup(w, 'goo', w.arenaR - 5, 0)!;
    w.plan.delay = 0;
    run(w, secs(10), STILL, true);
    // (a fresh goo may have spawned meanwhile; the edge one must be gone)
    expect(w.pickups.some((p) => p.id === old.id)).toBe(false);
  });
});
