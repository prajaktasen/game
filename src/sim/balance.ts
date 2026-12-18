/**
 * ALL gameplay tuning lives here. Units: world units (≈ pixels on a 1080p
 * screen when zoomed to fit), seconds, and "mass" where 1 = a fresh blob.
 *
 * `n` always means the number of players taking part in the round (2..12).
 */

// ------------------------------------------------------------------ timing
/** Fixed simulation step (60 Hz). */
export const SIM_DT = 1 / 60;
/** Countdown before each round starts (s). */
export const COUNTDOWN_TIME = 3;
/** How long the round keeps running after the winner is decided (victory lap, s). */
export const ROUND_END_DELAY = 1.5;
/** A disconnected phone's blob keeps existing this long before it is eliminated (s). */
export const DISCONNECT_GRACE = 5;

// -------------------------------------------------------------------- blob
/** Radius of a mass-1 blob. */
export const BLOB_BASE_RADIUS = 30;
/** Current radius for a size multiplier (1 = normal, BIG_SCALE = Big, TINY_SCALE = Backfire). */
export function blobRadius(scale: number): number {
  return BLOB_BASE_RADIUS * scale;
}

// ---------------------------------------------------------------- movement
/** Stick acceleration for a mass-1 blob (units/s²). */
export const ACCEL = 1500;
/** Top self-propelled speed for a mass-1 blob (units/s). Knockback can exceed it. */
export const MAX_SPEED = 270;
/** accel = ACCEL / mass^ACCEL_MASS_EXP: heavier blobs get going slower. */
export const ACCEL_MASS_EXP = 0.7;
/** maxSpeed = MAX_SPEED / mass^SPEED_MASS_EXP: heavier blobs are slower. */
export const SPEED_MASS_EXP = 0.45;
/**
 * Exponential velocity decay per second: v *= exp(-FRICTION * dt).
 * Low = slippery. 1.6 means a gliding blob loses half its speed in ~0.43 s.
 */
export const FRICTION = 2.2;
/** Movement acceleration multiplier while holding a charge. */
export const CHARGE_MOVE_MULT = 0.3;

// -------------------------------------------------------------------- dash
/** Seconds of holding to reach full charge. */
export const CHARGE_TIME = 1.0;
/** Dash speed added at zero / full charge for a mass-1 blob (units/s). */
export const DASH_SPEED_MIN = 420;
export const DASH_SPEED_MAX = 1050;
/** dashSpeed /= mass^DASH_MASS_EXP. Heavy blobs dash slower but hit with more mass. */
export const DASH_MASS_EXP = 0.5;
/** For this long after releasing, the blob is "dashing" and hits harder (s). */
export const DASH_DURATION = 0.4;
/** Cooldown after a dash before you can charge again (s). */
export const DASH_COOLDOWN = 0.75;
/** A dashing blob's hit gives the victim this multiple of the normal impulse. */
export const DASH_KNOCKBACK = 1.7;

// -------------------------------------------------------------- collisions
/** Bounciness of blob-blob bumps (1 = perfectly elastic). */
export const RESTITUTION = 0.75;
/** Every bump separates the blobs with at least this relative speed: blobs are boingy. */
export const MIN_BUMP_SPEED = 110;
/** Impulse (per unit mass) above which a bump counts as a "hit" (dizzy face, buzz). */
export const HIT_SPEED_THRESHOLD = 300;

// ------------------------------------------------------------------- arena
/** Arena radius per sqrt(player): radius = ARENA_RADIUS_PER_SQRT_N * sqrt(n). */
export const ARENA_RADIUS_PER_SQRT_N = 210;
export function arenaStartRadius(n: number): number {
  return ARENA_RADIUS_PER_SQRT_N * Math.sqrt(Math.max(2, n));
}
/** Seconds of full-size arena before shrinking starts. */
export const SHRINK_DELAY = 6;
/** Radius at the end of the main shrink: about room for two blobs to tussle. */
export const ARENA_FINAL_RADIUS = 95;
/**
 * Duration of the main shrink from start radius to ARENA_FINAL_RADIUS (s).
 * Bigger arenas shrink faster in units/s so every round lands in ~60-120 s:
 * shrinking speed = (start - final) / duration ∝ sqrt(n).
 */
