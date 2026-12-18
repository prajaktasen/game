import { loadOverrides } from './overrides';
import { comboPitch, ComboTracker, CooldownGate, pickVariant, sizePitch, variantDuration, VoiceLimiter } from './logic';
import { AUDIO, CHARGE_VOICE, SOUNDS, type SoundDef, type SoundId } from './soundConfig';
import { renderVariant } from './synth';

export interface PlayOpts {
  /** 0..1: how big/hard the event is (louder, a bit higher). */
  intensity?: number;
  /** Blob mass: heavy = deep, tiny = squeaky. 1 = normal. */
  mass?: number;
  /** Extra pitch multiplier. */
  pitch?: number;
  /** Stereo position -1 (left) .. 1 (right). */
  pan?: number;
  /** Start this many seconds from now. */
  delay?: number;
  /** Force a variant (sound test page). */
  variant?: number;
  /** Same key hit repeatedly in a short time climbs in pitch (combo). */
  comboKey?: string;
  /** Ignore the cooldown and the random chance (sound test page). */
  force?: boolean;
}
export interface PlayResult {
  id: SoundId;
  variant: number;
  /** Comic word to show ("BONK!"), if the variant has one. */
  word?: string;
  /** True if a file from public/sounds was played instead of the synth. */
  file: boolean;
}

export type Volumes = { master: number; music: number; sfx: number };
const VOL_KEY = 'blobsmash:volumes';

export function loadVolumes(): Volumes {
  try {
    const raw = JSON.parse(localStorage.getItem(VOL_KEY) ?? 'null') as Partial<Volumes> | null;
    return { ...AUDIO.defaultVolumes, ...(raw ?? {}) };
  } catch {
    return { ...AUDIO.defaultVolumes };
  }
}

interface ChargeVoice {
  osc: OscillatorNode;
  gain: GainNode;
  pan: StereoPannerNode;
  lfo: OscillatorNode;
  lfoGain: GainNode;
  seen: number;
}

/**
 * All game audio: buses (music + sfx) → master → compressor/limiter → speakers.
 * Browsers only allow sound after a click/keypress: call `unlock()` from one.
 */
export class SoundManager {
  ctx: AudioContext | null = null;
  musicBus: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  muted = false;
  volumes: Volumes = loadVolumes();

  private gate = new CooldownGate();
  private limiter = new VoiceLimiter(AUDIO.maxVoices);
  private combo = new ComboTracker();
  private lastVariant = new Map<string, number>();
  private lastFile = new Map<string, number>();
  private voiceGains = new Map<number, GainNode>();
  private overrides = new Map<string, AudioBuffer[]>();
  private charge = new Map<string, ChargeVoice>();
  private duckTimer = 0;
  private duckLevel = 1;

  /** Create the audio graph (first call must come from a user gesture) and resume if suspended. */
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      this.ctx = ctx;
      this.master = ctx.createGain();
      const c = AUDIO.compressor;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = c.threshold;
      comp.knee.value = c.knee;
      comp.ratio.value = c.ratio;
      comp.attack.value = c.attack;
      comp.release.value = c.release;
      this.master.connect(comp).connect(ctx.destination);
      this.sfxBus = ctx.createGain();
      this.sfxBus.connect(this.master);
      this.musicBus = ctx.createGain();
      this.musicBus.connect(this.master);
      const len = ctx.sampleRate * 3;
      this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.applyVolumes();
      if (AUDIO.fileOverrides) void loadOverrides(ctx).then((m) => (this.overrides = m));
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  /** Sound is allowed and running. */
  get ready() {
    return !!this.ctx && this.ctx.state === 'running';
  }
  get blocked() {
    return !this.ready;
  }

  hasFile(id: string) {
    return this.overrides.has(id);
  }

  private applyVolumes() {
    if (!this.master || !this.sfxBus || !this.musicBus) return;
    this.master.gain.value = this.muted ? 0 : this.volumes.master;
    this.sfxBus.gain.value = this.volumes.sfx * AUDIO.sfxBase;
    this.musicBus.gain.value = this.volumes.music * this.duckLevel;
  }

  setVolume(which: keyof Volumes, v: number) {
    this.volumes[which] = Math.max(0, Math.min(1, v));
    try {
      localStorage.setItem(VOL_KEY, JSON.stringify(this.volumes));
    } catch {
      /* private mode */
    }
    this.applyVolumes();
  }

  toggleMute() {
    this.muted = !this.muted;
    this.applyVolumes();
    return this.muted;
  }

  /** Briefly turn the music down (big sounds), then bring it back. */
  duck(amount: number, ms: number) {
    if (!this.ctx || !this.musicBus) return;
    const now = this.ctx.currentTime;
    this.duckLevel = 1 - Math.max(0, Math.min(0.95, amount));
    this.musicBus.gain.cancelScheduledValues(now);
    this.musicBus.gain.setTargetAtTime(this.volumes.music * this.duckLevel, now, 0.03);
    clearTimeout(this.duckTimer);
    this.duckTimer = window.setTimeout(() => {
      if (!this.ctx || !this.musicBus) return;
      this.duckLevel = 1;
      this.musicBus.gain.setTargetAtTime(this.volumes.music, this.ctx.currentTime, AUDIO.duckRecover / 3);
    }, ms);
  }

