import { describe, expect, it } from 'vitest';
import * as B from '../src/sim/balance';
import { grantPowers, POWERS, updateDecoys, usePower } from '../src/sim/powerups';
import { getBlob, stepWorld, type SimInput, type World } from '../src/sim/world';
import { hasEffect } from '../src/sim/pranks';
import { bigArena, makeWorld, run, secs } from './helpers';

const give = (w: World, id: string, p: 'decoy' | 'freeze' | 'gravity') => (getBlob(w, id)!.power = p);
const place = (w: World, id: string, x: number, y: number) => {
  const b = getBlob(w, id)!;
  b.x = x; b.y = y; b.vx = b.vy = 0;
};

describe('power-up dealing', () => {
  it('every alive player gets exactly one power-up, secretly', () => {
    const w = makeWorld(['a', 'b', 'c', 'd']);
    grantPowers(w);
    for (const b of w.blobs) expect(POWERS.map((p) => p.id)).toContain(b.power);
  });
  it('all three power-ups can be dealt', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed < 40; seed++) {
      const w = makeWorld(['a', 'b', 'c'], seed);
      grantPowers(w);
      w.blobs.forEach((b) => seen.add(b.power!));
    }
    expect(seen).toEqual(new Set(['decoy', 'freeze', 'gravity']));
  });
  it('is one use only, and only alive blobs that hold one can use it', () => {
    const w = makeWorld(['a', 'b']);
    expect(usePower(w, 'a')).toBe(false); // none held
    give(w, 'a', 'freeze');
    expect(usePower(w, 'a')).toBe(true);
    expect(getBlob(w, 'a')!.power).toBeNull();
    expect(usePower(w, 'a')).toBe(false);
    give(w, 'b', 'freeze');
    getBlob(w, 'b')!.status = 'falling';
    expect(usePower(w, 'b')).toBe(false);
    expect(usePower(w, 'nobody')).toBe(false);
  });
  it('emits an event so everyone can see what was used', () => {
    const w = makeWorld(['a', 'b']);
    give(w, 'a', 'gravity');
    usePower(w, 'a');
    expect(w.events.find((e) => e.type === 'power')).toMatchObject({ id: 'a', power: 'gravity' });
  });
});

describe('freeze', () => {
  it('freezes every opponent but not the user, for FREEZE_TIME', () => {
    const w = bigArena(makeWorld(['a', 'b', 'c']));
    give(w, 'a', 'freeze');
    usePower(w, 'a');
    expect(hasEffect(getBlob(w, 'a')!, 'freeze')).toBe(false);
    expect(hasEffect(getBlob(w, 'b')!, 'freeze')).toBe(true);
    expect(hasEffect(getBlob(w, 'c')!, 'freeze')).toBe(true);
    run(w, secs(B.FREEZE_TIME + 0.3));
    expect(hasEffect(getBlob(w, 'b')!, 'freeze')).toBe(false);
  });

  it('frozen blobs ignore steering and cannot dash, but the user can still move', () => {
    const w = bigArena(makeWorld(['a', 'b']));
    place(w, 'a', -400, 0);
    place(w, 'b', 400, 0);
    give(w, 'a', 'freeze');
    usePower(w, 'a');
    const push: Map<string, SimInput> = new Map([['a', { x: 1, y: 0, b: false }], ['b', { x: -1, y: 0, b: false }]]);
    run(w, secs(1), push);
    expect(Math.abs(getBlob(w, 'b')!.x - 400)).toBeLessThan(5);
    expect(getBlob(w, 'a')!.x).toBeGreaterThan(-400 + 40);
    // holding the dash button while frozen does nothing
    const hold: Map<string, SimInput> = new Map([['b', { x: -1, y: 0, b: true }]]);
    run(w, secs(0.5), hold);
    expect(getBlob(w, 'b')!.dashT).toBe(0);
  });

  it('a frozen blob can still be shoved by others', () => {
    const w = bigArena(makeWorld(['a', 'b']));
    place(w, 'a', 0, 0);
    place(w, 'b', 90, 0);
    give(w, 'a', 'freeze');
    usePower(w, 'a');
    getBlob(w, 'a')!.vx = 600;
    run(w, secs(0.3));
    expect(getBlob(w, 'b')!.x).toBeGreaterThan(90);
  });
});