export function shrinkDuration(n: number): number {
  return Math.min(85, Math.max(55, 49 + 3 * n));
}
/** After the main shrink, the last bit collapses to nothing over this long (s). Guarantees an end. */
export const FINAL_COLLAPSE_TIME = 12;
/** The edge band that will disappear within this many seconds flashes as a warning. */
export const SHRINK_WARNING_TIME = 2.5;

/** Spawn ring radius as a fraction of the arena radius. */
export const SPAWN_RING = 0.62;

export interface ArenaPlan {
  startRadius: number;
  finalRadius: number;
  delay: number;
  shrinkTime: number;
  collapseTime: number;
}

export function arenaPlan(n: number): ArenaPlan {
  return {
    startRadius: arenaStartRadius(n),
    finalRadius: ARENA_FINAL_RADIUS,
    delay: SHRINK_DELAY,
    shrinkTime: shrinkDuration(n),
    collapseTime: FINAL_COLLAPSE_TIME,
  };
}

/** Arena radius at round time t (s). Pure function so the renderer can look ahead for warnings. */
export function arenaRadiusAt(plan: ArenaPlan, t: number): number {
  if (t <= plan.delay) return plan.startRadius;
  const t1 = t - plan.delay;
  if (t1 < plan.shrinkTime) {
    // ease-in slightly so the first seconds of shrinking are gentle
    const k = t1 / plan.shrinkTime;
    const e = k * (0.6 + 0.4 * k);
    return plan.startRadius + (plan.finalRadius - plan.startRadius) * e;
  }
  const t2 = t1 - plan.shrinkTime;
  return Math.max(0, plan.finalRadius * (1 - t2 / plan.collapseTime));
}

/** Total time until the arena is gone (upper bound on round length). */
export function maxRoundTime(plan: ArenaPlan): number {
  return plan.delay + plan.shrinkTime + plan.collapseTime;
}

// ------------------------------------------------ pickups: goo = "Big"
/*
 * Eating goo puts a blob into ONE fixed "Big" state (it never stacks).
 * Eating more goo while Big only refills the timer.
 * Tradeoff: Big is harder to shove and dashes harder (more mass), but slower
 * (speed/accel scale down with mass, see ACCEL_MASS_EXP / SPEED_MASS_EXP)
 * and a bigger, easier target.
 */
/** Radius multiplier while Big. */
export const BIG_SCALE = 1.6;
/** Mass while Big (1 = normal). */
export const BIG_MASS = 2.5;
/** How long Big lasts, and how long a refill gives (s). */
export const BIG_DURATION = 8;
/** A hard hit (speed change above HIT_SPEED_THRESHOLD) takes this much time off the Big bar (s). */
export const BIG_HIT_PENALTY = 1.5;
/** After a hard hit, further hits are ignored for this long so one collision can't drain the bar twice (s). */
export const BIG_HIT_COOLDOWN = 0.35;
/** Multiplies the extra knockback of a dashing Big blob (1 = same as normal). */
export const BIG_DASH_POWER = 1.35;
/** The Big bar flashes when this little time is left (s). */
export const BIG_LOW_WARNING = 2;
/**
 * Size changes use a spring so growing/shrinking is squishy (it overshoots a bit).
 * Higher K = snappier; lower DAMP = bouncier.
 */
export const SIZE_SPRING_K = 90;
export const SIZE_SPRING_DAMP = 8;
/** Mass for a given radius scale: piecewise linear through (TINY_SCALE, TINY_MASS), (1, 1), (BIG_SCALE, BIG_MASS). */
export function massForScale(scale: number): number {
  if (scale >= 1) return 1 + ((scale - 1) * (BIG_MASS - 1)) / (BIG_SCALE - 1);
  return Math.max(0.2, 1 - ((1 - scale) * (1 - TINY_MASS)) / (1 - TINY_SCALE));
}

