import * as B from './balance';
import { collide, type CollisionParams } from './physics';
import { makeGhost, onIce, updateGhosts, updateHazards, type Ghost, type Hazard } from './ghosts';
import {
  applyRandomPrank,
  hasEffect,
  inStink,
  updateBlobEffects,
  updateProps,
  type ActiveEffect,
  type PrankId,
  type Prop,
} from './pranks';
import { applyGravity, updateDecoys, type Decoy, type PowerId } from './powerups';
import type { HazardKind } from '../shared/protocol';

export interface SimInput {
  x: number;
  y: number;
  b: boolean;
  /** Selected hazard (ghosts only). */
  h?: HazardKind;
}
export const NO_INPUT: SimInput = { x: 0, y: 0, b: false };

export type BlobStatus = 'alive' | 'falling' | 'out';

export interface Blob {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Current mass / radius: follow `scale` (see massForScale / blobRadius). */
  mass: number;
  radius: number;
  status: BlobStatus;
  /** Unit facing direction (last movement direction). */
  fx: number;
  fy: number;
  charging: boolean;
  /** 0..1 */
  charge: number;
  /** Remaining dash-knockback window (s). */
  dashT: number;
  /** Remaining dash cooldown (s). */
  dashCd: number;
  /** Seconds since the blob started falling. */
  fallT: number;
  /** Who last bumped us hard, and when (round time): used to credit knockouts. */
  lastHitBy: string | null;
  lastHitAt: number;

  // ---- size: Big (goo) and Backfire (prank) change this
  /** Animated radius multiplier (spring, so it overshoots a little = squishy). */
  scale: number;
  scaleV: number;
  /** Seconds of Big left (0 = not Big). */
  bigT: number;
  /** Seconds until another hard hit can take time off the Big bar. */
  bigHitCd: number;

  // ---- prank effects
  effects: ActiveEffect[];
  /** Delayed inputs while "laggy legs" is active. */
  lagQ: { t: number; x: number; y: number; b: boolean }[];
  hiccupT: number;
  stinkT: number;
  /** Secret one-use power-up held (only its owner's phone knows), or null. */
  power: PowerId | null;

  // ---- presentation state (driven by the sim so it stays in sync)
  /** 0..1 dizzy/flash after a hard hit, decays. */
  hitT: number;
  /** Squash spring: value and velocity. Negative = squashed along sqAngle. */
  sq: number;
  sqV: number;
  sqAngle: number;
  /** Smoothed look direction for the googly eyes. */
  lookX: number;
  lookY: number;
  /** Extra wobble amount (1 = idle). */
  wobble: number;
  /** Round time when the blob was eliminated (for ordering). */
  outAt: number;
  /** Bounce-pad cooldown (s). */
  padCd: number;
  /** Center currently on an ice patch (for rendering too). */
  iced: boolean;
}

export type PickupKind = 'goo' | 'gift';

/** Something lying on the platform that a blob can grab. */
export interface Pickup {
  id: number;
  kind: PickupKind;
  x: number;
  y: number;
  /** Seconds since it appeared (spawn pop animation). */
  age: number;
}

