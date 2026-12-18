import { BOT_ENGAGE_RANGE, BOT_POWER_DELAY_MAX, BOT_POWER_DELAY_MIN, BOT_POWER_RANGE, FRICTION } from './balance';
import { HAZARD_KINDS, type HazardKind } from '../shared/protocol';
import type { Ghost } from './ghosts';
import type { Blob, SimInput, World } from './world';

/** Per-bot memory between ticks. */
export interface BotBrain {
  /** Charge level at which to release the current dash. */
  releaseAt: number;
  /** Personal quirks so bots don't move in lockstep. */
  aggression: number;
  jitter: number;
  wanderA: number;
  /** Ghost mode: who we're haunting and what we'll drop. */
  victim: string | null;
  nextHazard: HazardKind;
  /** Round time (s) after which this bot may use its secret power-up. */
  powerAt: number;
}

export function newBrain(rand: () => number = Math.random): BotBrain {
  return { releaseAt: 0.5, aggression: 0.6 + rand() * 0.8, jitter: rand() * Math.PI * 2, wanderA: rand() * Math.PI * 2, victim: null, nextHazard: 'bomb', powerAt: BOT_POWER_DELAY_MIN + rand() * (BOT_POWER_DELAY_MAX - BOT_POWER_DELAY_MIN) };
}

/**
 * Simple AI: chase the nearest blob, charge when close, release aimed at it.
 * Stays away from the edge with a margin that grows as the arena shrinks.
 */
export function botInput(w: World, me: Blob, brain: BotBrain, rand: () => number = Math.random): SimInput {
  if (me.status !== 'alive') return { x: 0, y: 0, b: false };
  const R = w.arenaR;
  const d = Math.hypot(me.x, me.y);
  const margin = Math.max(55, R * 0.22);

  let target: Blob | null = null;
  let best = Infinity;
  // Decoys fool bots too: they chase them like any other blob.
  for (const o of [...w.blobs, ...w.decoys]) {
    if (o === me || o.status === 'out' || o.status === 'falling' || o.id === me.id) continue;
    const dd = Math.hypot(o.x - me.x, o.y - me.y);
    if (dd < best) {
      best = dd;
      target = o;
    }
  }

  // Wander a bit.
  brain.wanderA += (rand() - 0.5) * 0.3;
  let ix = Math.cos(brain.wanderA) * 0.3;
  let iy = Math.sin(brain.wanderA) * 0.3;

  if (target) {
    // Lead the target a little.
    const lead = 0.25;
    const tx = target.x + target.vx * lead - me.x;
    const ty = target.y + target.vy * lead - me.y;
    const tl = Math.hypot(tx, ty) || 1;
    ix = (tx / tl) * brain.aggression + Math.cos(w.t * 1.3 + brain.jitter) * 0.25;
    iy = (ty / tl) * brain.aggression + Math.sin(w.t * 1.1 + brain.jitter) * 0.25;
  }

  // Treat time: go for a nearby pickup if it's much closer than the nearest enemy.
  // Goo is pointless while already Big (it only refills), so bots ignore it then.
  {
    let treat: { x: number; y: number } | null = null;
    let sd = Infinity;
    for (const p of w.pickups) {
      if (p.kind === 'goo' && me.bigT > 2) continue;
      const dd = Math.hypot(p.x - me.x, p.y - me.y);
      if (dd < sd) {
        sd = dd;
        treat = p;
      }
    }
    if (treat && sd < 300 && sd < best * 0.7) {
      ix = (treat.x - me.x) / sd;
      iy = (treat.y - me.y) / sd;
    }
  }

  // Edge avoidance: steer back toward the center, harder the closer we are.
  const danger = (d - (R - margin)) / margin; // <0 safe, 0..1 in margin, >1 past edge
  if (danger > 0) {
    const k = Math.min(2.5, danger * 2.5);
    ix -= (me.x / (d || 1)) * k;
    iy -= (me.y / (d || 1)) * k;
  }
  // Predictive braking: where would friction alone stop us? If that's off the
  // edge, push against our own velocity (what a human does after a big hit).
  const sp = Math.hypot(me.vx, me.vy);
  if (sp > 60) {
    const stopX = me.x + me.vx / FRICTION;
    const stopY = me.y + me.vy / FRICTION;
    if (Math.hypot(stopX, stopY) > R - margin * 0.5) {
      ix = -me.vx / sp * 2 - me.x / (d || 1);
      iy = -me.vy / sp * 2 - me.y / (d || 1);
    }
  }

  // Dash logic.
  let button = false;
  if (me.charging) {
    button = me.charge < brain.releaseAt;
    // Don't dash straight off the edge.
    if (danger > 0.3) button = false;
  } else if (target && me.dashCd <= 0 && danger < 0.2 && best < BOT_ENGAGE_RANGE * (0.8 + brain.aggression * 0.3)) {
    if (rand() < 0.04 * brain.aggression) {
      button = true;
      brain.releaseAt = 0.25 + rand() * 0.7;
    }
  }

  return { x: ix, y: iy, b: button };
}

/** Ghost bot: drift over a victim and drop a random hazard on (or in front of) it. */
export function botGhostInput(w: World, g: Ghost, brain: BotBrain, rand: () => number = Math.random): SimInput {
  const alive = w.blobs.filter((b) => b.status === 'alive');
  if (!alive.length) return { x: 0, y: 0, b: false };
  if (!brain.victim || !alive.some((b) => b.id === brain.victim) || rand() < 0.003) {
    brain.victim = alive[Math.floor(rand() * alive.length)].id;
    brain.nextHazard = HAZARD_KINDS[Math.floor(rand() * HAZARD_KINDS.length)];
  }
  const v = alive.find((b) => b.id === brain.victim)!;
  // Aim a little ahead of the victim (pads/ice work best in its path).
  const lead = brain.nextHazard === 'bomb' ? 0.4 : 0.6;
  const tx = v.x + v.vx * lead - g.x;
  const ty = v.y + v.vy * lead - g.y;
  const d = Math.hypot(tx, ty);
  const k = Math.min(1, d / 80);
  const press = d < 45 && g.cd <= 0 && !g.prevB;
  if (press) brain.victim = null;
  return { x: (tx / (d || 1)) * k, y: (ty / (d || 1)) * k, b: press, h: brain.nextHazard };
}

/** Should this bot use its secret power-up now? Waits a random while, then fires when a rival is close. */
export function botWantsPower(w: World, me: Blob, brain: BotBrain): boolean {
  if (!me.power || me.status !== 'alive' || w.t < brain.powerAt) return false;
  if (me.power === 'decoy') return true;
  return w.blobs.some((o) => o !== me && o.status === 'alive' && Math.hypot(o.x - me.x, o.y - me.y) < BOT_POWER_RANGE);
}
