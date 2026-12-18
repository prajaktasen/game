/**
 * Prank gifts. Each prank is DATA (name, icon, duration, who it hits) plus a
 * small `effect` function that applies it. To add a prank: add its id to
 * `PrankId`, its numbers to balance.ts, and one entry to `PRANKS` below.
 *
 * Rules: pranks only change movement or position, never eliminate directly,
 * and only ever touch blobs that are alive (ghosts are immune).
 */
import * as B from './balance';
import type { Blob, World } from './world';

export type EffectId = 'reverse' | 'butter' | 'hiccup' | 'lag' | 'backfire' | 'stink' | 'slide' | 'freeze' | 'gravity';

/** A timed status on a blob. Re-applying the same effect refreshes it (no stacking). */
export interface ActiveEffect {
  id: EffectId;
  /** Seconds left. */
  t: number;
  max: number;
}

/** Icon + name shown above affected blobs and on their phones. */
export const EFFECT_INFO: Record<EffectId, { icon: string; name: string }> = {
  reverse: { icon: '🙃', name: 'Reversed' },
  butter: { icon: '🧈', name: 'Butter paws' },
  hiccup: { icon: '😳', name: 'Hiccups' },
  lag: { icon: '🐌', name: 'Laggy legs' },
  backfire: { icon: '🐭', name: 'Tiny & zippy' },
  stink: { icon: '💨', name: 'Stinky' },
  slide: { icon: '🍌', name: 'Slipping' },
  freeze: { icon: '❄️', name: 'Frozen' },
  gravity: { icon: '🌀', name: 'Gravity pull' },
};

export type PrankId = 'reverse' | 'butter' | 'hiccups' | 'lag' | 'banana' | 'stink' | 'swap' | 'backfire';

/** Who a prank hits. `nearestOpponent` exists for the banana peel. */
export type PrankTarget = 'collector' | 'randomOpponent' | 'allOpponents' | 'nearestOpponent';

export interface PrankCtx {
  w: World;
  collector: Blob;
  /** Already chosen according to `target`. */
  targets: Blob[];
}

export interface PrankDef {
  id: PrankId;
  /** Shown in the big popup, e.g. "REVERSED CONTROLS!". */
  name: string;
  /** Emoji for the popup. */
  icon: string;
  /** Seconds the effect lasts (0 = instant). Informational: the effect uses the same balance.ts number. */
  duration: number;
  target: PrankTarget;
  effect(ctx: PrankCtx): void;
}

/** Things pranks leave lying around the arena. */
export interface Prop {
  id: number;
  kind: 'banana' | 'stink';
  x: number;
  y: number;
  /** The collector: immune to its own props. */
  owner: string;
  age: number;
  /** Seconds until it disappears. */
  timer: number;
  radius: number;
}

// ------------------------------------------------------------------ helpers

export function addEffect(b: Blob, id: EffectId, duration: number) {
  const e = b.effects.find((x) => x.id === id);
  if (e) {
    e.t = duration;
    e.max = duration;
  } else b.effects.push({ id, t: duration, max: duration });
}

export const hasEffect = (b: Blob, id: EffectId) => b.effects.some((e) => e.id === id);

/**
 * How far a blob launched at `speed` travels while friction is `frictionMult`×
 * normal for `slideTime` seconds and normal afterwards (pure, for tests and aiming).
 */
export function slideReach(speed: number, frictionMult: number, slideTime: number): number {
  const c = B.FRICTION * frictionMult;
  const d1 = (speed * (1 - Math.exp(-c * slideTime))) / c;
  const v1 = speed * Math.exp(-c * slideTime);
  return d1 + v1 / B.FRICTION;
}

/**
 * Pick a launch direction as close as possible to (dx, dy) such that a blob at
 * (x, y) travelling `reach` units stays inside `limit` from the center. If no
 * direction works (tiny arena) it heads for the center. Keeps pranks from
 * eliminating anyone by themselves.
 */
export function safeDirection(x: number, y: number, dx: number, dy: number, reach: number, limit: number): { x: number; y: number } {
  const l = Math.hypot(dx, dy) || 1;
  dx /= l;
  dy /= l;
  const ok = (ux: number, uy: number) => Math.hypot(x + ux * reach, y + uy * reach) <= limit;
  if (ok(dx, dy)) return { x: dx, y: dy };
  const base = Math.atan2(dy, dx);
  for (let k = 1; k <= 12; k++) {
    for (const s of [1, -1]) {
      const a = base + (s * k * Math.PI) / 12;
      const ux = Math.cos(a);
      const uy = Math.sin(a);
      if (ok(ux, uy)) return { x: ux, y: uy };
    }
  }
  const d = Math.hypot(x, y) || 1;
  return { x: -x / d, y: -y / d };
}

