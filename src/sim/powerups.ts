/**
 * Secret one-use power-ups. Each alive player is dealt one at the start of a round; only
 * their phone knows which. Using it is a single tap. Like pranks, these are DATA plus a small
 * `apply` function: to add one, add its id, numbers in balance.ts and an entry in POWERS.
 *
 *  - freeze:  every opponent is frozen for a moment (can't move or dash, but can still be shoved)
 *  - gravity: opponents near you are pulled toward you for a few seconds
 *  - decoy:   a fake copy of you (same color and name) wanders off; it pops if hit hard
 */
import * as B from './balance';
import { addEffect } from './pranks';
import { collide } from './physics';
import type { Blob, World } from './world';
import { aliveBlobs, getBlob, makeBlob } from './world';

export type PowerId = 'decoy' | 'freeze' | 'gravity';

export interface PowerDef {
  id: PowerId;
  name: string;
  icon: string;
  /** One-line hint for the owner's phone. */
  tip: string;
  apply(w: World, user: Blob): void;
}

/** A fake blob: same id as its owner (so it is drawn with the owner's color and name). Not part of w.blobs. */
export type Decoy = Blob & { life: number; heading: number };

export const POWERS: PowerDef[] = [
  {
    id: 'freeze',
    name: 'FREEZE',
    icon: '❄️',
    tip: 'freezes everyone else',
    apply(w, user) {
      for (const o of aliveBlobs(w)) {
        if (o === user) continue;
        addEffect(o, 'freeze', B.FREEZE_TIME);
        // a frozen blob can't release a dash it was charging
        o.charging = false;
        o.charge = 0;
        o.sqV -= 3;
      }
    },
  },
  {
    id: 'gravity',
    name: 'GRAVITY PULL',
    icon: '🌀',
    tip: 'pulls everyone toward you',
    apply(_w, user) {
      addEffect(user, 'gravity', B.GRAVITY_TIME);
    },
  },
  {
    id: 'decoy',
    name: 'DECOY',
    icon: '🎭',
    tip: 'drops a fake you',
    apply(w, user) {
      const d = makeBlob(user.id, user.x, user.y, user.fx, user.fy) as Decoy;
      d.scale = user.scale;
      d.radius = user.radius;
      d.mass = user.mass;
      d.life = B.DECOY_TIME;
      d.heading = Math.atan2(user.fy, user.fx);
      d.lookX = user.lookX;
      d.lookY = user.lookY;
      // appear on the owner's blob, but nudged off it so they don't start overlapping
      d.x = user.x - user.fx * user.radius * 0.4;
      d.y = user.y - user.fy * user.radius * 0.4;
      w.decoys.push(d);
    },
  },
];

export const getPower = (id: PowerId) => POWERS.find((p) => p.id === id)!;

/** Deal one random power-up to every alive blob (call once at round start). */
export function grantPowers(w: World) {
  if (!B.POWERUP_ENABLED) return;
  for (const b of w.blobs) {
    if (b.status === 'alive') b.power = POWERS[Math.floor(w.rand() * POWERS.length)].id;
  }
}

/** Use the blob's power-up. Only alive blobs that hold one can. Returns true if it fired. */
export function usePower(w: World, id: string): boolean {
  const b = getBlob(w, id);
  if (!b || b.status !== 'alive' || !b.power) return false;
  const def = getPower(b.power);
  b.power = null;
  def.apply(w, b);
  w.events.push({ type: 'power', id, power: def.id, x: b.x, y: b.y });
  return true;
}

/** Gravity pull: called every step. Pulls opponents toward every blob that has the gravity effect. */
export function applyGravity(w: World, dt: number) {
  for (const src of w.blobs) {
    if (src.status !== 'alive' || !src.effects.some((e) => e.id === 'gravity')) continue;
    for (const o of w.blobs) {
      if (o === src || o.status !== 'alive') continue;
      const dx = src.x - o.x;
      const dy = src.y - o.y;
      const d = Math.hypot(dx, dy);
      const stop = src.radius + o.radius + B.GRAVITY_STOP_GAP;
      if (d > B.GRAVITY_RANGE || d <= stop) continue;
      const k = 1 - d / B.GRAVITY_RANGE;
      const a = B.GRAVITY_ACCEL * Math.sqrt(k) * dt;
      o.vx += (dx / d) * a;
      o.vy += (dy / d) * a;
    }
  }
}