/** Size of a pickup on the field (radius, world units) and how close a blob must get to grab it. */
export const PICKUP_RADIUS = 28;
/** Pickups spawn this far inside the part of the platform that will still exist soon. */
export const PICKUP_SPAWN_MARGIN = 45;

/**
 * Goo: only ONE puddle exists at a time. While none is on the arena a new one
 * spawns after about 1 / gooSpawnRate(n) seconds (that timer only runs while none exists).
 *   rate = GOO_RATE_BASE + GOO_RATE_PER_PLAYER · n      puddles/s
 *   n = 4 → ~5 s between goos,  n = 8 → ~3.6 s,  n = 12 → ~2.9 s
 */
export const GOO_RATE_BASE = 0.12;
export const GOO_RATE_PER_PLAYER = 0.02;
export function gooSpawnRate(n: number): number {
  return GOO_RATE_BASE + GOO_RATE_PER_PLAYER * Math.max(2, n);
}
/** Goo cap: always exactly one at a time, whatever the player count. */
export const GOO_MAX_ON_ARENA = 1;
export function gooMaxOnArena(_n: number): number {
  return GOO_MAX_ON_ARENA;
}
/** No goo for the first seconds of a round (s). */
export const GOO_SPAWN_DELAY = 3;

// ------------------------------------------------- pickups: prank gifts
/*
 * Prank gifts are even rarer than goo. Picking one up applies a random prank
 * right away (see pranks.ts). Same scaling idea as goo:
 *   rate = GIFT_RATE_PER_PLAYER · n,   cap = round(GIFT_CAP_BASE + GIFT_CAP_PER_PLAYER · n), at least 1
 *   n = 2..6 → cap 1,  n = 8..12 → cap 2
 */
export const GIFT_RATE_PER_PLAYER = 0.006;
export function giftSpawnRate(n: number): number {
  return GIFT_RATE_PER_PLAYER * Math.max(2, n);
}
export const GIFT_CAP_BASE = 0.6;
export const GIFT_CAP_PER_PLAYER = 0.12;
export function giftMaxOnArena(n: number): number {
  return Math.max(1, Math.round(GIFT_CAP_BASE + GIFT_CAP_PER_PLAYER * Math.max(2, n)));
}
export const GIFT_SPAWN_DELAY = 15;

// ------------------------------------------------------------------ pranks
/** 1. Reversed controls: a random opponent's stick is inverted (s). */
export const PRANK_REVERSE_TIME = 5;
/** 2. Butter paws: a random opponent has very low friction (s), friction × this. */
export const PRANK_BUTTER_TIME = 6;
export const BUTTER_FRICTION_MULT = 0.12;
/** 3. Hiccups: a random opponent gets small random dash kicks (s). */
export const PRANK_HICCUP_TIME = 5;
/** Seconds between hiccups (random in this range). */
export const HICCUP_INTERVAL_MIN = 0.5;
export const HICCUP_INTERVAL_MAX = 1.1;
/** Speed of one hiccup kick for a mass-1 blob (units/s). */
export const HICCUP_SPEED = 320;
/** 4. Laggy legs: ALL opponents' input is delayed (s of effect, s of delay). */
export const PRANK_LAG_TIME = 4;
export const LAG_DELAY = 0.4;
/** 5. Banana peel: dropped under the nearest opponent. */
export const BANANA_RADIUS = 26;
/** Becomes slippery this long after it lands (s), so the victim doesn't slip in the same instant. */
export const BANANA_ARM_TIME = 0.5;
/** An untouched peel disappears after this long (s). */
export const BANANA_LIFETIME = 15;
/** Slide launch speed (units/s) and how long the slide lasts (s). */
export const BANANA_SPEED = 560;
export const BANANA_SLIDE_TIME = 1.0;
/** While sliding: friction × this, stick control × SLIDE_CONTROL_MULT. */
export const SLIDE_FRICTION_MULT = 0.2;
export const SLIDE_CONTROL_MULT = 0.15;
/** 6. Stink cloud: the collector leaves a trail of green clouds for this long (s). */
export const PRANK_STINK_TIME = 6;
/** A new cloud every this many seconds, each this big (radius) and lasting this long (s). */
export const STINK_DROP_INTERVAL = 0.35;
export const STINK_RADIUS = 58;
export const STINK_CLOUD_LIFETIME = 4;
/** Blobs inside a cloud move at this fraction of their speed/acceleration (the collector is immune). */
export const STINK_SLOW = 0.4;
/** 7. Swap places: no duration. */
/** 8. Backfire: the collector is tiny, very fast and very light (s). */
export const PRANK_BACKFIRE_TIME = 5;
export const TINY_SCALE = 0.6;
export const TINY_MASS = 0.4;
export const BACKFIRE_ACCEL_MULT = 2;
export const BACKFIRE_SPEED_MULT = 1.9;
/**
 * Pranks never eliminate directly: forced movement (hiccups, banana slide) is
 * aimed so the blob stays this far inside the platform edge where possible (units).
 */
