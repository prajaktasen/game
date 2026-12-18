import { describe, expect, it } from 'vitest';
import * as B from '../src/sim/balance';
import { applyRandomPrank, hasEffect, inStink, PRANKS, safeDirection, slideReach } from '../src/sim/pranks';
import { spawnPickup, stepWorld, type SimInput } from '../src/sim/world';
import { bigArena, makeWorld, run, secs, STILL } from './helpers';

const go = (id: string, x: number, y = 0, b = false) => new Map<string, SimInput>([[id, { x, y, b }]]);

describe('prank table', () => {
  it('has the 8 pranks, each with name, icon, target and effect', () => {
    expect(PRANKS.map((p) => p.id).sort()).toEqual(['backfire', 'banana', 'butter', 'hiccups', 'lag', 'reverse', 'stink', 'swap']);
    for (const p of PRANKS) {
      expect(p.name.length).toBeGreaterThan(3);
      expect(p.icon.length).toBeGreaterThan(0);
      expect(['collector', 'randomOpponent', 'allOpponents', 'nearestOpponent']).toContain(p.target);
      expect(typeof p.effect).toBe('function');
    }
  });

  it('durations match the requested defaults', () => {
    const d = Object.fromEntries(PRANKS.map((p) => [p.id, p.duration]));
    expect(d).toMatchObject({ reverse: 5, butter: 6, hiccups: 5, lag: 4, stink: 6, backfire: 5 });
    expect(B.LAG_DELAY).toBeCloseTo(0.4);
  });
});

describe('helpers', () => {
  it('slideReach grows with speed and slipperiness', () => {
    expect(slideReach(600, 0.2, 1)).toBeGreaterThan(slideReach(300, 0.2, 1));
    expect(slideReach(500, 0.1, 1)).toBeGreaterThan(slideReach(500, 1, 1));
  });
  it('safeDirection keeps the requested direction when it is safe and turns inward when it is not', () => {
    const safe = safeDirection(0, 0, 1, 0, 100, 300);
    expect(safe).toEqual({ x: 1, y: 0 });
    const turned = safeDirection(250, 0, 1, 0, 100, 300); // straight out would end at 350 > 300
    expect(Math.hypot(250 + turned.x * 100, turned.y * 100)).toBeLessThanOrEqual(300);
    expect(turned.x).toBeLessThan(1);
  });
});

