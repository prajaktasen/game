import * as B from '../sim/balance';

/**
 * Procedural background music (WebAudio, no files): drums, a bassline and an arpeggio over
 * a 4-chord loop (Am F C G), scheduled with a lookahead scheduler so it stays in time even
 * when the main thread hiccups. Tempo glides smoothly; the showdown speeds it up and brightens it.
 *
 * Modes: 'lobby' (calm, slow, no snare), 'round' (normal), 'off'. `intense` = showdown.
 */
export type MusicMode = 'off' | 'lobby' | 'round';

/** Seconds per 16th note at a tempo. */
export const stepSeconds = (bpm: number) => 60 / bpm / 4;

const BASS = [110, 87.31, 130.81, 98]; // A2 F2 C3 G2
/** The kazoo tune: 8 eighth-notes per chord (0 = rest). A couple of chromatic wiggles for silliness. */
const TUNE = [
  [659, 659, 0, 523, 659, 0, 784, 0],
  [698, 0, 698, 587, 523, 0, 440, 523],
  [523, 659, 784, 0, 1047, 784, 0, 659],
  [587, 0, 784, 740, 784, 0, 587, 0],
];
const CHORDS = [
  [220, 261.63, 329.63, 440],
  [174.61, 220, 261.63, 349.23],
  [261.63, 329.63, 392, 523.25],
  [196, 246.94, 293.66, 392],
];

export class Music {
  private bus: GainNode;
  private filter: BiquadFilterNode;
  private noise: AudioBuffer;
  private mode: MusicMode = 'off';
  private intense = false;
  private step = 0;
  private nextTime = 0;
  /** Current tempo multiplier (glides toward 1, or SHOWDOWN_TEMPO_MULT while intense). */
  tempoMult = 1;
  private timer = 0;
  private lastTick = 0;

  constructor(private ctx: AudioContext, master: AudioNode) {
    this.bus = ctx.createGain();
    this.bus.gain.value = 0;
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.frequency.value = B.MUSIC_CUTOFF_ROUND;
    this.bus.connect(this.filter).connect(master);
    this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.timer = window.setInterval(() => this.tick(), B.MUSIC_SCHEDULER_MS);
  }

  /** Current tempo in BPM. */
  get bpm() {
    const base = this.mode === 'lobby' ? B.MUSIC_BPM_LOBBY : B.MUSIC_BPM_ROUND;
    return base * this.tempoMult;
  }

  /** Change what is playing. Cheap to call every frame. */
  set(mode: MusicMode, intense = false) {
    const now = this.ctx.currentTime;
    if (mode !== this.mode) {
      this.mode = mode;
      this.bus.gain.cancelScheduledValues(now);
      if (mode === 'off') this.bus.gain.setTargetAtTime(0, now, 0.08); // quick fade so the jingle can take over
      else {
        this.step = 0;
        this.nextTime = now + 0.06;
        this.tempoMult = 1;
        this.bus.gain.setTargetAtTime(B.MUSIC_VOLUME, now, 0.05);
      }
    }
    if (intense !== this.intense) {
      this.intense = intense;
      this.filter.frequency.cancelScheduledValues(now);
      this.filter.frequency.setTargetAtTime(intense ? B.MUSIC_CUTOFF_SHOWDOWN : B.MUSIC_CUTOFF_ROUND, now, 0.5);
    }
  }

  destroy() {
    clearInterval(this.timer);
  }

  private tick() {
    const wall = performance.now() / 1000;
    const dt = Math.min(0.2, wall - this.lastTick || 0.025);
    this.lastTick = wall;
    // smooth tempo glide
    const target = this.intense && this.mode === 'round' ? B.SHOWDOWN_TEMPO_MULT : 1;
    this.tempoMult += (target - this.tempoMult) * Math.min(1, B.MUSIC_TEMPO_GLIDE * dt);
    if (this.mode === 'off' || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    if (this.nextTime < now - 0.1) this.nextTime = now + 0.03; // fell behind (tab was busy): resync
    while (this.nextTime < now + B.MUSIC_LOOKAHEAD_S) {
      this.playStep(this.step, this.nextTime);
      this.nextTime += stepSeconds(this.bpm);
      this.step++;
    }
  }

  // ---- instruments

  private osc(type: OscillatorType, f: number, t: number, dur: number, vol: number, f2?: number, vib = 0, dest: AudioNode = this.bus) {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(dest);
    if (vib > 0) {
      // wobbly kazoo/trombone vibrato
      const lfo = this.ctx.createOscillator();
      lfo.frequency.value = 6.5;
      const lg = this.ctx.createGain();
      lg.gain.value = vib;
      lfo.connect(lg).connect(o.frequency);
      lfo.start(t);
      lfo.stop(t + dur + 0.02);
    }
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private hiss(t: number, dur: number, vol: number, freq: number, type: BiquadFilterType) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.bus);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.02);
  }

  /**
   * Goofy circus-style loop: boingy oom-pah bass, woodblock clicks, a wobbly kazoo tune,
   * and now and then a rubber "boing" or slide-whistle swoop.
   */
  private playStep(step: number, t: number) {
    const s = step % 16;
    const chord = Math.floor(step / 16) % 4;
    const lobby = this.mode === 'lobby';
    const intense = this.intense;
    const root = BASS[chord];
    const notes = CHORDS[chord];

    // ---- oom-pah: bouncy bass on the beat, chord "pah" on the off-beat
    if (s % 8 === 0) this.osc('triangle', root * 1.5, t, 0.22, 0.5, root * 0.9); // boingy pluck, pitch sags
    if (s % 8 === 4) this.osc('triangle', root * 2.25, t, 0.16, 0.4, root * 1.8);
    if (!lobby && s % 8 === 4) {
      this.osc('square', notes[0], t, 0.07, 0.07);
      this.osc('square', notes[2], t, 0.07, 0.07);
    }
    // ---- percussion: woodblock + soft thump (no hard kick: this is silly, not serious)
    if (s % 4 === 2) this.osc('sine', 1250, t, 0.035, lobby ? 0.12 : 0.2, 780);
    if (!lobby && s % 8 === 0) this.osc('sine', 120, t, 0.12, 0.45, 55);
    if (!lobby && s === 12) this.hiss(t, 0.06, 0.25, 2200, 'bandpass'); // slap
    if (intense && s % 2 === 1) this.osc('sine', 1700, t, 0.03, 0.12, 1100); // frantic ticking

    // ---- wobbly kazoo tune (one 8-note phrase per chord)
    if (s % 2 === 0) {
      const f = TUNE[chord][s / 2];
      if (f) this.osc('sawtooth', f * (lobby ? 0.5 : 1), t, lobby ? 0.3 : 0.15, lobby ? 0.06 : 0.1, f * 0.985, 7);
      if (f && intense) this.osc('square', f * 2, t, 0.1, 0.05);
    }
    // ---- silly ornaments
    if (chord === 3 && s === 14) this.osc('sine', 400, t, 0.28, 0.2, 1700); // slide-whistle swoop at the end of the loop
    if (!lobby && s % 2 === 1 && Math.random() < 0.07) this.osc('sine', 260, t, 0.16, 0.22, 900, 0); // rubber boing
  }
}