describe('gravity pull', () => {
  it('pulls opponents within range toward the user, not those out of range', () => {
    const w = bigArena(makeWorld(['a', 'b', 'c']));
    place(w, 'a', 0, 0);
    place(w, 'b', 300, 0);
    place(w, 'c', 0, B.GRAVITY_RANGE + 200);
    give(w, 'a', 'gravity');
    usePower(w, 'a');
    run(w, secs(1));
    expect(getBlob(w, 'b')!.x).toBeLessThan(300 - 30);
    expect(getBlob(w, 'c')!.y).toBeGreaterThan(B.GRAVITY_RANGE + 190);
  });

  it('lasts GRAVITY_TIME, then stops', () => {
    const w = bigArena(makeWorld(['a', 'b']));
    place(w, 'a', 0, 0);
    place(w, 'b', 400, 0);
    give(w, 'a', 'gravity');
    usePower(w, 'a');
    run(w, secs(B.GRAVITY_TIME + 0.2));
    expect(hasEffect(getBlob(w, 'a')!, 'gravity')).toBe(false);
    const x = getBlob(w, 'b')!.x;
    run(w, secs(2));
    // after it ends nothing keeps pulling (only friction slows it down)
    expect(getBlob(w, 'b')!.x).toBeGreaterThanOrEqual(x - 60);
  });

  it('pulled blobs pile up next to you instead of overlapping', () => {
    const w = bigArena(makeWorld(['a', 'b']));
    place(w, 'a', 0, 0);
    place(w, 'b', 200, 0);
    give(w, 'a', 'gravity');
    usePower(w, 'a');
    run(w, secs(B.GRAVITY_TIME));
    const d = Math.hypot(getBlob(w, 'b')!.x, getBlob(w, 'b')!.y);
    expect(d).toBeGreaterThan(30 + 30 - 6);
  });
});

describe('decoy', () => {
  it('creates a fake with the owner id and size, and not a real (alive) blob', () => {
    const w = bigArena(makeWorld(['a', 'b']));
    give(w, 'a', 'decoy');
    usePower(w, 'a');
    expect(w.decoys).toHaveLength(1);
    expect(w.decoys[0].id).toBe('a');
    expect(w.decoys[0].radius).toBe(getBlob(w, 'a')!.radius);
    // never counts toward who is alive
    expect(w.blobs.filter((b) => b.status === 'alive')).toHaveLength(2);
  });

  it('wanders off for DECOY_TIME and then pops', () => {
    const w = bigArena(makeWorld(['a', 'b']));
    give(w, 'a', 'decoy');
    usePower(w, 'a');
    const d = w.decoys[0];
    const x0 = d.x, y0 = d.y;
    run(w, secs(1));
    expect(Math.hypot(d.x - x0, d.y - y0)).toBeGreaterThan(40);
    run(w, secs(B.DECOY_TIME));
    expect(w.decoys).toHaveLength(0);
    expect(w.events.some((e) => e.type === 'decoyPop')).toBe(true);
  });

  it('pops when hit hard by a dashing blob', () => {
    const w = bigArena(makeWorld(['a', 'b']));
    place(w, 'a', 0, 0);
    place(w, 'b', 300, 0);
    give(w, 'a', 'decoy');
    usePower(w, 'a');
    const d = w.decoys[0];
    d.x = 100; d.y = 0; d.vx = d.vy = 0; d.heading = 0; d.life = 50;
    const b = getBlob(w, 'b')!;
    b.vx = -900;
    b.dashT = 0.3;
    for (let i = 0; i < secs(1) && w.decoys.length; i++) stepWorld(w, new Map());
    expect(w.decoys).toHaveLength(0);
  });

  it('pops (instead of lingering) when it leaves the platform', () => {
    const w = makeWorld(['a', 'b']);
    give(w, 'a', 'decoy');
    usePower(w, 'a');
    w.decoys[0].x = w.arenaR + 50;
    updateDecoys(w, B.SIM_DT);
    expect(w.decoys).toHaveLength(0);
  });

  it('a decoy never ends the round or eliminates its owner', () => {
    const w = bigArena(makeWorld(['a', 'b']));
    give(w, 'a', 'decoy');
    usePower(w, 'a');
    run(w, secs(B.DECOY_TIME + 1));
    expect(w.blobs.every((b) => b.status === 'alive')).toBe(true);
  });
});