export type SimEvent =
  | { type: 'bump'; x: number; y: number; strength: number; a: string; b: string; hard: boolean; by: string }
  | { type: 'chargeStart'; id: string }
  | { type: 'dash'; id: string; x: number; y: number; charge: number; dx: number; dy: number }
  /** `by`: who knocked them off (hit them hard within the last few seconds), if anyone. */
  | { type: 'fall'; id: string; x: number; y: number; by: string | null }
  /** Ate goo and became Big (or refilled the bar if already Big). */
  | { type: 'eat'; id: string; x: number; y: number; refill: boolean }
  /** A hard hit took time off a Big blob's bar. */
  | { type: 'bigHit'; id: string; x: number; y: number; left: number }
  /** Big ran out: the blob shrinks back with a pop. */
  | { type: 'bigEnd'; id: string; x: number; y: number }
  | { type: 'spawn'; kind: PickupKind; x: number; y: number }
  | { type: 'prank'; prank: PrankId; collector: string; targets: string[]; x: number; y: number }
  | { type: 'slip'; id: string; x: number; y: number }
  | { type: 'hiccup'; id: string; x: number; y: number }
  | { type: 'out'; id: string; reason: 'fell' | 'disconnected' | 'removed' | 'debug' }
  | { type: 'ghost'; id: string }
  | { type: 'hazardDrop'; kind: HazardKind; x: number; y: number; owner: string }
  | { type: 'boom'; x: number; y: number; owner: string }
  | { type: 'bounce'; id: string; x: number; y: number }
  /** The final-two showdown begins (banner, sting, zoom). `ids` are the blobs the camera follows. */
  | { type: 'showdown'; ids: string[] }
  /** A power-up was used. */
  | { type: 'power'; id: string; power: PowerId; x: number; y: number }
  /** A decoy vanished (timeout, hard hit or edge). */
  | { type: 'decoyPop'; id: string; x: number; y: number };

export interface World {
  /** Round time (s), counts only while playing. */
  t: number;
  n: number;
  plan: B.ArenaPlan;
  arenaR: number;
  /** Arena-shrink clock (s). Equals `t` until the showdown, then runs `shrinkMult` times faster. */
  shrinkT: number;
  shrinkMult: number;
  /** The showdown has started (once per round). */
  showdown: boolean;
  /** Blobs the showdown camera frames (the final two; all alive blobs if forced in debug). */
  showdownIds: string[];
  blobs: Blob[];
  pickups: Pickup[];
  nextPickupId: number;
  /** Fractional spawns carried between steps (only accumulate while below the cap). */
  gooAcc: number;
  giftAcc: number;
  /** Banana peels and stink clouds left by pranks. */
  props: Prop[];
  nextPropId: number;
  /** Fake blobs from the decoy power-up (not part of `blobs`, never count as alive). */
  decoys: Decoy[];
  /** Eliminated players floating over the arena. */
  ghosts: Ghost[];
  hazards: Hazard[];
  nextHazardId: number;
  rand: () => number;
  /** Events produced by the last step(s); the caller drains this. */
  events: SimEvent[];
}

const COLLISION: CollisionParams = {
  restitution: B.RESTITUTION,
  dashKnockback: B.DASH_KNOCKBACK,
  minBumpSpeed: B.MIN_BUMP_SPEED,
};

export function makeBlob(id: string, x: number, y: number, fx: number, fy: number): Blob {
  return {
    id, x, y, vx: 0, vy: 0, mass: 1, radius: B.blobRadius(1), status: 'alive',
    fx, fy, charging: false, charge: 0, dashT: 0, dashCd: 0, fallT: 0, lastHitBy: null, lastHitAt: -99,
    scale: 1, scaleV: 0, bigT: 0, bigHitCd: 0,
    effects: [], lagQ: [], hiccupT: 0, stinkT: 0, power: null,
    hitT: 0, sq: 0, sqV: 0, sqAngle: 0, lookX: fx * 0.4, lookY: fy * 0.4, wobble: 1, outAt: 0,
    padCd: 0, iced: false,
  };
}

/** New round: blobs spawn evenly spaced around a ring, facing the center. */
export function createWorld(ids: string[], rand: () => number = Math.random): World {
  const n = ids.length;
  const plan = B.arenaPlan(n);
  const ring = plan.startRadius * B.SPAWN_RING;
  const offset = rand() * Math.PI * 2;
  const order = [...ids].sort(() => rand() - 0.5);
  const blobs = order.map((id, i) => {
    const a = offset + (i / n) * Math.PI * 2;
    const x = Math.cos(a) * ring;
    const y = Math.sin(a) * ring;
    return makeBlob(id, x, y, -Math.cos(a), -Math.sin(a));
  });
  return {
    t: 0, n, plan, arenaR: plan.startRadius, shrinkT: 0, shrinkMult: 1, showdown: false, showdownIds: [], blobs,
    pickups: [], nextPickupId: 1, gooAcc: 0, giftAcc: 0,
    props: [], nextPropId: 1, decoys: [],
    ghosts: [], hazards: [], nextHazardId: 1, rand, events: [],
  };
}

