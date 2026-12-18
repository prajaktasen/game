import { describe, expect, it } from 'vitest';
import * as B from '../src/sim/balance';

describe('arena scaling', () => {
  it('start radius grows with sqrt(n)', () => {
    expect(B.arenaStartRadius(8) / B.arenaStartRadius(2)).toBeCloseTo(2);
    expect(B.arenaStartRadius(4)).toBeCloseTo(B.ARENA_RADIUS_PER_SQRT_N * 2);
  });

  it('platform area per player stays constant', () => {
    const perPlayer = (n: number) => (Math.PI * B.arenaStartRadius(n) ** 2) / n;
    expect(perPlayer(12)).toBeCloseTo(perPlayer(2));
  });

  it('the arena is gone within ~60-120 s for every supported player count', () => {
    for (let n = 2; n <= 12; n++) {
      const t = B.maxRoundTime(B.arenaPlan(n));
      expect(t).toBeGreaterThanOrEqual(60);
      expect(t).toBeLessThanOrEqual(120);
    }
  });

  it('radius is full during the delay, shrinks monotonically and ends at 0', () => {
    const plan = B.arenaPlan(6);
    expect(B.arenaRadiusAt(plan, 0)).toBe(plan.startRadius);
    expect(B.arenaRadiusAt(plan, plan.delay)).toBe(plan.startRadius);
    let prev = Infinity;
    for (let t = 0; t <= B.maxRoundTime(plan) + 1; t += 0.25) {
      const r = B.arenaRadiusAt(plan, t);
      expect(r).toBeLessThanOrEqual(prev + 1e-9);
      prev = r;
    }
    expect(B.arenaRadiusAt(plan, plan.delay + plan.shrinkTime)).toBeCloseTo(plan.finalRadius);
    expect(B.arenaRadiusAt(plan, B.maxRoundTime(plan))).toBe(0);
  });

  it('bigger arenas shrink faster (units/s) so round length stays similar', () => {
    const speed = (n: number) => {
      const p = B.arenaPlan(n);
      return (p.startRadius - p.finalRadius) / p.shrinkTime;
    };
    expect(speed(12)).toBeGreaterThan(speed(2));
  });

  it('blob radius follows the size multiplier', () => {
    expect(B.blobRadius(1)).toBe(B.BLOB_BASE_RADIUS);
    expect(B.blobRadius(B.BIG_SCALE)).toBeCloseTo(B.BLOB_BASE_RADIUS * 1.6);
  });

  it('mass follows the size: 1 at normal, BIG_MASS when Big, TINY_MASS when tiny, monotonic between', () => {
    expect(B.massForScale(1)).toBeCloseTo(1);
    expect(B.massForScale(B.BIG_SCALE)).toBeCloseTo(B.BIG_MASS);
    expect(B.massForScale(B.TINY_SCALE)).toBeCloseTo(B.TINY_MASS);
    let prev = 0;
    for (let s = 0.5; s <= 1.8; s += 0.05) {
      const m = B.massForScale(s);
      expect(m).toBeGreaterThan(prev);
      prev = m;
    }
  });
});

describe('pickup scaling', () => {
  it('spawn rates grow with player count', () => {
    expect(B.gooSpawnRate(8)).toBeGreaterThan(B.gooSpawnRate(4));
    expect(B.gooSpawnRate(12)).toBeGreaterThan(B.gooSpawnRate(8));
    expect(B.giftSpawnRate(12) / B.giftSpawnRate(6)).toBeCloseTo(2);
  });
  it('gifts are rarer than goo at every player count, and never above 2 on the field', () => {
    for (let n = 2; n <= 12; n++) {
      expect(B.giftSpawnRate(n)).toBeLessThan(B.gooSpawnRate(n));
      expect(B.giftMaxOnArena(n)).toBeGreaterThanOrEqual(1);
      expect(B.giftMaxOnArena(n)).toBeLessThanOrEqual(2);
    }
  });
  it('Big defaults: about 1.6x radius, about 2.5x mass, about 8 s', () => {
    expect(B.BIG_SCALE).toBeCloseTo(1.6, 1);
    expect(B.BIG_MASS).toBeCloseTo(2.5, 1);
    expect(B.BIG_DURATION).toBeCloseTo(8, 0);
  });
});