describe('individual pranks', () => {
  it('reversed controls: the target moves the opposite way', () => {
    const w = bigArena(makeWorld());
    const b = w.blobs[1];
    applyRandomPrank(w, w.blobs[0], 'reverse');
    expect(hasEffect(b, 'reverse')).toBe(true);
    run(w, secs(0.5), go('b', 1));
    expect(b.vx).toBeLessThan(-50);
  });

  it('reversed controls end after 5 seconds', () => {
    const w = bigArena(makeWorld());
    applyRandomPrank(w, w.blobs[0], 'reverse');
    run(w, secs(B.PRANK_REVERSE_TIME + 0.2));
    expect(hasEffect(w.blobs[1], 'reverse')).toBe(false);
  });

  it('butter paws: the target coasts much farther', () => {
    const coast = (butter: boolean) => {
      const w = bigArena(makeWorld());
      const b = w.blobs[1];
      if (butter) applyRandomPrank(w, w.blobs[0], 'butter');
      b.vx = 250; b.vy = 0;
      const x0 = b.x;
      run(w, secs(2));
      return b.x - x0;
    };
    expect(coast(true)).toBeGreaterThan(coast(false) * 1.8);
  });

  it('hiccups: random small kicks while active, and the blob stays alive near the edge', () => {
    const w = makeWorld(['a', 'b', 'c']);
    const b = w.blobs[1];
    applyRandomPrank(w, w.blobs[0], 'hiccups');
    const victim = w.blobs.find((x) => hasEffect(x, 'hiccup'))!;
    victim.x = w.arenaR - 45; victim.y = 0; victim.vx = victim.vy = 0; // right at the edge
    let kicks = 0;
    for (let i = 0; i < secs(B.PRANK_HICCUP_TIME + 0.5); i++) {
      stepWorld(w, STILL);
      w.pickups.length = 0;
      kicks += w.events.filter((e) => e.type === 'hiccup').length;
      w.events.length = 0;
    }
    expect(kicks).toBeGreaterThanOrEqual(3);
    expect(victim.status).toBe('alive');
    void b;
  });

  it('laggy legs: ALL opponents react 0.4 s late; the collector is unaffected', () => {
    const w = bigArena(makeWorld(['a', 'b', 'c']));
    applyRandomPrank(w, w.blobs[0], 'lag');
    const collector = w.blobs[0];
    const opps = w.blobs.slice(1);
    expect(opps.every((o) => hasEffect(o, 'lag'))).toBe(true);
    expect(hasEffect(collector, 'lag')).toBe(false);
    const victim = opps[0];
    run(w, 3); // the prank lands while the stick is neutral...
    const inputs = go(victim.id, 1); // ...then the player pushes right
    run(w, secs(0.3), inputs);
    expect(Math.abs(victim.vx)).toBeLessThan(5); // nothing yet
    run(w, secs(0.5), inputs);
    expect(victim.vx).toBeGreaterThan(50); // now it kicks in
  });

  it('banana peel: lands under the NEAREST opponent, is harmless to its owner, and launches the victim in a slide', () => {
    const w = bigArena(makeWorld(['a', 'b', 'c']));
    const [a, b, c] = w.blobs;
    a.x = 0; a.y = 0; b.x = 120; b.y = 0; c.x = 900; c.y = 0;
    applyRandomPrank(w, a, 'banana');
    expect(w.props.length).toBe(1);
    expect(w.props[0].kind).toBe('banana');
    expect(Math.hypot(w.props[0].x - b.x, w.props[0].y - b.y)).toBeLessThan(2);
    run(w, secs(B.BANANA_ARM_TIME - 0.3));
    expect(hasEffect(b, 'slide')).toBe(false); // not armed yet
    run(w, secs(0.6));
    expect(hasEffect(b, 'slide')).toBe(true);
    expect(Math.hypot(b.vx, b.vy)).toBeGreaterThan(B.BANANA_SPEED * 0.7);
    expect(w.props.length).toBe(0);
    expect(hasEffect(a, 'slide')).toBe(false);
  });

  it('banana slide never carries the victim off the platform', () => {
    const w = makeWorld(['a', 'b']);
    const [a, b] = w.blobs;
    a.x = -50; a.y = 0;
    b.x = w.arenaR - 60; b.y = 0; b.vx = 100; // heading out, near the edge
    applyRandomPrank(w, a, 'banana');
    run(w, secs(4));
    expect(b.status).toBe('alive');
  });

  it('stink cloud: the collector leaves clouds; others inside are slowed, the collector is immune', () => {
    const w = bigArena(makeWorld());
    const [a, b] = w.blobs;
    applyRandomPrank(w, a, 'stink');
    expect(hasEffect(a, 'stink')).toBe(true);
    run(w, secs(1), go('a', 1));
    expect(w.props.filter((p) => p.kind === 'stink').length).toBeGreaterThan(2);
    const cloud = w.props.find((p) => p.kind === 'stink')!;
    b.x = cloud.x; b.y = cloud.y;
    expect(inStink(w, b)).toBe(true);
    expect(inStink(w, a)).toBe(false);
    // slowed: top speed inside the cloud is well below normal
    const inside = (ghostly: boolean) => {
      const w2 = bigArena(makeWorld());
      const v = w2.blobs[1];
      v.x = 0; v.y = 0; w2.blobs[0].x = 4000; w2.blobs[0].y = 4000;
      if (ghostly) w2.props.push({ id: 99, kind: 'stink', x: 0, y: 0, owner: 'a', age: 0, timer: 99, radius: 3000 });
      run(w2, secs(2), go('b', 1));
      return Math.hypot(v.vx, v.vy);
    };
    expect(inside(true)).toBeLessThan(inside(false) * 0.6);
  });

  it('stink clouds fade away after their lifetime', () => {
    const w = bigArena(makeWorld());
    applyRandomPrank(w, w.blobs[0], 'stink');
    run(w, secs(B.PRANK_STINK_TIME + B.STINK_CLOUD_LIFETIME + 1));
    expect(w.props.length).toBe(0);
  });

  it('swap places: collector and a random opponent trade positions', () => {
    const w = bigArena(makeWorld());
    const [a, b] = w.blobs;
    const pa = [a.x, a.y];
    const pb = [b.x, b.y];
    applyRandomPrank(w, a, 'swap');
    expect([a.x, a.y]).toEqual(pb);
    expect([b.x, b.y]).toEqual(pa);
  });

  it('backfire: the collector turns tiny, light and fast; it wears off', () => {
    const top = (backfire: boolean) => {
      const w = bigArena(makeWorld());
      const a = w.blobs[0];
      if (backfire) applyRandomPrank(w, a, 'backfire');
      run(w, secs(1.2), go('a', 1));
      return { a, speed: Math.hypot(a.vx, a.vy) };
    };
    const t = top(true);
    expect(t.a.radius).toBeCloseTo(B.BLOB_BASE_RADIUS * B.TINY_SCALE, 0);
    expect(t.a.mass).toBeCloseTo(B.TINY_MASS, 1);
    expect(t.speed).toBeGreaterThan(top(false).speed * 1.5);
    const w = bigArena(makeWorld());
    applyRandomPrank(w, w.blobs[0], 'backfire');
    run(w, secs(B.PRANK_BACKFIRE_TIME + 2));
    expect(w.blobs[0].radius).toBeCloseTo(B.BLOB_BASE_RADIUS, 0);
  });
});