const aliveOpponents = (w: World, c: Blob) => w.blobs.filter((b) => b.status === 'alive' && b !== c);

function addProp(w: World, kind: Prop['kind'], x: number, y: number, owner: string, timer: number, radius: number) {
  w.props.push({ id: w.nextPropId++, kind, x, y, owner, age: 0, timer, radius });
}

/** Is this blob inside a stink cloud that isn't its own? */
export function inStink(w: World, b: Blob): boolean {
  for (const p of w.props) {
    if (p.kind === 'stink' && p.owner !== b.id && Math.hypot(b.x - p.x, b.y - p.y) < p.radius + b.radius * 0.3) return true;
  }
  return false;
}

// ------------------------------------------------------------------- pranks

export const PRANKS: PrankDef[] = [
  {
    id: 'reverse',
    name: 'REVERSED CONTROLS!',
    icon: '🙃',
    duration: B.PRANK_REVERSE_TIME,
    target: 'randomOpponent',
    effect: ({ targets }) => targets.forEach((t) => addEffect(t, 'reverse', B.PRANK_REVERSE_TIME)),
  },
  {
    id: 'butter',
    name: 'BUTTER PAWS!',
    icon: '🧈',
    duration: B.PRANK_BUTTER_TIME,
    target: 'randomOpponent',
    effect: ({ targets }) => targets.forEach((t) => addEffect(t, 'butter', B.PRANK_BUTTER_TIME)),
  },
  {
    id: 'hiccups',
    name: 'HICCUPS!',
    icon: '😳',
    duration: B.PRANK_HICCUP_TIME,
    target: 'randomOpponent',
    effect: ({ w, targets }) =>
      targets.forEach((t) => {
        addEffect(t, 'hiccup', B.PRANK_HICCUP_TIME);
        t.hiccupT = 0.35 + w.rand() * 0.3;
      }),
  },
  {
    id: 'lag',
    name: 'LAGGY LEGS!',
    icon: '🐌',
    duration: B.PRANK_LAG_TIME,
    target: 'allOpponents',
    effect: ({ targets }) => targets.forEach((t) => addEffect(t, 'lag', B.PRANK_LAG_TIME)),
  },
  {
    id: 'banana',
    name: 'BANANA PEEL!',
    icon: '🍌',
    duration: 0,
    target: 'nearestOpponent',
    effect: ({ w, collector, targets }) =>
      targets.forEach((t) => addProp(w, 'banana', t.x, t.y, collector.id, B.BANANA_LIFETIME, B.BANANA_RADIUS)),
  },
  {
    id: 'stink',
    name: 'STINK CLOUD!',
    icon: '💨',
    duration: B.PRANK_STINK_TIME,
    target: 'collector',
    effect: ({ w, targets }) =>
      targets.forEach((t) => {
        addEffect(t, 'stink', B.PRANK_STINK_TIME);
        t.stinkT = 0;
        addProp(w, 'stink', t.x, t.y, t.id, B.STINK_CLOUD_LIFETIME, B.STINK_RADIUS);
      }),
  },
  {
    id: 'swap',
    name: 'SWAP PLACES!',
    icon: '🔀',
    duration: 0,
    target: 'randomOpponent',
    effect: ({ collector, targets }) =>
      targets.forEach((t) => {
        // Swap positions and momentum: nobody is ever moved off the platform.
        [collector.x, t.x] = [t.x, collector.x];
        [collector.y, t.y] = [t.y, collector.y];
        [collector.vx, t.vx] = [t.vx, collector.vx];
        [collector.vy, t.vy] = [t.vy, collector.vy];
        for (const b of [collector, t]) {
          b.wobble = Math.min(3, b.wobble + 2);
          b.sqV += 6;
        }
      }),
  },
  {
    id: 'backfire',
    name: 'BACKFIRE! TINY & ZIPPY!',
    icon: '🐭',
    duration: B.PRANK_BACKFIRE_TIME,
    target: 'collector',
    effect: ({ targets }) => targets.forEach((t) => addEffect(t, 'backfire', B.PRANK_BACKFIRE_TIME)),
  },
];

export const getPrank = (id: PrankId) => PRANKS.find((p) => p.id === id)!;

function chooseTargets(w: World, collector: Blob, def: PrankDef): Blob[] {
  const opps = aliveOpponents(w, collector);
  switch (def.target) {
    case 'collector':
      return [collector];
    case 'allOpponents':
      return opps;
    case 'randomOpponent':
      return opps.length ? [opps[Math.floor(w.rand() * opps.length)]] : [];
    case 'nearestOpponent': {
      let best: Blob | null = null;
      let bd = Infinity;
      for (const o of opps) {
        const d = Math.hypot(o.x - collector.x, o.y - collector.y);
        if (d < bd) {
          bd = d;
          best = o;
        }
      }
      return best ? [best] : [];
    }
  }
}

