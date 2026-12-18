import { describe, expect, it } from 'vitest';
import * as B from '../src/sim/balance';
import { bombPush, dropHazard } from '../src/sim/ghosts';
import { createWorld, getGhost, stepWorld, type SimInput, type World } from '../src/sim/world';

function world(ids = ['a', 'b', 'c']): World {
  let s = 3;
  const w = createWorld(ids, () => ((s = (s * 16807) % 2147483647) / 2147483647));
  w.plan.delay = 1e9; // no shrinking during these tests
  w.pickups.length = 0;
  return w;
}
const steps = (w: World, n: number, inputs = new Map<string, SimInput>()) => {
  for (let i = 0; i < n; i++) {
    stepWorld(w, inputs);
    w.pickups.length = 0; // keep goo out of the way
  }
};
const knockOut = (w: World, id: string) => {
  const b = w.blobs.find((b) => b.id === id)!;
  b.x = w.arenaR + 10;
  b.y = 0;
  steps(w, 70); // fall animation
};

describe('ghosts', () => {
  it('a blob that falls off becomes a ghost floating over the arena', () => {
    const w = world();
    knockOut(w, 'a');
    const g = getGhost(w, 'a')!;
    expect(g).toBeDefined();
    expect(Math.hypot(g.x, g.y)).toBeLessThan(w.arenaR);
    expect(w.events.some((e) => e.type === 'ghost' && e.id === 'a')).toBe(true);
  });

  it('ghosts move with the stick and cannot be hit', () => {
    const w = world();
    knockOut(w, 'a');
    const g = getGhost(w, 'a')!;
    const b = w.blobs.find((b) => b.id === 'b')!;
    // park the ghost right on top of blob b
    g.x = b.x;
    g.y = b.y;
    const bx = b.x;
    steps(w, 10);
    expect(b.x).toBeCloseTo(bx); // no collision with the ghost
    const x0 = g.x;
    steps(w, 30, new Map([['a', { x: 1, y: 0, b: false }]]));
    expect(g.x).toBeGreaterThan(x0 + 100);
  });

  it('drops a hazard on button press, then enforces the cooldown', () => {
    const w = world();
    knockOut(w, 'a');
    const g = getGhost(w, 'a')!;
    g.x = 0; g.y = 0; g.cd = 0;
    const press = new Map([['a', { x: 0, y: 0, b: true, h: 'ice' as const }]]);
    const release = new Map([['a', { x: 0, y: 0, b: false, h: 'ice' as const }]]);
    steps(w, 1, press);
    expect(w.hazards.length).toBe(1);
    expect(w.hazards[0].kind).toBe('ice');
    expect(g.cd).toBeCloseTo(B.HAZARD_COOLDOWN, 1);
    steps(w, 1, release);
    steps(w, 1, press); // still cooling down
    expect(w.hazards.length).toBe(1);
  });
});

describe('hazards', () => {
  it('bomb push falls off with distance and is resisted by mass', () => {
    expect(bombPush(B.BOMB_RADIUS + 1, 1)).toBe(0);
    expect(bombPush(10, 1)).toBeGreaterThan(bombPush(B.BOMB_RADIUS * 0.8, 1));
    expect(bombPush(10, 2.5)).toBeLessThan(bombPush(10, 1));
    expect(bombPush(B.BOMB_RADIUS - 1, 1)).toBeGreaterThanOrEqual(B.BOMB_MIN_PUSH);
  });

  it('a bomb waits for its fuse, then shoves nearby blobs outward but never eliminates directly', () => {
    const w = world();
    const [a, b] = w.blobs;
    a.x = 0; a.y = 0;
    b.x = 300; b.y = 0; // outside the blast
    dropHazard(w, 'bomb', -40, 0, 'c');
    steps(w, Math.floor(B.BOMB_FUSE * 60) - 5);
    expect(Math.hypot(a.vx, a.vy)).toBeLessThan(1);
    steps(w, 10);
    expect(a.vx).toBeGreaterThan(100); // pushed away from the bomb (+x)
    expect(Math.abs(b.vx)).toBeLessThan(1);
    expect(a.status).toBe('alive');
    expect(w.hazards.length).toBe(0);
    expect(w.events.some((e) => e.type === 'boom')).toBe(true);
  });

  it('a bounce pad launches a blob that touches it', () => {
    const w = world();
    const a = w.blobs[0];
    a.x = -60; a.y = 0; a.vx = 150; a.vy = 0;
    dropHazard(w, 'bounce', 0, 0, 'c');
    let launched = 0;
    for (let i = 0; i < 30 && !launched; i++) {
      steps(w, 1);
      if (w.events.some((e) => e.type === 'bounce' && e.id === a.id)) launched = a.vx;
    }
    expect(launched).toBeGreaterThan(B.PAD_MIN_SPEED * 0.95);
    expect(a.status).toBe('alive');
  });

  it('ice makes a blob slide much farther', () => {
    const slide = (ice: boolean) => {
      const w = world();
      const a = w.blobs[0];
      a.x = -50; a.y = 0; a.vx = 200; a.vy = 0;
      for (const o of w.blobs.slice(1)) { o.x = 400; o.y = (o === w.blobs[1] ? 1 : -1) * 300; }
      if (ice) dropHazard(w, 'ice', 0, 0, 'c');
      steps(w, 30);
      return a.x;
    };
    expect(slide(true)).toBeGreaterThan(slide(false) + 25);
  });

  it('hazards disappear when the platform crumbles under them', () => {
    const w = world();
    dropHazard(w, 'ice', w.arenaR - 5, 0, 'c');
    w.plan.delay = 0; // start shrinking now
    steps(w, 120);
    expect(w.hazards.length).toBe(0);
  });
});