export const aliveBlobs = (w: World) => w.blobs.filter((b) => b.status === 'alive');
export const getBlob = (w: World, id: string) => w.blobs.find((b) => b.id === id);

export const getGhost = (w: World, id: string) => w.ghosts.find((g) => g.id === id);

/**
 * Take a blob out of the round right now. 'disconnected' and 'debug' turn it
 * into a ghost like a fall does; 'removed' (player left the game) does not.
 */
export function eliminate(w: World, id: string, reason: 'disconnected' | 'removed' | 'debug') {
  const b = getBlob(w, id);
  if (!b || b.status === 'out') return;
  setOut(w, b, reason);
}

/** Take a blob out of the round. Players who fell or dropped become ghosts. */
function setOut(w: World, b: Blob, reason: 'fell' | 'disconnected' | 'removed' | 'debug') {
  b.status = 'out';
  b.outAt = w.t;
  clearStatus(b);
  w.events.push({ type: 'out', id: b.id, reason });
  if (reason !== 'removed' && !getGhost(w, b.id)) {
    // Start the ghost where the blob was, pulled back onto the platform.
    const d = Math.hypot(b.x, b.y);
    const k = d > w.arenaR * 0.8 ? (w.arenaR * 0.8) / d : 1;
    w.ghosts.push(makeGhost(b.id, b.x * k, b.y * k));
    w.events.push({ type: 'ghost', id: b.id });
  }
}

/** Big, prank effects and charging all end when a blob stops being alive. */
function clearStatus(b: Blob) {
  b.bigT = 0;
  b.effects = [];
  b.lagQ = [];
  b.charging = false;
  b.charge = 0;
}

// ------------------------------------------------------------- Big / size

/** Ate goo: become Big, or just refill the timer if already Big (never stacks). */
export function giveBig(w: World, b: Blob, x = b.x, y = b.y) {
  const refill = b.bigT > 0;
  b.bigT = B.BIG_DURATION;
  if (!refill) {
    b.sqV += 5;
    b.wobble = Math.min(3, b.wobble + 1);
  }
  w.events.push({ type: 'eat', id: b.id, x, y, refill });
}

function endBig(w: World, b: Blob) {
  b.bigT = 0;
  // The spring shrinks it with an overshoot; add a squish kick and let the renderer pop.
  b.sqV -= 7;
  b.wobble = Math.min(3, b.wobble + 2);
  w.events.push({ type: 'bigEnd', id: b.id, x: b.x, y: b.y });
}

/** Size the blob is heading for: tiny (Backfire) wins over Big, which wins over normal. */
export function targetScale(b: Blob): number {
  if (hasEffect(b, 'backfire')) return B.TINY_SCALE;
  return b.bigT > 0 ? B.BIG_SCALE : 1;
}

/** One step of the size spring + Big timer. Mass and radius follow the animated scale. */
function updateSize(w: World, b: Blob, dt: number) {
  if (b.bigT > 0) {
    b.bigT -= dt;
    if (b.bigT <= 0) endBig(w, b);
  }
  b.bigHitCd = Math.max(0, b.bigHitCd - dt);
  const target = targetScale(b);
  b.scaleV += (B.SIZE_SPRING_K * (target - b.scale) - B.SIZE_SPRING_DAMP * b.scaleV) * dt;
  b.scale += b.scaleV * dt;
  b.scale = Math.max(0.35, Math.min(2.2, b.scale));
  b.radius = B.blobRadius(b.scale);
  b.mass = B.massForScale(b.scale);
}