/**
 * The collector grabbed a gift: pick a random prank that has someone to hit
 * and apply it immediately. `only` forces a specific prank (debug / tests).
 */
export function applyRandomPrank(w: World, collector: Blob, only?: PrankId): PrankDef | null {
  const hasOpp = aliveOpponents(w, collector).length > 0;
  const usable = PRANKS.filter((p) => (only ? p.id === only : true) && (p.target === 'collector' || hasOpp));
  if (!usable.length) return null;
  const def = usable[Math.floor(w.rand() * usable.length)];
  const targets = chooseTargets(w, collector, def);
  def.effect({ w, collector, targets });
  w.events.push({ type: 'prank', prank: def.id, collector: collector.id, targets: targets.map((t) => t.id), x: collector.x, y: collector.y });
  return def;
}

// ------------------------------------------------------ per-step behaviour

/** Timers and over-time effects of one alive blob (hiccup kicks, stink trail). */
export function updateBlobEffects(w: World, b: Blob, dt: number) {
  for (const e of b.effects) e.t -= dt;
  b.effects = b.effects.filter((e) => e.t > 0);

  if (hasEffect(b, 'hiccup')) {
    b.hiccupT -= dt;
    if (b.hiccupT <= 0) {
      b.hiccupT = B.HICCUP_INTERVAL_MIN + w.rand() * (B.HICCUP_INTERVAL_MAX - B.HICCUP_INTERVAL_MIN);
      const a = w.rand() * Math.PI * 2;
      const speed = B.HICCUP_SPEED / Math.sqrt(b.mass);
      const reach = speed / B.FRICTION;
      const d = safeDirection(b.x, b.y, Math.cos(a), Math.sin(a), reach, w.arenaR - B.PRANK_SAFE_MARGIN - b.radius);
      b.vx += d.x * speed;
      b.vy += d.y * speed;
      b.sqAngle = Math.atan2(d.y, d.x);
      b.sqV += 5;
      b.wobble = Math.min(3, b.wobble + 1);
      w.events.push({ type: 'hiccup', id: b.id, x: b.x, y: b.y });
    }
  }

  if (hasEffect(b, 'stink')) {
    b.stinkT -= dt;
    if (b.stinkT <= 0) {
      b.stinkT = B.STINK_DROP_INTERVAL;
      const sp = Math.hypot(b.vx, b.vy);
      // Drop it behind the blob.
      const bx = sp > 20 ? -b.vx / sp : 0;
      const by = sp > 20 ? -b.vy / sp : 0;
      addProp(w, 'stink', b.x + bx * b.radius * 1.2, b.y + by * b.radius * 1.2, b.id, B.STINK_CLOUD_LIFETIME, B.STINK_RADIUS);
    }
  }
}

/** Banana peels and stink clouds: age them, trigger peels, drop the ones that expired or fell off. */
export function updateProps(w: World, dt: number) {
  for (const p of w.props) {
    p.age += dt;
    p.timer -= dt;
    if (p.kind !== 'banana' || p.age < B.BANANA_ARM_TIME) continue;
    for (const b of w.blobs) {
      if (b.status !== 'alive' || b.id === p.owner || hasEffect(b, 'slide')) continue;
      if (Math.hypot(b.x - p.x, b.y - p.y) > p.radius + b.radius * 0.5) continue;
      // Slip! Launch along the blob's travel direction (or away from the peel), kept on the platform.
      const sp = Math.hypot(b.vx, b.vy);
      let dx = sp > 30 ? b.vx / sp : b.x - p.x;
      let dy = sp > 30 ? b.vy / sp : b.y - p.y;
      if (Math.hypot(dx, dy) < 1e-3) {
        const a = w.rand() * Math.PI * 2;
        dx = Math.cos(a);
        dy = Math.sin(a);
      }
      const reach = slideReach(B.BANANA_SPEED, B.SLIDE_FRICTION_MULT, B.BANANA_SLIDE_TIME);
      const d = safeDirection(b.x, b.y, dx, dy, reach, w.arenaR - B.PRANK_SAFE_MARGIN - b.radius);
      b.vx = d.x * B.BANANA_SPEED;
      b.vy = d.y * B.BANANA_SPEED;
      b.fx = d.x;
      b.fy = d.y;
      b.charging = false;
      b.charge = 0;
      b.sqAngle = Math.atan2(d.y, d.x);
      b.sqV += 8;
      b.wobble = Math.min(3, b.wobble + 2);
      addEffect(b, 'slide', B.BANANA_SLIDE_TIME);
      w.events.push({ type: 'slip', id: b.id, x: p.x, y: p.y });
      p.timer = 0;
      break;
    }
  }
  w.props = w.props.filter((p) => p.timer > 0 && Math.hypot(p.x, p.y) < w.arenaR + p.radius * 0.5);
}