export const PRANK_SAFE_MARGIN = 30;
/** Big-screen popup: slot-machine shuffle, then the reveal stays for this long (s). Cosmetic only. */
export const PRANK_SHUFFLE_TIME = 0.8;
export const PRANK_REVEAL_TIME = 2.2;

// ---------------------------------------------------- ghosts & hazards
/** Ghost cursor speed at full stick (units/s). */
export const GHOST_SPEED = 430;
/** Ghosts can float this far beyond the platform edge. */
export const GHOST_EDGE_MARGIN = 60;
/** Cooldown between hazard drops (s). */
export const HAZARD_COOLDOWN = 5;
/** A fresh ghost waits this long before its first drop (s). */
export const GHOST_FIRST_DROP_DELAY = 1.5;

/** Bomb: ticks for BOMB_FUSE seconds, then shoves every blob within BOMB_RADIUS outward. */
export const BOMB_FUSE = 1.6;
export const BOMB_RADIUS = 240;
/** Speed given to a mass-1 blob at the bomb's center; falls off toward the edge of the blast. */
export const BOMB_PUSH = 1500;
/** Blobs at the very edge of the blast still get at least this much. */
export const BOMB_MIN_PUSH = 450;
/** push /= mass^BOMB_MASS_EXP: heavy blobs resist explosions a bit. */
export const BOMB_MASS_EXP = 0.4;

/** Bounce pad: a trampoline that launches blobs touching it. */
export const PAD_RADIUS = 70;
export const PAD_LIFETIME = 10;
/** Launch speed: at least PAD_MIN_SPEED, or the blob's speed × PAD_SPEED_MULT if that's more. */
export const PAD_MIN_SPEED = 1300;
export const PAD_SPEED_MULT = 2.4;
/** A blob can't be bounced by any pad again for this long (s). */
export const PAD_BLOB_COOLDOWN = 0.6;

/** Ice patch: slippery area. Blobs whose center is on it lose most friction and grip. */
export const ICE_RADIUS = 170;
export const ICE_LIFETIME = 12;
/** Friction multiplier on ice (0 = frictionless). */
export const ICE_FRICTION_MULT = 0.025;
/** Stick acceleration multiplier on ice. */
export const ICE_CONTROL_MULT = 0.12;

// ----------------------------------------------------- player-count scaling
/*
 * Everything that changes with the number of players n, in one place:
 *   arenaStartRadius(n)  = ARENA_RADIUS_PER_SQRT_N · √n         (area per player stays constant)
 *   shrinkDuration(n)    = clamp(49 + 3n, 55, 85) s           (shrink speed grows ∝ √n / duration)
 *   gooSpawnRate(n)      = GOO_RATE_BASE + GOO_RATE_PER_PLAYER · n  pickups/s
 *   gooMaxOnArena(n)     = 1  (one goo at a time)
 *   giftSpawnRate(n) / giftMaxOnArena(n): same idea for prank gifts
 * Spawn positions: n blobs evenly spaced on a ring at SPAWN_RING · radius.
 */