// ------------------------------------------------------- movement modifiers

interface Mods {
  accel: number;
  speed: number;
  friction: number;
}

/** Everything that changes how a blob accelerates, tops out and slides. */
function blobMods(w: World, b: Blob): Mods {
  let accel = 1;
  let speed = 1;
  let friction = 1;
  if (b.iced) {
    accel *= B.ICE_CONTROL_MULT;
    friction = Math.min(friction, B.ICE_FRICTION_MULT);
  }
  if (hasEffect(b, 'freeze')) friction = Math.max(friction, B.FREEZE_FRICTION_MULT);
  if (hasEffect(b, 'butter')) friction = Math.min(friction, B.BUTTER_FRICTION_MULT);
  if (hasEffect(b, 'slide')) {
    friction = Math.min(friction, B.SLIDE_FRICTION_MULT);
    accel *= B.SLIDE_CONTROL_MULT;
  }
  if (hasEffect(b, 'backfire')) {
    accel *= B.BACKFIRE_ACCEL_MULT;
    speed *= B.BACKFIRE_SPEED_MULT;
  }
  if (inStink(w, b)) {
    accel *= B.STINK_SLOW;
    speed *= B.STINK_SLOW;
  }
  return { accel, speed, friction };
}

/** Apply "laggy legs" (delay) and "reversed controls" (invert) to a raw input. */
function effectiveInput(w: World, b: Blob, raw: SimInput): SimInput {
  if (hasEffect(b, 'freeze')) return NO_INPUT; // frozen: can't move, steer or dash
  let inp = raw;
  if (hasEffect(b, 'lag')) {
    // Seed with the current input so a held button doesn't suddenly release.
    if (b.lagQ.length === 0) b.lagQ.push({ t: w.t - B.LAG_DELAY - 1e-3, x: raw.x, y: raw.y, b: raw.b });
    b.lagQ.push({ t: w.t, x: raw.x, y: raw.y, b: raw.b });
    const cutoff = w.t - B.LAG_DELAY;
    let idx = -1;
    for (let i = 0; i < b.lagQ.length; i++) {
      if (b.lagQ[i].t <= cutoff) idx = i;
      else break;
    }
    if (idx > 0) b.lagQ.splice(0, idx);
    inp = idx >= 0 ? b.lagQ[0] : NO_INPUT;
  } else if (b.lagQ.length) b.lagQ.length = 0;
  if (hasEffect(b, 'reverse')) inp = { x: -inp.x, y: -inp.y, b: inp.b };
  return inp;
}