const COLLISION = {
  restitution: B.RESTITUTION,
  dashKnockback: B.DASH_KNOCKBACK,
  minBumpSpeed: B.MIN_BUMP_SPEED,
};

/** Move decoys, bump them against blobs, and pop them on a hard hit, timeout or a fall. */
export function updateDecoys(w: World, dt: number) {
  for (const d of w.decoys) {
    d.life -= dt;
    // wander, and steer back inward near the edge
    d.heading += (w.rand() - 0.5) * B.DECOY_WANDER * Math.sqrt(dt) * 4;
    const dist = Math.hypot(d.x, d.y);
    if (dist > w.arenaR - B.DECOY_EDGE_MARGIN) {
      const inward = Math.atan2(-d.y, -d.x);
      let diff = inward - d.heading;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      d.heading += diff * Math.min(1, dt * 6);
    }
    d.fx = Math.cos(d.heading);
    d.fy = Math.sin(d.heading);
    const sp = Math.hypot(d.vx, d.vy);
    if (sp < B.DECOY_SPEED) {
      d.vx += d.fx * B.ACCEL * B.DECOY_THRUST * dt;
      d.vy += d.fy * B.ACCEL * B.DECOY_THRUST * dt;
    }
    const f = Math.exp(-B.FRICTION * dt);
    d.vx *= f;
    d.vy *= f;
    d.x += d.vx * dt;
    d.y += d.vy * dt;
  }

  // decoy vs real blobs, and decoy vs decoy
  const bodies: Blob[] = [...aliveBlobs(w), ...w.decoys];
  const pop = new Set<Decoy>();
  for (const d of w.decoys) {
    for (const o of bodies) {
      if (o === d) continue;
      const isDecoy = (w.decoys as Blob[]).includes(o);
      if (isDecoy && w.decoys.indexOf(d) > w.decoys.indexOf(o as Decoy)) continue; // once per pair
      const bd = { x: d.x, y: d.y, vx: d.vx, vy: d.vy, mass: d.mass, radius: d.radius, dashing: false };
      const bo = { x: o.x, y: o.y, vx: o.vx, vy: o.vy, mass: o.mass, radius: o.radius, dashing: o.dashT > 0, dashPower: o.bigT > 0 ? B.BIG_DASH_POWER : 1 };
      const r = collide(bd, bo, COLLISION);
      if (!r.touching) continue;
      d.x = bd.x; d.y = bd.y; d.vx = bd.vx; d.vy = bd.vy;
      o.x = bo.x; o.y = bo.y; o.vx = bo.vx; o.vy = bo.vy;
      if (!r.bumped) continue;
      const strength = Math.max(r.dvA, r.dvB);
      const hard = strength > B.HIT_SPEED_THRESHOLD;
      d.sqAngle = Math.atan2(r.ny, r.nx);
      d.sqV -= Math.min(10, r.dvA / 45);
      o.sqAngle = d.sqAngle + Math.PI;
      o.sqV -= Math.min(10, r.dvB / 45);
      if (!isDecoy && r.dvB > B.HIT_SPEED_THRESHOLD) {
        o.hitT = Math.min(1, 0.5 + r.dvB / 1500);
        // A decoy that shoves someone off still counts as its owner's knockout.
        o.lastHitBy = d.id;
        o.lastHitAt = w.t;
      }
      if (o.dashT > 0) o.dashT = Math.min(o.dashT, 0.05);
      w.events.push({ type: 'bump', x: r.cx, y: r.cy, strength, a: d.id, b: o.id, hard, by: d.id });
      if (r.dvA > B.DECOY_POP_HIT) pop.add(d);
    }
  }

  const keep: Decoy[] = [];
  for (const d of w.decoys) {
    const gone = d.life <= 0 || Math.hypot(d.x, d.y) > w.arenaR || pop.has(d);
    if (gone) w.events.push({ type: 'decoyPop', id: d.id, x: d.x, y: d.y });
    else keep.push(d);
  }
  w.decoys = keep;
}