  /**
   * Play a sound. Returns what was chosen (so the game can show the matching comic word), or null
   * if it was skipped (cooldown, chance, too many voices). Works (silently) before sound is unlocked.
   */
  play(id: SoundId, o: PlayOpts = {}): PlayResult | null {
    const def: SoundDef = SOUNDS[id];
    if (!def) return null;
    const now = performance.now();
    if (!o.force && def.chance !== undefined && Math.random() > def.chance) return null;
    if (!o.force && !this.gate.try(id, now, def.cooldownMs)) return null;

    const intensity = Math.max(0, Math.min(1, o.intensity ?? 0.5));
    const files = this.overrides.get(id);
    const useFile = !!files?.length;
    const count = useFile ? files!.length : def.variants.length;
    const lastMap = useFile ? this.lastFile : this.lastVariant;
    const variant = o.variant !== undefined ? Math.min(count - 1, o.variant) : pickVariant(count, lastMap.get(id) ?? null);
    lastMap.set(id, variant);
    const v = def.variants[Math.min(variant, def.variants.length - 1)];
    const result: PlayResult = { id, variant, word: v.word, file: useFile };
    if (!this.ready || !this.ctx || !this.sfxBus || !this.noise) return result;

    // loudness for the limiter, then voice slots
    const vol = def.volume * (0.4 + 0.6 * intensity) * (def.priority ?? 1);
    const dur = useFile ? files![variant].duration : variantDuration(v);
    const slot = this.limiter.request(this.ctx.currentTime, vol, dur + (o.delay ?? 0));
    for (const k of slot.steal) this.cut(k);
    if (!slot.ok) return result;

    // pitch: blob size × random jitter × combo × caller
    let pitch = sizePitch(o.mass ?? 1) * (o.pitch ?? 1);
    pitch *= Math.pow(2, ((Math.random() * 2 - 1) * (def.pitchJitter ?? 1)) / 12);
    if (o.comboKey) pitch *= comboPitch(this.combo.hit(o.comboKey, now));
    const delay = (o.delay ?? 0) + Math.random() * (def.timeJitter ?? 0);

    const out = this.ctx.createGain();
    out.gain.value = def.volume;
    const pan = this.ctx.createStereoPanner();
    pan.pan.value = Math.max(-1, Math.min(1, o.pan ?? 0));
    out.connect(pan).connect(this.sfxBus);
    this.voiceGains.set(slot.key, out);
    const t0 = this.ctx.currentTime + 0.005 + delay;
    if (useFile) {
      const src = this.ctx.createBufferSource();
      src.buffer = files![variant];
      src.playbackRate.value = Math.pow(pitch, 0.5) * (0.97 + Math.random() * 0.06);
      src.connect(out);
      src.start(t0);
    } else {
      renderVariant({ ctx: this.ctx, out, noise: this.noise, t0, intensity, pitch, rand: Math.random }, v);
    }
    window.setTimeout(() => {
      this.voiceGains.delete(slot.key);
      try {
        out.disconnect();
        pan.disconnect();
      } catch {
        /* already gone */
      }
    }, (dur + delay + 0.3) * 1000);

    if (def.duck) this.duck(def.duck, def.duckMs ?? 400);
    return result;
  }

  private cut(key: number) {
    const g = this.voiceGains.get(key);
    if (!g || !this.ctx) return;
    g.gain.cancelScheduledValues(this.ctx.currentTime);
    g.gain.setTargetAtTime(0, this.ctx.currentTime, AUDIO.stealFade / 3);
    this.voiceGains.delete(key);
  }

  /**
   * Continuous "charging" squeaks: pass every currently charging blob each frame (key, charge 0..1, pan).
   * Voices of blobs not passed are stopped.
   */
  chargeFrame(list: { key: string; charge: number; pan: number; mass?: number }[]) {
    if (!this.ready || !this.ctx || !this.sfxBus) return;
    const ctx = this.ctx;
    const now = performance.now();
    const C = CHARGE_VOICE;
    for (const { key, charge, pan, mass } of list) {
      let v = this.charge.get(key);
      if (!v) {
        const osc = ctx.createOscillator();
        osc.type = C.wave;
        const gain = ctx.createGain();
        gain.gain.value = 0;
        const p = ctx.createStereoPanner();
        osc.connect(gain).connect(p).connect(this.sfxBus);
        const lfo = ctx.createOscillator();
        const lfoGain = ctx.createGain();
        lfo.connect(lfoGain).connect(osc.frequency);
        osc.start();
        lfo.start();
        v = { osc, gain, pan: p, lfo, lfoGain, seen: now };
        this.charge.set(key, v);
      }
      v.seen = now;
      const f = (C.f0 + (C.f1 - C.f0) * charge) * sizePitch(mass ?? 1);
      const t = ctx.currentTime;
      v.osc.frequency.setTargetAtTime(f, t, 0.03);
      v.lfo.frequency.setTargetAtTime(C.vibRate0 + (C.vibRate1 - C.vibRate0) * charge, t, 0.05);
      v.lfoGain.gain.setTargetAtTime(f * C.vibDepth, t, 0.05);
      v.gain.gain.setTargetAtTime(C.volume * Math.min(1, 0.3 + charge), t, 0.03);
      v.pan.pan.setTargetAtTime(pan, t, 0.05);
    }
    for (const [key, v] of this.charge) {
      if (now - v.seen > CHARGE_VOICE.staleMs) {
        const t = ctx.currentTime;
        v.gain.gain.setTargetAtTime(0, t, 0.02);
        v.osc.stop(t + 0.15);
        v.lfo.stop(t + 0.15);
        this.charge.delete(key);
      }
    }
  }
}