/** Movement and dash for one blob from its input. */
function applyInput(w: World, b: Blob, input: SimInput, dt: number, mods: Mods) {
  const m = b.mass;
  let ix = input.x;
  let iy = input.y;
  let mag = Math.hypot(ix, iy);
  if (mag > 1) {
    ix /= mag;
    iy /= mag;
    mag = 1;
  }
  if (mag < 0.08) mag = 0;

  // ---- charge-dash
  if (input.b && !b.charging && b.dashCd <= 0) {
    b.charging = true;
    b.charge = 0;
    w.events.push({ type: 'chargeStart', id: b.id });
  }
  if (b.charging) {
    b.charge = Math.min(1, b.charge + dt / B.CHARGE_TIME);
    if (!input.b) {
      // release!
      let dx = b.fx;
      let dy = b.fy;
      if (mag > 0.2) {
        dx = ix / mag;
        dy = iy / mag;
      }
      const speed = (B.DASH_SPEED_MIN + (B.DASH_SPEED_MAX - B.DASH_SPEED_MIN) * b.charge) / Math.pow(m, B.DASH_MASS_EXP);
      b.vx += dx * speed;
      b.vy += dy * speed;
      b.fx = dx;
      b.fy = dy;
      b.dashT = B.DASH_DURATION;
      b.dashCd = B.DASH_COOLDOWN;
      // stretch along the dash
      b.sqAngle = Math.atan2(dy, dx);
      b.sqV += 4 + 6 * b.charge;
      w.events.push({ type: 'dash', id: b.id, x: b.x, y: b.y, charge: b.charge, dx, dy });
      b.charging = false;
      b.charge = 0;
    }
  }

  // ---- stick movement
  if (mag > 0) {
    const dirX = ix / mag;
    const dirY = iy / mag;
    const maxS = (B.MAX_SPEED / Math.pow(m, B.SPEED_MASS_EXP)) * mag * mods.speed;
    const acc = (B.ACCEL / Math.pow(m, B.ACCEL_MASS_EXP)) * (b.charging ? B.CHARGE_MOVE_MULT : 1) * mods.accel;
    const along = b.vx * dirX + b.vy * dirY;
    if (along < maxS) {
      const add = Math.min(acc * mag * dt, maxS - along);
      b.vx += dirX * add;
      b.vy += dirY * add;
    }
    // Facing turns smoothly toward the stick.
    const k = Math.min(1, dt * 14);
    b.fx += (dirX - b.fx) * k;
    b.fy += (dirY - b.fy) * k;
    const fl = Math.hypot(b.fx, b.fy) || 1;
    b.fx /= fl;
    b.fy /= fl;
  }
}

/** Advance the world by one fixed step. `inputs` is keyed by blob id. */
export function stepWorld(w: World, inputs: Map<string, SimInput>, dt: number = B.SIM_DT) {
  w.t += dt;
  w.shrinkT += dt * w.shrinkMult;
  w.arenaR = B.arenaRadiusAt(w.plan, w.shrinkT);
  const baseFriction = B.FRICTION;
  applyGravity(w, dt);

  for (const b of w.blobs) {
    if (b.status === 'out') continue;
    let friction = 1;
    if (b.status === 'alive') {
      updateSize(w, b, dt);
      updateBlobEffects(w, b, dt);
      b.iced = onIce(w, b);
      const mods = blobMods(w, b);
      friction = mods.friction;
      applyInput(w, b, effectiveInput(w, b, inputs.get(b.id) ?? NO_INPUT), dt, mods);
    } else b.iced = false;
    b.dashCd = Math.max(0, b.dashCd - dt);
    b.dashT = Math.max(0, b.dashT - dt);
    b.padCd = Math.max(0, b.padCd - dt);
    const f = Math.exp(-baseFriction * friction * dt);
    b.vx *= f;
    b.vy *= f;
    b.x += b.vx * dt;
    b.y += b.vy * dt;
  }

  // ---- blob vs blob
  resolveCollisions(w, w.blobs.filter((b) => b.status === 'alive'));
  updateDecoys(w, dt);
  updatePickups(w, dt);
  updateProps(w, dt);
  updateHazards(w, dt);
  updateGhosts(w, inputs, dt);

  // ---- edge: center off the platform → fall
  for (const b of w.blobs) {
    if (b.status === 'alive' && Math.hypot(b.x, b.y) > w.arenaR) {
      b.status = 'falling';
      b.fallT = 0;
      clearStatus(b);
      const by = b.lastHitBy && w.t - b.lastHitAt < 3 ? b.lastHitBy : null;
      w.events.push({ type: 'fall', id: b.id, x: b.x, y: b.y, by });
    } else if (b.status === 'falling') {
      b.fallT += dt;
      if (b.fallT > 1.0) setOut(w, b, 'fell');
    }
  }

  // ---- presentation springs
  for (const b of [...w.blobs, ...w.decoys]) {
    if (b.status === 'out') continue;
    // squash spring: stiff, lightly damped → jelly jiggle
    const k = 260;
    const damp = 9;
    b.sqV += (-k * b.sq - damp * b.sqV) * dt;
    b.sq += b.sqV * dt;
    b.sq = Math.max(-0.45, Math.min(0.6, b.sq));
    b.hitT = Math.max(0, b.hitT - dt * 1.4);
    b.wobble += (1 - b.wobble) * Math.min(1, dt * 2);
    const sp = Math.hypot(b.vx, b.vy);
    const tx = sp > 20 ? b.vx / 300 : b.fx * 0.35;
    const ty = sp > 20 ? b.vy / 300 : b.fy * 0.35;
    const lk = Math.min(1, dt * 7);
    b.lookX += (tx - b.lookX) * lk;
    b.lookY += (ty - b.lookY) * lk;
  }
}

