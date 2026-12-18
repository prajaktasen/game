import { describe, expect, it } from 'vitest';
import { collide, type Body, type CollisionParams } from '../src/sim/physics';

const ELASTIC: CollisionParams = { restitution: 1, dashKnockback: 2, minBumpSpeed: 0 };
const body = (o: Partial<Body>): Body => ({ x: 0, y: 0, vx: 0, vy: 0, mass: 1, radius: 10, ...o });
const momentum = (...bs: Body[]) => ({
  x: bs.reduce((s, b) => s + b.mass * b.vx, 0),
  y: bs.reduce((s, b) => s + b.mass * b.vy, 0),
});

describe('collide', () => {
  it('does nothing when circles do not overlap', () => {
    const a = body({ x: 0, vx: 5 });
    const b = body({ x: 25, vx: -5 });
    const r = collide(a, b, ELASTIC);
    expect(r.touching).toBe(false);
    expect(a).toEqual(body({ x: 0, vx: 5 }));
    expect(b).toEqual(body({ x: 25, vx: -5 }));
  });

  it('swaps velocities for an equal-mass head-on elastic collision', () => {
    const a = body({ x: 0, vx: 100 });
    const b = body({ x: 19, vx: -40 });
    const r = collide(a, b, ELASTIC);
    expect(r.bumped).toBe(true);
    expect(a.vx).toBeCloseTo(-40);
    expect(b.vx).toBeCloseTo(100);
    expect(a.vy).toBeCloseTo(0);
  });

  it('conserves momentum for unequal masses (no dash)', () => {
    const a = body({ x: 0, y: 0, vx: 120, vy: 30, mass: 2.5, radius: 16 });
    const b = body({ x: 20, y: 6, vx: -60, vy: 0, mass: 1 });
    const before = momentum(a, b);
    collide(a, b, { restitution: 0.8, dashKnockback: 2, minBumpSpeed: 50 });
    const after = momentum(a, b);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  it('the heavier blob is shoved less', () => {
    const heavy = body({ x: 0, mass: 3, radius: 17 });
    const light = body({ x: 20, vx: -200, mass: 1 });
    const r = collide(heavy, light, ELASTIC);
    expect(r.dvA).toBeLessThan(r.dvB);
    expect(Math.abs(heavy.vx)).toBeLessThan(Math.abs(light.vx - -200));
  });

  it('separates overlapping blobs, moving the heavier one less', () => {
    const heavy = body({ x: 0, mass: 4 });
    const light = body({ x: 10, mass: 1 });
    collide(heavy, light, ELASTIC);
    expect(light.x - heavy.x).toBeCloseTo(20);
    expect(Math.abs(heavy.x)).toBeLessThan(Math.abs(light.x - 10));
  });

  it('applies no impulse when blobs are already separating', () => {
    const a = body({ x: 0, vx: -50 });
    const b = body({ x: 15, vx: 50 });
    const r = collide(a, b, ELASTIC);
    expect(r.touching).toBe(true);
    expect(r.bumped).toBe(false);
    expect(a.vx).toBe(-50);
    expect(b.vx).toBe(50);
  });

  it('a dashing blob knocks its victim back harder without recoiling more', () => {
    const plain = [body({ x: 0, vx: 300 }), body({ x: 19 })];
    const dash = [body({ x: 0, vx: 300, dashing: true }), body({ x: 19 })];
    const p = { restitution: 0.9, dashKnockback: 2, minBumpSpeed: 0 };
    collide(plain[0], plain[1], p);
    collide(dash[0], dash[1], p);
    expect(dash[1].vx).toBeCloseTo(plain[1].vx * 2);
    expect(dash[0].vx).toBeCloseTo(plain[0].vx);
  });

  it('enforces a minimum bump speed for gentle touches', () => {
    const a = body({ x: 0, vx: 5 });
    const b = body({ x: 19 });
    collide(a, b, { restitution: 0.9, dashKnockback: 2, minBumpSpeed: 100 });
    expect(b.vx - a.vx).toBeCloseTo(100);
  });

  it('handles perfectly stacked blobs without NaN', () => {
    const a = body({});
    const b = body({});
    collide(a, b, ELASTIC);
    for (const v of [a.x, a.y, b.x, b.y, a.vx, b.vx]) expect(Number.isFinite(v)).toBe(true);
    expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeCloseTo(20);
  });
});