// --------------------------------------------------------------------- bots
/** Bots start charging when a target is this close. */
export const BOT_ENGAGE_RANGE = 230;


// ---------------------------------------------------------------- showdown
/** Showdown: starts (once per round) when exactly two blobs are alive. Ghosts never count. */
/** The arena shrinks this many times faster during the showdown. */
export const SHOWDOWN_SHRINK_MULT = 2;
/** No new pickups (goo/gifts) spawn during the showdown. Set false to keep spawning. */
export const SHOWDOWN_NO_PICKUPS = true;
/**
 * A round that STARTED with only 2 players never triggers the showdown immediately.
 * It starts after this many seconds of round time...
 */
export const SHOWDOWN_2P_DELAY = 15;
/** ...or once the arena has shrunk to this fraction of its starting radius, whichever comes first (a backstop if you raise the delay: at the default delay the timer usually wins). */
export const SHOWDOWN_2P_ARENA_FRACTION = 0.8;
/** Slow-motion after the final fall: real seconds it lasts, and the sim speed during it (1 = normal). */
export const SHOWDOWN_SLOWMO_TIME = 1;
export const SHOWDOWN_SLOWMO_SCALE = 0.25;
/** Camera: never zoom in more than this multiple of the normal view (the max-zoom clamp). */
export const SHOWDOWN_MAX_ZOOM = 2.2;
/** World units of padding kept around the two blobs (plus their radii) when framing them. */
export const SHOWDOWN_CAM_PADDING = 170;
/** If the platform edge is this close to the midpoint (world units), widen the view so the edge stays visible. */
export const SHOWDOWN_EDGE_REACH = 260;
/** Camera easing speed (higher = snappier); applies to zoom and to following the midpoint. */
export const SHOWDOWN_CAM_EASE = 2.2;
/** Pulsing red vignette: strength 0..1 and pulses per second. */
export const SHOWDOWN_VIGNETTE_STRENGTH = 0.45;
export const SHOWDOWN_VIGNETTE_HZ = 1.4;
/** How long the SHOWDOWN! banner stays on screen (s). */
export const SHOWDOWN_BANNER_TIME = 1.8;

/**
 * Should the showdown start now? Pure rule (unit tested).
 * `n` = players that started the round, `alive` = blobs still alive (ghosts excluded),
 * `t` = round time, `arenaFrac` = current arena radius / starting radius.
 */
export function shouldStartShowdown(o: { started: boolean; alive: number; n: number; t: number; arenaFrac: number }): boolean {
  if (o.started || o.alive !== 2) return false;
  if (o.n > 2) return true;
  return o.t >= SHOWDOWN_2P_DELAY || o.arenaFrac <= SHOWDOWN_2P_ARENA_FRACTION;
}

// ------------------------------------------------------------------- host
/**
 * A disconnected host keeps the role this long (s) before it passes to the
 * player who joined earliest. Same grace as other disconnects.
 */
export const HOST_GRACE = DISCONNECT_GRACE;

// ------------------------------------------------------------------ music
/** Music loop tempos (beats per minute) for the lobby (calm) and for rounds. */
export const MUSIC_BPM_LOBBY = 84;
export const MUSIC_BPM_ROUND = 122;
/** Showdown tempo = round tempo × this, reached smoothly. */
export const SHOWDOWN_TEMPO_MULT = 1.4;
/** How fast the tempo glides to its target (fraction of the gap closed per second). */
export const MUSIC_TEMPO_GLIDE = 1.6;
/** Music loudness relative to sound effects (0..1). */
export const MUSIC_VOLUME = 0.32;
/** Music low-pass cutoff (Hz): normal rounds vs. the brighter showdown. */
export const MUSIC_CUTOFF_ROUND = 2200;
export const MUSIC_CUTOFF_SHOWDOWN = 7500;
/** Lookahead scheduler: how often it wakes (ms) and how far ahead it schedules notes (s). */
export const MUSIC_SCHEDULER_MS = 25;
export const MUSIC_LOOKAHEAD_S = 0.14;