/** Collide every alive pair (in place), emit bump events and hit reactions. */
function resolveCollisions(w: World, alive: Blob[]) {
  for (let i = 0; i < alive.length; i++) {
    for (let j = i + 1; j < alive.length; j++) {
      const a = alive[i];
      const c = alive[j];
      const ad = a.dashT > 0;
      const cd = c.dashT > 0;
      const body = (b: Blob, dashing: boolean) => ({
        x: b.x, y: b.y, vx: b.vx, vy: b.vy, mass: b.mass, radius: b.radius, dashing,
        dashPower: b.bigT > 0 ? B.BIG_DASH_POWER : 1,
      });
      const ba = body(a, ad);
      const bc = body(c, cd);
      const r = collide(ba, bc, COLLISION);
      if (!r.touching) continue;
      a.x = ba.x; a.y = ba.y; a.vx = ba.vx; a.vy = ba.vy;
      c.x = bc.x; c.y = bc.y; c.vx = bc.vx; c.vy = bc.vy;
      if (!r.bumped) continue;
      const strength = Math.max(r.dvA, r.dvB);
      const hard = strength > B.HIT_SPEED_THRESHOLD;
      const ang = Math.atan2(r.ny, r.nx);
      for (const [b, dv, other] of [[a, r.dvA, c], [c, r.dvB, a]] as const) {
        b.sqAngle = ang;
        b.sqV -= Math.min(10, dv / 45);
        b.wobble = Math.min(3, b.wobble + dv / 300);
        if (dv > B.HIT_SPEED_THRESHOLD) {
          b.hitT = Math.min(1, 0.5 + dv / 1500);
          b.lastHitBy = other.id;
          b.lastHitAt = w.t;
          bigHit(w, b, r.cx, r.cy);
        }
      }
      // A dash spends itself on the first hit.
      if (ad) a.dashT = Math.min(a.dashT, 0.05);
      if (cd) c.dashT = Math.min(c.dashT, 0.05);
      w.events.push({ type: 'bump', x: r.cx, y: r.cy, strength, a: a.id, b: c.id, hard, by: r.dvA < r.dvB ? a.id : c.id });
    }
  }
}

/** A hard hit on a Big blob takes time off its bar; at zero it goes back to normal. */
function bigHit(w: World, b: Blob, x: number, y: number) {
  if (b.bigT <= 0 || b.bigHitCd > 0) return;
  b.bigT -= B.BIG_HIT_PENALTY;
  b.bigHitCd = B.BIG_HIT_COOLDOWN;
  w.events.push({ type: 'bigHit', id: b.id, x, y, left: Math.max(0, b.bigT) });
  if (b.bigT <= 0) endBig(w, b);
}

// ---------------------------------------------------------------- pickups

const cap = (w: World, kind: PickupKind) => (kind === 'goo' ? B.gooMaxOnArena(w.n) : B.giftMaxOnArena(w.n));
const countOf = (w: World, kind: PickupKind) => w.pickups.filter((p) => p.kind === kind).length;

