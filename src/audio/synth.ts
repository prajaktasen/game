/** Turns a variant's layers into WebAudio nodes. */
import { AUDIO, type Layer, type Noise, type Tone, type Variant, type Voice } from './soundConfig';
import { pickRange } from './logic';

export interface SynthEnv {
  ctx: AudioContext;
  /** Where the sound goes (a per-voice gain → panner → sfx bus chain). */
  out: AudioNode;
  noise: AudioBuffer;
  /** Start time (ctx time, seconds). */
  t0: number;
  /** 0..1 */
  intensity: number;
  /** Multiplier from blob size, jitter and combo. */
  pitch: number;
  rand: () => number;
}

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

function ramp(p: AudioParam, from: number, to: number, t: number, dur: number, curve: 'exp' | 'lin' | undefined) {
  p.setValueAtTime(from, t);
  if (to === from) return;
  if (curve === 'lin') p.linearRampToValueAtTime(to, t + dur);
  else p.exponentialRampToValueAtTime(Math.max(1, to), t + dur);
}

function envelope(ctx: AudioContext, dest: AudioNode, t: number, dur: number, vol: number, attack = 0.006): GainNode {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(Math.max(0.0002, vol), t + Math.min(attack, dur * 0.5));
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  g.connect(dest);
  return g;
}

function vibrato(env: SynthEnv, l: { vibRate?: number; vibDepth?: import('./soundConfig').Rng }, target: AudioParam, baseHz: number, t: number, dur: number) {
  if (!l.vibRate || l.vibDepth === undefined) return;
  const lfo = env.ctx.createOscillator();
  lfo.frequency.value = l.vibRate * (0.9 + env.rand() * 0.2);
  const g = env.ctx.createGain();
  g.gain.value = baseHz * pickRange(l.vibDepth, env.rand);
  lfo.connect(g).connect(target);
  lfo.start(t);
  lfo.stop(t + dur + 0.05);
}

/** Pitch multiplier for one layer. */
function layerPitch(env: SynthEnv, l: { fixedPitch?: boolean; pitchI?: number }, extra: number): number {
  if (l.fixedPitch) return extra;
  return env.pitch * extra * Math.pow(2, ((l.pitchI ?? 0) * env.intensity) / 12);
}

function layerVol(env: SynthEnv, l: { vol: number; volI?: [number, number] }, extra: number): number {
  const [a, b] = l.volI ?? [1, 1];
  return l.vol * lerp(a, b, env.intensity) * extra;
}

function tone(env: SynthEnv, l: Tone, t: number, pm: number, vm: number) {
  const f0 = pickRange(l.f0, env.rand) * pm;
  const f1 = l.f1 === undefined ? f0 : pickRange(l.f1, env.rand) * pm;
  const dur = pickRange(l.dur, env.rand);
  const o = env.ctx.createOscillator();
  o.type = l.wave;
  ramp(o.frequency, f0, f1, t, dur, l.curve);
  vibrato(env, l, o.frequency, f0, t, dur);
  o.connect(envelope(env.ctx, env.out, t, dur, layerVol(env, l, vm), l.attack));
  o.start(t);
  o.stop(t + dur + 0.05);
}

function noise(env: SynthEnv, l: Noise, t: number, pm: number, vm: number) {
  const f0 = pickRange(l.f0, env.rand) * pm;
  const f1 = l.f1 === undefined ? f0 : pickRange(l.f1, env.rand) * pm;
  const dur = pickRange(l.dur, env.rand);
  const src = env.ctx.createBufferSource();
  src.buffer = env.noise;
  const f = env.ctx.createBiquadFilter();
  f.type = l.filter;
  f.Q.value = l.q ?? 1.2;
  ramp(f.frequency, f0, f1, t, dur, l.curve);
  src.connect(f).connect(envelope(env.ctx, env.out, t, dur, layerVol(env, l, vm)));
  src.start(t, env.rand() * (env.noise.duration - dur - 0.1));
  src.stop(t + dur + 0.05);
}

/** Voice-like sound: a buzzy source through three vowel-formant filters. */
function voice(env: SynthEnv, l: Voice, t: number, pm: number, vm: number) {
  if (!AUDIO.voices) return;
  const f0 = pickRange(l.f0, env.rand) * pm;
  const f1 = l.f1 === undefined ? f0 : pickRange(l.f1, env.rand) * pm;
  const dur = pickRange(l.dur, env.rand);
  const o = env.ctx.createOscillator();
  o.type = 'sawtooth';
  ramp(o.frequency, f0, f1, t, dur, l.curve);
  vibrato(env, l, o.frequency, f0, t, dur);
  const mix = envelope(env.ctx, env.out, t, dur, layerVol(env, l, vm), 0.02);
  AUDIO.formants[l.vowel].forEach((fr, i) => {
    const bp = env.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = fr;
    bp.Q.value = AUDIO.formantQ;
    const g = env.ctx.createGain();
    g.gain.value = [1, 0.6, 0.35][i] ?? 0.3;
    o.connect(bp).connect(g).connect(mix);
  });
  o.start(t);
  o.stop(t + dur + 0.05);
}

function renderLayer(env: SynthEnv, l: Layer, tBase: number, pitchExtra: number, volExtra: number) {
  const t = tBase + (l.delay === undefined ? 0 : pickRange(l.delay, env.rand));
  if (l.k === 'seq') {
    const n = Math.round(pickRange(l.count, env.rand));
    const gap = pickRange(l.gap, env.rand);
    for (let i = 0; i < n; i++) {
      renderLayer(env, l.layer, t + i * gap, pitchExtra * Math.pow(2, (l.step * i) / 12), volExtra * Math.pow(1 + (l.volStep ?? 0), i));
    }
    return;
  }
  const pm = layerPitch(env, l, pitchExtra);
  if (l.k === 'tone') tone(env, l, t, pm, volExtra);
  else if (l.k === 'noise') noise(env, l, t, pm, volExtra);
  else voice(env, l, t, pm, volExtra);
}

export function renderVariant(env: SynthEnv, v: Variant) {
  for (const l of v.layers) renderLayer(env, l, env.t0, 1, 1);
}