describe('prank rules', () => {
  it('picking up a gift applies a random prank immediately and emits an event', () => {
    const w = bigArena(makeWorld(['a', 'b', 'c']));
    const a = w.blobs[0];
    spawnPickup(w, 'gift', a.x, a.y);
    stepWorld(w, STILL);
    const ev = w.events.find((e) => e.type === 'prank');
    expect(ev).toBeDefined();
    expect(w.pickups.length).toBe(0);
    if (ev && ev.type === 'prank') {
      expect(ev.collector).toBe(a.id);
      expect(ev.targets.length).toBeGreaterThan(0);
    }
  });

  it('every prank is seen when picking at random (no prank is unreachable)', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 200; seed++) {
      const w = bigArena(makeWorld(['a', 'b', 'c'], seed));
      const def = applyRandomPrank(w, w.blobs[0]);
      if (def) seen.add(def.id);
    }
    expect(seen.size).toBe(PRANKS.length);
  });

  it('ghosts are never targeted; with no opponents left only self-pranks are possible', () => {
    const w = bigArena(makeWorld(['a', 'b', 'c']));
    const [a, b, c] = w.blobs;
    b.status = 'out';
    c.status = 'falling';
    for (let seed = 1; seed <= 100; seed++) {
      w.rand = (() => { let s = seed; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();
      const def = applyRandomPrank(w, a);
      expect(def).not.toBeNull();
      expect(def!.target).toBe('collector');
    }
    expect(b.effects.length + c.effects.length).toBe(0);
  });

  it('pranks never eliminate a blob by themselves (all 8 pranks, many seeds, edge starts)', () => {
    for (let seed = 1; seed <= 24; seed++) {
      for (const p of PRANKS) {
        const w = makeWorld(['a', 'b', 'c'], seed);
        const [a, b, c] = w.blobs;
        // park everyone safely inside, b and c near the edge
        a.x = 0; a.y = 0; a.vx = a.vy = 0;
        b.x = w.arenaR * 0.8; b.y = 0; b.vx = b.vy = 0;
        c.x = -w.arenaR * 0.8; c.y = 0; c.vx = c.vy = 0;
        applyRandomPrank(w, a, p.id);
        run(w, secs(7));
        for (const x of w.blobs) expect(x.status).toBe('alive');
      }
    }
  });
});
