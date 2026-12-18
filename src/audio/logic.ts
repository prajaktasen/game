/** Pure, testable sound rules (no WebAudio in here). */
import { AUDIO, type Layer, type Rng, type Variant } from './soundConfig';

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** A random value from a number or a [min, max] range. */
export function pickRange(r: Rng, rand: () => number = Math.random): number {
  return typeof r === 'number' ? r : r[0] + (r[1] - r[0]) * rand();
}

/** Pick a variant index at random, but never the same one twice in a row. */
export function pickVariant(count: number, last: number | null, rand: () => number = Math.random): number {
  if (count <= 1) return 0;
  if (last === null || last < 0 || last >= count) return Math.min(count - 1, Math.floor(rand() * count));
  let i = Math.min(count - 2, Math.floor(rand() * (count - 1)));
  if (i >= last) i++;
  return i;
}

/** Per-sound cooldowns. */
export class CooldownGate {
  private last = new Map<string, number>();
  /** True (and starts the cooldown) if `id` may play at `nowMs`. */
  try(id: string, nowMs: number, cooldownMs: number): boolean {
    const t = this.last.get(id);
    if (t !== undefined && nowMs - t < cooldownMs) return false;
    this.last.set(id, nowMs);
    return true;
  }
}

interface LiveVoice { key: number; vol: number; start: number; end: number }

/** Limits simultaneous sounds: when full, the quietest (then oldest) voice is stolen, unless the new one is even quieter. */
export class VoiceLimiter {
  private voices: LiveVoice[] = [];
  private nextKey = 1;
  constructor(public max: number) {}

  get active() {
    return this.voices.length;
  }

  /** Ask to start a voice of loudness `vol` lasting `dur` s at time `now` (s). `steal` lists voice keys to cut. */
  request(now: number, vol: number, dur: number): { ok: boolean; key: number; steal: number[] } {
    this.voices = this.voices.filter((v) => v.end > now);
    const steal: number[] = [];
    if (this.voices.length >= this.max) {
      const sorted = [...this.voices].sort((a, b) => a.vol - b.vol || a.start - b.start);
      const victim = sorted[0];
      if (vol < victim.vol) return { ok: false, key: -1, steal };
      steal.push(victim.key);
      this.voices = this.voices.filter((v) => v.key !== victim.key);
    }
    const key = this.nextKey++;
    this.voices.push({ key, vol, start: now, end: now + dur });
    return { ok: true, key, steal };
  }
}

/** Impact strength (speed change) -> 0..1 intensity. */
export function impactIntensity(strength: number, min = AUDIO.impactMin, max = AUDIO.impactMax): number {
  return clamp((strength - min) / (max - min), 0, 1);
}

/** Heavier blobs sound deeper, tiny blobs squeak higher. Returns a pitch multiplier. */
export function sizePitch(mass: number): number {
  return clamp(Math.pow(Math.max(0.05, mass), -AUDIO.sizePitchExp), AUDIO.sizePitchMin, AUDIO.sizePitchMax);
}

/** Quick repeated bumps between the same pair climb in pitch. */
export class ComboTracker {
  private last = new Map<string, { t: number; n: number }>();
  /** Register a hit on `key`; returns how many hits in a row (1 = first). */
  hit(key: string, nowMs: number): number {
    const e = this.last.get(key);
    const n = e && nowMs - e.t < AUDIO.combo.windowMs ? e.n + 1 : 1;
    this.last.set(key, { t: nowMs, n });
    return n;
  }
}
/** Pitch multiplier for the n-th hit of a combo. */
export function comboPitch(n: number): number {
  return Math.pow(2, (Math.min(n - 1, AUDIO.combo.maxHits) * AUDIO.combo.semitonesPerHit) / 12);
}

/** Horizontal arena position -> stereo pan (-1 left .. 1 right). */
export function panFor(x: number, extent: number): number {
  if (extent <= 0) return 0;
  return clamp(x / extent, -1, 1) * AUDIO.panWidth;
}

/** Longest end time (s) of a variant, using the upper end of every range. For voice limiting. */
export function variantDuration(v: Variant): number {
  const hi = (r: Rng | undefined) => (r === undefined ? 0 : typeof r === 'number' ? r : r[1]);
  const layerEnd = (l: Layer): number => {
    if (l.k === 'seq') return hi(l.delay) + (hi(l.count) - 1) * hi(l.gap) + layerEnd(l.layer);
    return hi(l.delay) + hi(l.dur);
  };
  return Math.max(0.05, ...v.layers.map(layerEnd));
}