/** Put a pickup on the platform. Pass x/y to place it exactly (debug); otherwise a random free spot is used. */
export function spawnPickup(w: World, kind: PickupKind, x?: number, y?: number): Pickup | null {
  if (x === undefined || y === undefined) {
    // Only where the platform will still be for a while.
    const safeR = B.arenaRadiusAt(w.plan, w.shrinkT + 6 * w.shrinkMult) - B.PICKUP_SPAWN_MARGIN;
    if (safeR < 30) return null;
    let found = false;
    for (let attempt = 0; attempt < 10 && !found; attempt++) {
      const r = Math.sqrt(w.rand()) * safeR;
      const a = w.rand() * Math.PI * 2;
      x = Math.cos(a) * r;
      y = Math.sin(a) * r;
      const px = x;
      const py = y;
      found =
        !w.blobs.some((b) => b.status === 'alive' && Math.hypot(b.x - px, b.y - py) < b.radius + B.PICKUP_RADIUS + 20) &&
        !w.pickups.some((p) => Math.hypot(p.x - px, p.y - py) < B.PICKUP_RADIUS * 3);
    }
    if (!found) return null;
  }
  const p: Pickup = { id: w.nextPickupId++, kind, x: x!, y: y!, age: 0 };
  w.pickups.push(p);
  w.events.push({ type: 'spawn', kind, x: p.x, y: p.y });
  return p;
}

function updatePickups(w: World, dt: number) {
  // No new pickups during the showdown (toggle in balance.ts).
  const spawning = !(w.showdown && B.SHOWDOWN_NO_PICKUPS);
  // Rare spawns: the timer only runs while below the cap.
  if (spawning && w.t > B.GOO_SPAWN_DELAY && countOf(w, 'goo') < cap(w, 'goo')) {
    w.gooAcc += B.gooSpawnRate(w.n) * dt;
    if (w.gooAcc >= 1) {
      w.gooAcc -= 1;
      spawnPickup(w, 'goo');
    }
  }
  if (spawning && w.t > B.GIFT_SPAWN_DELAY && countOf(w, 'gift') < cap(w, 'gift')) {
    w.giftAcc += B.giftSpawnRate(w.n) * dt;
    if (w.giftAcc >= 1) {
      w.giftAcc -= 1;
      spawnPickup(w, 'gift');
    }
  }
  for (const p of w.pickups) p.age += dt;

  // Only alive blobs can grab pickups (ghosts have no blob).
  const taken = new Set<number>();
  for (const b of w.blobs) {
    if (b.status !== 'alive') continue;
    for (const p of w.pickups) {
      if (taken.has(p.id)) continue;
      if (Math.hypot(b.x - p.x, b.y - p.y) > b.radius + B.PICKUP_RADIUS * 0.5) continue;
      taken.add(p.id);
      if (p.kind === 'goo') giveBig(w, b, p.x, p.y);
      else applyRandomPrank(w, b);
    }
  }
  // Grabbed pickups vanish; so do ones the crumbling edge swallowed.
  w.pickups = w.pickups.filter((p) => !taken.has(p.id) && Math.hypot(p.x, p.y) < w.arenaR);
}

/**
 * Begin the showdown (idempotent): faster shrink, no new pickups, and an event for the banner/camera/music.
 * `ids` defaults to the blobs alive right now (the final two).
 */
export function startShowdown(w: World, ids: string[] = aliveBlobs(w).map((b) => b.id)) {
  if (w.showdown) return;
  w.showdown = true;
  w.shrinkMult = B.SHOWDOWN_SHRINK_MULT;
  w.showdownIds = ids;
  w.events.push({ type: 'showdown', ids });
}

/** Check the showdown rule against this world and start it if it applies. Returns true if it just started. */
export function checkShowdown(w: World): boolean {
  const ok = B.shouldStartShowdown({
    started: w.showdown,
    alive: aliveBlobs(w).length,
    n: w.n,
    t: w.t,
    arenaFrac: w.arenaR / w.plan.startRadius,
  });
  if (ok) startShowdown(w);
  return ok;
}
