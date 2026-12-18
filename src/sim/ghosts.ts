/**
 * Ghost saboteurs: eliminated players float over the arena and drop hazards.
 * Hazards only shove or slide blobs; they never eliminate anyone directly.
 */
import * as B from './balance';
import type { HazardKind } from '../shared/protocol';
import type { Blob, SimInput, World } from './world';

export interface Ghost {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Seconds until the next hazard can be dropped. */
  cd: number;
  prevB: boolean;
}

export interface Hazard {
  id: number;
  kind: HazardKind;
  x: number;
  y: number;
  /** Who dropped it. */
  owner: string;
  age: number;
  /** Bomb: seconds until it explodes. Pads/ice: seconds until they vanish. */
  timer: number;
  /** Bounce pad: squash animation 0..1 after launching something. */
  boing: number;
}

export function makeGhost(id: string, x: number, y: number): Ghost {
  return { id, x, y, vx: 0, vy: 0, cd: B.GHOST_FIRST_DROP_DELAY, prevB: true };
}

export function hazardRadius(kind: HazardKind): number {
  return kind === 'bomb' ? B.BOMB_RADIUS : kind === 'bounce' ? B.PAD_RADIUS : B.ICE_RADIUS;
}

export function dropHazard(w: World, kind: HazardKind, x: number, y: number, owner: string): Hazard {
  const h: Hazard = {
    id: w.nextHazardId++,
    kind,
    x,
    y,
    owner,
    age: 0,
    timer: kind === 'bomb' ? B.BOMB_FUSE : kind === 'bounce' ? B.PAD_LIFETIME : B.ICE_LIFETIME,
    boing: 0,
  };
  w.hazards.push(h);
  w.events.push({ type: 'hazardDrop', kind, x, y, owner });
  return h;
}

/** Move ghost cursors and handle drops. */
export function updateGhosts(w: World, inputs: Map<string, SimInput>, dt: number) {
  const limit = w.arenaR + B.GHOST_EDGE_MARGIN;
  for (const g of w.ghosts) {
    const inp = inputs.get(g.id);
    let ix = inp?.x ?? 0;
    let iy = inp?.y ?? 0;
    const m = Math.hypot(ix, iy);
    if (m > 1) {
      ix /= m;
      iy /= m;
    }
    // Smooth floaty motion.
    const k = Math.min(1, dt * 10);
    g.vx += (ix * B.GHOST_SPEED - g.vx) * k;
    g.vy += (iy * B.GHOST_SPEED - g.vy) * k;
    g.x += g.vx * dt;
    g.y += g.vy * dt;
    const d = Math.hypot(g.x, g.y);
    if (d > limit && d > 0) {
      g.x *= limit / d;
      g.y *= limit / d;
    }
    g.cd = Math.max(0, g.cd - dt);
    const b = !!inp?.b;
    if (b && !g.prevB && g.cd <= 0 && Math.hypot(g.x, g.y) < w.arenaR) {
      dropHazard(w, inp?.h ?? 'bomb', g.x, g.y, g.id);
      g.cd = B.HAZARD_COOLDOWN;
    }
    g.prevB = b;
  }
}

/** Is this blob's center on an ice patch right now? */
export function onIce(w: World, b: Blob): boolean {
  for (const h of w.hazards) {
    if (h.kind === 'ice' && Math.hypot(b.x - h.x, b.y - h.y) < B.ICE_RADIUS) return true;
  }
  return false;
}

/** Shove from a bomb at distance d (pure, exported for tests). */
export function bombPush(d: number, mass: number): number {
  if (d > B.BOMB_RADIUS) return 0;
  const k = 1 - d / B.BOMB_RADIUS;
  return Math.max(B.BOMB_MIN_PUSH, B.BOMB_PUSH * Math.sqrt(k)) / Math.pow(mass, B.BOMB_MASS_EXP);
}

/** Tick hazards: bombs explode, pads launch, everything expires or falls off the edge. */
export function updateHazards(w: World, dt: number) {
  for (const h of w.hazards) {
    h.age += dt;
    h.timer -= dt;
    h.boing = Math.max(0, h.boing - dt * 3);
    if (h.kind === 'bomb' && h.timer <= 0) {
      for (const b of w.blobs) {
        if (b.status !== 'alive') continue;
        let dx = b.x - h.x;
        let dy = b.y - h.y;
        let d = Math.hypot(dx, dy);
        if (d > B.BOMB_RADIUS) continue;
        if (d < 1e-3) {
          const a = w.rand() * Math.PI * 2;
          dx = Math.cos(a);
          dy = Math.sin(a);
          d = 1;
        }
        const push = bombPush(d, b.mass);
        b.vx += (dx / d) * push;
        b.vy += (dy / d) * push;
        b.hitT = Math.max(b.hitT, 0.8);
        b.lastHitBy = h.owner;
        b.lastHitAt = w.t;
        b.sqAngle = Math.atan2(dy, dx);
        b.sqV -= 6;
        b.wobble = Math.min(3, b.wobble + 1.5);
      }
      w.events.push({ type: 'boom', x: h.x, y: h.y, owner: h.owner });
    }
    if (h.kind === 'bounce') {
      for (const b of w.blobs) {
        if (b.status !== 'alive' || b.padCd > 0) continue;
        const dx = b.x - h.x;
        const dy = b.y - h.y;
        const d = Math.hypot(dx, dy);
        if (d > B.PAD_RADIUS + b.radius * 0.4) continue;
        const sp = Math.hypot(b.vx, b.vy);
        // Launch along the blob's travel direction (or away from the pad if it's sitting still).
        let nx = sp > 30 ? b.vx / sp : dx / (d || 1);
        let ny = sp > 30 ? b.vy / sp : dy / (d || 1);
        if (d < 1e-3 && sp <= 30) {
          const a = w.rand() * Math.PI * 2;
          nx = Math.cos(a);
          ny = Math.sin(a);
        }
        const out = Math.max(B.PAD_MIN_SPEED, sp * B.PAD_SPEED_MULT);
        b.vx = nx * out;
        b.vy = ny * out;
        b.padCd = B.PAD_BLOB_COOLDOWN;
        b.lastHitBy = h.owner;
        b.lastHitAt = w.t;
        b.sqAngle = Math.atan2(ny, nx);
        b.sqV += 8;
        b.wobble = Math.min(3, b.wobble + 1);
        h.boing = 1;
        w.events.push({ type: 'bounce', id: b.id, x: h.x, y: h.y });
      }
    }
  }
  w.hazards = w.hazards.filter((h) => h.timer > 0 && Math.hypot(h.x, h.y) < w.arenaR);
}
