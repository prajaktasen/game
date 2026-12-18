import { describe, expect, it } from 'vitest';
import * as B from '../src/sim/balance';
import { aliveBlobs, checkShowdown, createWorld, eliminate, stepWorld } from '../src/sim/world';
import { makeWorld, run, secs, seeded } from './helpers';

const rule = (o: Partial<Parameters<typeof B.shouldStartShowdown>[0]> = {}) =>
  B.shouldStartShowdown({ started: false, alive: 2, n: 4, t: 5, arenaFrac: 1, ...o });

describe('showdown trigger rule', () => {
  it('starts when exactly two are alive in a bigger round', () => {
    expect(rule()).toBe(true);
    expect(rule({ n: 12 })).toBe(true);
  });
  it('does not start with 3+ alive, or with 1 or 0 alive', () => {
    expect(rule({ alive: 3 })).toBe(false);
    expect(rule({ alive: 1 })).toBe(false);
    expect(rule({ alive: 0 })).toBe(false);
  });
  it('only once per round', () => {
    expect(rule({ started: true })).toBe(false);
  });
  it('a 2-player round does not start it immediately', () => {
    expect(rule({ n: 2, t: 0 })).toBe(false);
    expect(rule({ n: 2, t: B.SHOWDOWN_2P_DELAY - 0.1 })).toBe(false);
  });
  it('a 2-player round starts after the delay...', () => {
    expect(rule({ n: 2, t: B.SHOWDOWN_2P_DELAY })).toBe(true);
  });
  it('...or once the arena has shrunk enough, whichever is first', () => {
    expect(rule({ n: 2, t: 1, arenaFrac: B.SHOWDOWN_2P_ARENA_FRACTION + 0.01 })).toBe(false);
    expect(rule({ n: 2, t: 1, arenaFrac: B.SHOWDOWN_2P_ARENA_FRACTION })).toBe(true);
  });
});

describe('showdown in the world', () => {
  it('starts once, when the third-to-last blob is out (ghosts do not count)', () => {
    const w = makeWorld(['a', 'b', 'c']);
    expect(checkShowdown(w)).toBe(false);
    eliminate(w, 'c', 'debug');
    expect(aliveBlobs(w).length).toBe(2);
    expect(checkShowdown(w)).toBe(true);
    expect(w.showdown).toBe(true);
    expect(w.showdownIds.sort()).toEqual(['a', 'b']);
    expect(w.events.filter((e) => e.type === 'showdown')).toHaveLength(1);
    expect(checkShowdown(w)).toBe(false); // never twice
    expect(w.events.filter((e) => e.type === 'showdown')).toHaveLength(1);
  });

  it('a 2-player world waits for the delay', () => {
    const w = makeWorld(['a', 'b']);
    expect(checkShowdown(w)).toBe(false);
    w.t = B.SHOWDOWN_2P_DELAY + 0.1;
    expect(checkShowdown(w)).toBe(true);
  });

  it('a 2-player world starts when the arena has shrunk to the fraction', () => {
    const w = createWorld(['a', 'b'], seeded(3));
    w.plan.delay = 0;
    w.plan.shrinkTime = 8; // fast shrink so the fraction is reached before the delay
    let started = false;
    for (let i = 0; i < secs(60) && !started; i++) {
      stepWorld(w, new Map());
      w.pickups.length = 0;
      for (const b of w.blobs) { b.x = 0; b.y = 0; b.vx = b.vy = 0; } // keep them on the platform
      started = checkShowdown(w);
    }
    expect(started).toBe(true);
    expect(w.t).toBeLessThan(B.SHOWDOWN_2P_DELAY);
    expect(w.arenaR / w.plan.startRadius).toBeLessThanOrEqual(B.SHOWDOWN_2P_ARENA_FRACTION + 0.01);
  });

  it('the arena shrinks faster during the showdown', () => {
    const slow = makeWorld(['a', 'b']);
    const fast = makeWorld(['a', 'b']);
    for (const w of [slow, fast]) w.plan.delay = 0;
    fast.showdown = true;
    fast.shrinkMult = B.SHOWDOWN_SHRINK_MULT;
    for (const w of [slow, fast]) for (let i = 0; i < secs(5); i++) { stepWorld(w, new Map()); for (const b of w.blobs) { b.x = b.y = b.vx = b.vy = 0; } }
    expect(fast.shrinkT).toBeCloseTo(slow.shrinkT * B.SHOWDOWN_SHRINK_MULT, 3);
    expect(fast.arenaR).toBeLessThan(slow.arenaR);
  });

  it('stops spawning new pickups (toggle in balance.ts)', () => {
    const spawnsWith = (showdown: boolean) => {
      const w = makeWorld(['a', 'b', 'c', 'd']);
      w.t = B.GOO_SPAWN_DELAY + 1;
      w.gooAcc = 5;
      w.giftAcc = 5;
      if (showdown) w.showdown = true;
      run(w, 3, undefined, true);
      return w.pickups.length;
    };
    expect(spawnsWith(false)).toBeGreaterThan(0);
    expect(spawnsWith(true)).toBe(B.SHOWDOWN_NO_PICKUPS ? 0 : spawnsWith(false));
  });
});
