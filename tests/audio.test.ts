import { describe, expect, it } from 'vitest';
import { AUDIO, SOUNDS, SOUND_IDS } from '../src/audio/soundConfig';
import { ComboTracker, comboPitch, CooldownGate, impactIntensity, panFor, pickVariant, sizePitch, variantDuration, VoiceLimiter } from '../src/audio/logic';
import { hitStopFrames, HITSTOP_MAX_FRAMES, HITSTOP_MIN_FRAMES } from '../src/sim/balance';

describe('pickVariant', () => {
  it('never repeats the previous variant', () => {
    let last: number | null = null;
    for (let i = 0; i < 2000; i++) {
      const v = pickVariant(5, last);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(5);
      if (last !== null) expect(v).not.toBe(last);
      last = v;
    }
  });
  it('reaches every variant', () => {
    const seen = new Set<number>();
    let last: number | null = null;
    for (let i = 0; i < 500; i++) seen.add((last = pickVariant(4, last)));
    expect(seen.size).toBe(4);
  });
  it('handles one variant and extreme random values', () => {
    expect(pickVariant(1, 0)).toBe(0);
    expect(pickVariant(3, 2, () => 0.999999)).not.toBe(2);
    expect(pickVariant(3, 0, () => 0)).not.toBe(0);
  });
});

describe('CooldownGate', () => {
  it('blocks inside the cooldown and allows after, per id', () => {
    const g = new CooldownGate();
    expect(g.try('a', 0, 100)).toBe(true);
    expect(g.try('a', 50, 100)).toBe(false);
    expect(g.try('b', 50, 100)).toBe(true);
    expect(g.try('a', 100, 100)).toBe(true);
  });
});

describe('VoiceLimiter', () => {
  it('allows up to max, then steals the quietest', () => {
    const l = new VoiceLimiter(2);
    const a = l.request(0, 0.5, 5);
    const b = l.request(0, 0.2, 5);
    expect(a.ok && b.ok).toBe(true);
    const c = l.request(0, 0.9, 5);
    expect(c.ok).toBe(true);
    expect(c.steal).toEqual([b.key]);
  });
  it('rejects a new voice quieter than all current ones', () => {
    const l = new VoiceLimiter(1);
    l.request(0, 0.5, 5);
    expect(l.request(0, 0.1, 5).ok).toBe(false);
  });
  it('steals the oldest among equals', () => {
    const l = new VoiceLimiter(2);
    const a = l.request(0, 0.5, 5);
    l.request(1, 0.5, 5);
    expect(l.request(2, 0.5, 5).steal).toEqual([a.key]);
  });
  it('forgets voices that ended', () => {
    const l = new VoiceLimiter(1);
    l.request(0, 0.5, 1);
    const r = l.request(2, 0.1, 1);
    expect(r.ok).toBe(true);
    expect(r.steal).toEqual([]);
  });
});

describe('mappings', () => {
  it('impact -> intensity is clamped and monotonic', () => {
    expect(impactIntensity(0)).toBe(0);
    expect(impactIntensity(AUDIO.impactMax * 5)).toBe(1);
    expect(impactIntensity(300)).toBeLessThan(impactIntensity(500));
  });
  it('heavy = deep, tiny = high, clamped', () => {
    expect(sizePitch(2.5)).toBeLessThan(sizePitch(1));
    expect(sizePitch(0.3)).toBeGreaterThan(1);
    expect(sizePitch(1000)).toBe(AUDIO.sizePitchMin);
    expect(sizePitch(0.0001)).toBe(AUDIO.sizePitchMax);
  });
  it('combo climbs within the window and resets after it', () => {
    const c = new ComboTracker();
    expect(c.hit('x', 0)).toBe(1);
    expect(c.hit('x', 500)).toBe(2);
    expect(c.hit('y', 600)).toBe(1);
    expect(c.hit('x', 500 + AUDIO.combo.windowMs + 1)).toBe(1);
    expect(comboPitch(3)).toBeGreaterThan(comboPitch(2));
    expect(comboPitch(1)).toBe(1);
    expect(comboPitch(99)).toBe(comboPitch(AUDIO.combo.maxHits + 1));
  });
  it('pan follows x and is clamped', () => {
    expect(panFor(0, 400)).toBe(0);
    expect(panFor(-400, 400)).toBeCloseTo(-AUDIO.panWidth);
    expect(panFor(9999, 400)).toBeCloseTo(AUDIO.panWidth);
  });
  it('hit-stop frames scale with strength within bounds', () => {
    expect(hitStopFrames(0)).toBe(HITSTOP_MIN_FRAMES);
    expect(hitStopFrames(99999)).toBe(HITSTOP_MAX_FRAMES);
  });
});

describe('sound config sanity', () => {
  it('every sound has variants and sane numbers', () => {
    expect(SOUND_IDS.length).toBeGreaterThan(40);
    for (const id of SOUND_IDS) {
      const d = SOUNDS[id];
      expect(d.variants.length, id).toBeGreaterThanOrEqual(1);
      expect(d.cooldownMs, id).toBeGreaterThanOrEqual(0);
      expect(d.volume, id).toBeGreaterThan(0);
      for (const v of d.variants) expect(variantDuration(v), id).toBeLessThan(6);
    }
  });
  it('bumps have at least 4 variants', () => {
    expect(SOUNDS.bump.variants.length).toBeGreaterThanOrEqual(4);
  });
  it('has a sound for every prank and power-up', () => {
    for (const k of ['reverse', 'butter', 'hiccups', 'lag', 'banana', 'stink', 'swap', 'backfire']) expect(SOUND_IDS).toContain(`prank_${k}`);
    for (const k of ['freeze', 'gravity', 'decoy']) expect(SOUND_IDS).toContain(`power_${k}`);
  });
});
