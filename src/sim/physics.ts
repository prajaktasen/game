/** Minimal circle physics for blobs. Pure functions, unit tested. */

export interface Body {
  x: number;
  y: number;
  vx: number;
  vy: number;
  mass: number;
  radius: number;
  /** In the post-dash window: hits harder. */
  dashing?: boolean;
  /** Scales the extra dash knockback of this body (default 1). Big blobs use > 1. */
  dashPower?: number;
}

export interface CollisionParams {
  /** 1 = perfectly elastic. */
  restitution: number;
  /** Victim of a dashing blob receives this multiple of the normal impulse. */
  dashKnockback: number;
  /** Minimum separating relative speed after a bump. */
  minBumpSpeed: number;
}

export interface CollisionResult {
  /** Overlapping (positions were corrected). */
  touching: boolean;
  /** Approaching each other: velocities were changed. */
  bumped: boolean;
  /** Unit normal from a to b. */
  nx: number;
  ny: number;
  /** Contact point. */
  cx: number;
  cy: number;
  /** Speed change (|Δv|) given to a and to b, including dash bonus. */
  dvA: number;
  dvB: number;
}

const NO_HIT: CollisionResult = { touching: false, bumped: false, nx: 0, ny: 0, cx: 0, cy: 0, dvA: 0, dvB: 0 };

/**
 * Resolve a collision between two circles in place.
 *
 * - Overlap is removed by pushing both apart, weighted by inverse mass
 *   (the heavier blob moves less).
 * - If they approach, a mass-weighted impulse along the contact normal is
 *   applied: j = -(1+e)·vRel / (1/ma + 1/mb), at least enough to give
 *   `minBumpSpeed` of separation. Momentum is conserved for normal bumps.
 * - A dashing blob gives its victim (dashKnockback - 1)·j extra impulse,
 *   without recoiling more itself (that's the point of dashing).
 */
export function collide(a: Body, b: Body, p: CollisionParams): CollisionResult {
  let dx = b.x - a.x;
  let dy = b.y - a.y;
  const rSum = a.radius + b.radius;
  const d2 = dx * dx + dy * dy;
  if (d2 >= rSum * rSum) return NO_HIT;
  let dist = Math.sqrt(d2);
  if (dist < 1e-6) {
    // Perfectly stacked: pick an arbitrary normal.
    dx = 1;
    dy = 0;
    dist = 1;
  }
  const nx = dx / dist;
  const ny = dy / dist;
  const ima = 1 / a.mass;
  const imb = 1 / b.mass;
  const imSum = ima + imb;

  // positional correction
  const overlap = rSum - (d2 < 1e-12 ? 0 : dist);
  const ca = (overlap * ima) / imSum;
  const cb = (overlap * imb) / imSum;
  a.x -= nx * ca;
  a.y -= ny * ca;
  b.x += nx * cb;
  b.y += ny * cb;

  const cx = a.x + nx * a.radius;
  const cy = a.y + ny * a.radius;

  // relative velocity along the normal (negative = approaching)
  const vRel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
  if (vRel >= 0) return { touching: true, bumped: false, nx, ny, cx, cy, dvA: 0, dvB: 0 };

  // Elastic impulse, or (if larger) the impulse that leaves them separating
  // at exactly minBumpSpeed: slow nudges still go "boing".
  const jElastic = (-(1 + p.restitution) * vRel) / imSum;
  const jMin = (-vRel + p.minBumpSpeed) / imSum;
  const j = Math.max(jElastic, jMin);

  let jA = j; // impulse magnitude applied to a (pushes along -n)
  let jB = j; // applied to b (along +n)
  if (a.dashing) jB += j * (p.dashKnockback - 1) * (a.dashPower ?? 1);
  if (b.dashing) jA += j * (p.dashKnockback - 1) * (b.dashPower ?? 1);

  a.vx -= nx * jA * ima;
  a.vy -= ny * jA * ima;
  b.vx += nx * jB * imb;
  b.vy += ny * jB * imb;

  return { touching: true, bumped: true, nx, ny, cx, cy, dvA: jA * ima, dvB: jB * imb };
}