// ---------------------------------------------------------------- power-ups
/*
 * Secret one-use power-ups, shown ONLY on the owner's phone. Every alive player is
 * dealt one random power-up at the start of each round (set POWERUP_ENABLED = false
 * to turn the feature off). Tap the chip on your phone to use it.
 */
export const POWERUP_ENABLED = true;

/** FREEZE: every opponent can't move, steer or dash for this long (s)... */
export const FREEZE_TIME = 2.2;
/** ...and their friction is multiplied by this, so they stop quickly (they can still be shoved). */
export const FREEZE_FRICTION_MULT = 5;

/** GRAVITY PULL: for GRAVITY_TIME seconds every opponent within GRAVITY_RANGE is pulled toward you. */
export const GRAVITY_TIME = 2.5;
export const GRAVITY_RANGE = 460;
/** Pull acceleration (units/s²) at point-blank range; fades to 0 at GRAVITY_RANGE. */
export const GRAVITY_ACCEL = 1700;
/** The pull stops when a blob gets this close to you (gap between the edges, units) so they pile up, not overlap. */
export const GRAVITY_STOP_GAP = 14;

/** DECOY: a fake copy of you (same color and name) wanders off for DECOY_TIME seconds. */
export const DECOY_TIME = 8;
/** Decoy cruising speed cap (units/s) and how hard it accelerates (fraction of ACCEL). */
export const DECOY_SPEED = 240;
export const DECOY_THRUST = 0.7;
/** How much its heading wanders (radians/s of random walk). */
export const DECOY_WANDER = 1.4;
/** A decoy takes a hard hit (speed change above this) and pops. Same idea as HIT_SPEED_THRESHOLD but a bit lower. */
export const DECOY_POP_HIT = 300;
/** Decoys steer back toward the center when this close to the platform edge (units). */
export const DECOY_EDGE_MARGIN = 90;

/** Bots use their power after this many seconds (random in [MIN, MAX]) once an opponent is within BOT_POWER_RANGE. */
export const BOT_POWER_DELAY_MIN = 4;
export const BOT_POWER_DELAY_MAX = 14;
export const BOT_POWER_RANGE = 320;

// ------------------------------------------------------------- comic juice
/**
 * Slapstick presentation. One switch for all of it: floating "BONK!" words, a tiny freeze on
 * hard hits, bug-eyes, and extra sparks on bumps. Set false to turn it all off.
 */
export const COMIC_JUICE = true;
/** Floating comic words appear on bumps at least this strong (speed change), and on every hard hit. */
export const COMIC_TEXT_MIN_STRENGTH = 300;
/** How long a comic word lives (s), and its on-screen size in px at intensity 0 and 1. */
export const COMIC_TEXT_LIFETIME = 0.7;
export const COMIC_TEXT_SIZE_MIN = 16;
export const COMIC_TEXT_SIZE_MAX = 34;
/** Hit-stop: on a hard hit the sim freezes for this many frames (60 fps), more for harder hits. */
export const HITSTOP_MIN_FRAMES = 2;
export const HITSTOP_MAX_FRAMES = 4;
/** Hit strength (speed change) at which the hit-stop reaches HITSTOP_MAX_FRAMES. */
export const HITSTOP_FULL_STRENGTH = 900;
/** Frames of hit-stop for a hard hit of this strength (0 when the juice is off). */
export function hitStopFrames(strength: number): number {
  if (!COMIC_JUICE) return 0;
  const k = Math.max(0, Math.min(1, strength / HITSTOP_FULL_STRENGTH));
  return Math.round(HITSTOP_MIN_FRAMES + (HITSTOP_MAX_FRAMES - HITSTOP_MIN_FRAMES) * k);
}
/** Eyes bug out when a blob's hit flash (0..1) is above this, fully at 1. */
export const BUG_EYES_FROM = 0.72;
/** Extra sparks per bump: one more per this much strength. */
export const BUMP_SPARK_PER_STRENGTH = 120;
