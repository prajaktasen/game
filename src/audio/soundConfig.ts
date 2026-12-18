/**
 * EVERY sound parameter lives here, so you can tune the game by ear.
 *
 * How a sound is described
 *  - A sound has an id (e.g. `bump`), a few VARIANTS (one is picked at random, never the same twice
 *    in a row) and some playback rules (cooldown, volume, ducking...).
 *  - A variant is a list of LAYERS that play together. Layers are built with four helpers:
 *      T(wave, f0, f1, dur, vol, opts)   a tone that slides from f0 to f1 Hz
 *      N(filter, f0, f1, dur, vol, opts) filtered noise whose filter slides f0 -> f1 Hz
 *      V(vowel, f0, f1, dur, vol, opts)  a voice-like "ooh/aah" (formant filtered), pitch f0 -> f1
 *      S(count, gap, layer, step, opts)  repeat a layer `count` times, `gap` s apart, `step` semitones higher each time
 *  - Any number can be a [min, max] range: a random value in the range is used on every play.
 *  - `volI: [quiet, loud]` scales a layer's volume with the intensity (0..1) of the event.
 *    `pitchI` raises the pitch by that many semitones at full intensity.
 *    `delay` starts the layer later (seconds). `vibRate` (Hz) / `vibDepth` (fraction of the pitch) add a wobble.
 *    `fixedPitch: true` ignores the blob-size pitch and random jitter (for melodies).
 *
 * Quick tuning guide
 *   too harsh / shrill  -> lower `vol`, lower the pitch numbers, or use 'sine'/'triangle' instead of 'square'/'sawtooth'
 *   too quiet           -> raise the sound's `volume` (or a layer's `vol`)
 *   too long            -> shrink `dur` numbers
 *   too repetitive      -> widen the [min, max] ranges, add variants, raise `pitchJitter`
 *   too frequent        -> raise `cooldownMs` (or lower `chance`)
 */

// ------------------------------------------------------------------ types

export type Rng = number | [number, number];
export type Vowel = 'a' | 'e' | 'i' | 'o' | 'u' | 'kazoo';

interface LayerBase {
  /** Start later by this many seconds. */
  delay?: Rng;
  /** Layer volume multiplier at intensity 0 and at intensity 1. Default [1, 1]. */
  volI?: [number, number];
  /** Semitones added at intensity 1 (scaled linearly from 0). */
  pitchI?: number;
  /** Wobble: rate in Hz and depth as a fraction of the pitch. */
  vibRate?: number;
  vibDepth?: Rng;
  /** Ignore blob size, random pitch jitter and combo pitch. */
  fixedPitch?: boolean;
  /** 'exp' (default) or 'lin' pitch/filter slide. */
  curve?: 'exp' | 'lin';
}
export interface Tone extends LayerBase { k: 'tone'; wave: OscillatorType; f0: Rng; f1?: Rng; dur: Rng; vol: number; attack?: number }
export interface Noise extends LayerBase { k: 'noise'; filter: BiquadFilterType; f0: Rng; f1?: Rng; q?: number; dur: Rng; vol: number }
export interface Voice extends LayerBase { k: 'voice'; vowel: Vowel; f0: Rng; f1?: Rng; dur: Rng; vol: number }
export interface Seq extends LayerBase { k: 'seq'; count: Rng; gap: Rng; step: number; volStep?: number; layer: Tone | Noise | Voice }
export type Layer = Tone | Noise | Voice | Seq;

export interface Variant {
  /** Comic-book word shown at the impact point when this variant plays ("BONK!"). */
  word?: string;
  layers: Layer[];
}

export interface SoundDef {
  variants: Variant[];
  /** Minimum time between plays of this sound (ms). */
  cooldownMs: number;
  /** Loudness of the whole sound (before intensity scaling and the sfx bus). */
  volume: number;
  /** 1 = background, 3 = important. When too many sounds play at once, the quietest/oldest are cut first. */
  priority?: number;
  /** Chance (0..1) that it plays at all. Default 1. */
  chance?: number;
  /** Briefly turn the music down by this fraction (0..1) while a big sound plays, for `duckMs`. */
  duck?: number;
  duckMs?: number;
  /** Random pitch variation, in semitones (±). */
  pitchJitter?: number;
  /** Random extra delay up to this many seconds (so identical simultaneous sounds don't phase). */
  timeJitter?: number;
}

// --------------------------------------------------------------- helpers

const T = (wave: OscillatorType, f0: Rng, f1: Rng | undefined, dur: Rng, vol: number, o: Partial<LayerBase> & { attack?: number } = {}): Tone =>
  ({ k: 'tone', wave, f0, f1, dur, vol, ...o });
const N = (filter: BiquadFilterType, f0: Rng, f1: Rng | undefined, dur: Rng, vol: number, o: Partial<LayerBase> & { q?: number } = {}): Noise =>
  ({ k: 'noise', filter, f0, f1, dur, vol, ...o });
const V = (vowel: Vowel, f0: Rng, f1: Rng | undefined, dur: Rng, vol: number, o: Partial<LayerBase> = {}): Voice =>
  ({ k: 'voice', vowel, f0, f1, dur, vol, ...o });
const S = (count: Rng, gap: Rng, layer: Tone | Noise | Voice, step = 0, o: Partial<LayerBase> & { volStep?: number } = {}): Seq =>
  ({ k: 'seq', count, gap, layer, step, ...o });
const word = (w: string, ...layers: Layer[]): Variant => ({ word: w, layers });
const plain = (...layers: Layer[]): Variant => ({ layers });
const NOTE = (hz: number) => hz; // readability for melodies

// ---------------------------------------------------------- global settings

export const AUDIO = {
  /** Default volumes (0..1), overridden by what the sound test page saved in localStorage. */
  defaultVolumes: { master: 0.8, music: 0.7, sfx: 0.9 },
  /** Everything passes through a compressor/limiter so loud overlaps don't clip. */
  compressor: { threshold: -14, knee: 24, ratio: 8, attack: 0.003, release: 0.2 },
  /** Gain applied to the sfx bus before the master (leaves headroom for overlaps). */
  sfxBase: 0.8,
  /** Most sounds that may play at once. Past this, the quietest (then oldest) is cut. */
  maxVoices: 24,
  /** How loud a cut sound fades out (seconds). */
  stealFade: 0.03,
  /** Pan width 0..1: how far left/right a sound at the edge of the arena is placed. */
  panWidth: 0.8,
  /** Music is ducked back up over this many seconds after a big sound. */
  duckRecover: 0.4,
  /** Impact strength (speed change) mapped to intensity 0..1: below `min` = 0, above `max` = 1. */
  impactMin: 90,
  impactMax: 800,
  /** Blob size -> pitch multiplier = mass^-exp, clamped. Heavy blobs go deep, tiny blobs squeak. */
  sizePitchExp: 0.55,
  sizePitchMin: 0.55,
  sizePitchMax: 1.9,
  /** Quick repeated bumps between the same pair climb in pitch (combo feel). */
  combo: { windowMs: 1500, semitonesPerHit: 1.5, maxHits: 6 },
  /** Look for your own recordings in public/sounds/ (see README). */
  fileOverrides: true,
  /** Highest variant number probed for file overrides (`<id>_1` ... `<id>_N`). */
  maxFileVariants: 8,
  /** Voice-like sounds ("oof", "wheee", "aaah"). If they sound bad, set false to skip them all. */
  voices: true,
  /** The phone plays a squeak/bonk when its own blob is hit. Off by default; players can switch it on in their phone. */
  phoneSoundsDefault: false,
  /** Vowel formants (Hz) for the voice-like layers. */
  formants: {
    a: [800, 1200, 2500],
    e: [450, 1900, 2600],
    i: [300, 2300, 3000],
    o: [500, 900, 2500],
    u: [320, 800, 2400],
    kazoo: [1000, 2200, 3300],
  } as Record<Vowel, number[]>,
  /** Formant filter sharpness (higher = more "vowel", lower = more buzzy). */
  formantQ: 7,
  /** Comic text for a fall is shown this long after the fall starts, when the "plop" lands (ms). */
  fallWordDelayMs: 950,
};

/** The wobbly rising squeak that follows a blob's dash charge (one continuous voice per charging blob). */
export const CHARGE_VOICE = {
  wave: 'triangle' as OscillatorType,
  /** Pitch at charge 0 and charge 1 (Hz). */
  f0: 320,
  f1: 1250,
  /** Wobble rate (Hz) at charge 0 and 1, and depth as a fraction of the pitch. */
  vibRate0: 6,
  vibRate1: 24,
  vibDepth: 0.06,
  volume: 0.1,
  /** A charge voice that hasn't been refreshed for this long is stopped (ms). */
  staleMs: 140,
};

// ------------------------------------------------------------------ sounds

export const SOUNDS = {
  // ---------------------------------------------------------------- bumps
  /** Every blob-vs-blob bump. Louder with impact; heavy blobs deeper, tiny ones squeakier; combos climb. */
  bump: {
    cooldownMs: 55, volume: 0.8, priority: 1, pitchJitter: 1.5, timeJitter: 0.01,
    variants: [
      word('BOING!',
        T('sine', [300, 380], [100, 140], [0.45, 0.6], 0.5, { vibRate: 26, vibDepth: 0.3, volI: [0.4, 1], pitchI: 3 }),
        T('triangle', [150, 190], [60, 80], 0.5, 0.2, { volI: [0.3, 1] })),
      word('SQUEAK!',
        T('sine', [1500, 1900], [2400, 3000], 0.09, 0.3, { volI: [0.4, 1], pitchI: 2 }),
        T('sine', [1800, 2200], [2800, 3400], 0.07, 0.22, { delay: 0.1, volI: [0.4, 1] })),
      word('BONK!',
        T('triangle', [320, 400], [90, 120], 0.14, 0.5, { volI: [0.4, 1] }),
        N('bandpass', [800, 1100], [400, 600], 0.05, 0.3, { volI: [0.3, 1] }),
        T('sine', [150, 190], [50, 60], 0.16, 0.4, { volI: [0.3, 1] })),
      word('TWANG!',
        T('sawtooth', [500, 620], [160, 200], 0.45, 0.16, { vibRate: 42, vibDepth: 0.12, volI: [0.4, 1] }),
        T('sine', [500, 620], [160, 200], 0.4, 0.25, { vibRate: 42, vibDepth: 0.12 })),
      word('BOP!',
        T('sine', [400, 520], [900, 1200], 0.07, 0.4, { volI: [0.5, 1], pitchI: 2 }),
        T('triangle', [800, 1000], [300, 400], 0.12, 0.3, { delay: 0.07 })),
      word('SQUISH!',
        N('lowpass', [900, 1400], [200, 300], 0.22, 0.4, { q: 2, volI: [0.4, 1] }),
        T('sine', [260, 320], [120, 160], 0.2, 0.3, { vibRate: 35, vibDepth: 0.25 })),
    ],
  },
  /** Extra layer on hard hits: a big slapstick BONK / SMACK. */
  bonk: {
    cooldownMs: 90, volume: 1.0, priority: 2, duck: 0.35, duckMs: 250, pitchJitter: 1.5,
    variants: [
      word('BONK!',
        T('triangle', [220, 260], [60, 75], 0.28, 0.7),
        N('bandpass', [1200, 1600], [300, 400], 0.08, 0.45),
        T('sine', [100, 120], [40, 50], 0.3, 0.6)),
      word('SMACK!',
        N('highpass', [3000, 4000], [1500, 2000], 0.1, 0.5),
        T('square', [500, 600], [120, 160], 0.12, 0.2),
        T('sine', [110, 130], [45, 55], 0.25, 0.55)),
      word('WHAM!',
        T('sawtooth', [150, 190], [40, 50], 0.4, 0.22),
        N('lowpass', [2500, 3500], [150, 200], 0.35, 0.5),
        T('triangle', [300, 360], [80, 100], 0.2, 0.5)),
      word('KA-BONK!',
        T('triangle', [500, 600], [200, 240], 0.07, 0.45),
        T('triangle', [250, 300], [60, 70], 0.28, 0.65, { delay: 0.09 }),
        N('bandpass', [1200, 1500], [300, 400], 0.08, 0.4, { delay: 0.09 })),
    ],
  },
  /** A synthesized "oof" voice after a hard hit. */
  oof: {
    cooldownMs: 350, volume: 0.9, priority: 1, chance: 0.7, pitchJitter: 2,
    variants: [
      word('OOF!', V('o', [230, 300], [130, 170], [0.2, 0.28], 0.5, { vibRate: 5, vibDepth: 0.03 })),
      word('OW!', V('a', [300, 380], [200, 240], 0.2, 0.45), V('u', [220, 260], [160, 190], 0.15, 0.3, { delay: 0.18 })),
      word('UGH!', V('e', [250, 300], [140, 170], 0.25, 0.45, { vibRate: 6, vibDepth: 0.04 })),
    ],
  },

  // ----------------------------------------------------------------- dash
  /** Release of a dash: whoosh plus a slide-whistle zip up. Intensity = charge. */
  dashRelease: {
    cooldownMs: 40, volume: 0.8, priority: 1, pitchJitter: 1.5, timeJitter: 0.01,
    variants: [
      word('WHOOSH!',
        N('bandpass', [300, 500], [2500, 4000], 0.28, 0.4, { volI: [0.5, 1] }),
        T('sine', [500, 700], [1800, 2600], 0.2, 0.25, { volI: [0.4, 1] })),
      word('ZIP!',
        T('sine', [400, 600], [2400, 3200], 0.14, 0.4, { volI: [0.5, 1] }),
        N('highpass', [3000, 4000], [5000, 6000], 0.12, 0.15)),
      word('ZOOM!',
        T('sawtooth', [100, 150], [500, 800], 0.3, 0.13, { vibRate: 30, vibDepth: 0.1 }),
        N('bandpass', [300, 400], [2000, 3000], 0.3, 0.3, { volI: [0.5, 1] })),
    ],
  },
  /** A little "wheee!" voice on some dashes. */
  wheee: {
    cooldownMs: 1500, volume: 0.8, priority: 1, chance: 0.3, pitchJitter: 3,
    variants: [word('WHEEE!', V('e', [380, 460], [620, 760], [0.3, 0.42], 0.4, { vibRate: 6, vibDepth: 0.04 }))],
  },
  /** Ding when a dash reaches full charge. */
  chargeFull: {
    cooldownMs: 150, volume: 0.6, priority: 1,
    variants: [plain(T('sine', 1760, 1760, 0.1, 0.25, { fixedPitch: true }), T('square', 2093, 2093, 0.08, 0.08, { delay: 0.05, fixedPitch: true }))],
  },

  // ------------------------------------------------------------ goo / Big
  /** Gloopy slurp when eating goo. */
  slurp: {
    cooldownMs: 80, volume: 0.9, priority: 2, pitchJitter: 2,
    variants: [
      word('GLUP!',
        N('lowpass', [700, 900], [200, 300], 0.25, 0.4, { q: 3 }),
        T('sine', [250, 320], [90, 110], 0.25, 0.35, { vibRate: 30, vibDepth: 0.3 })),
      word('SLURP!',
        N('bandpass', [400, 600], [1500, 2000], 0.3, 0.3),
        T('sine', [200, 250], [600, 700], 0.25, 0.3, { vibRate: 40, vibDepth: 0.2 })),
    ],
  },
  /** Balloon inflating as the blob grows (rises while the blob swells). */
  inflate: {
    cooldownMs: 300, volume: 0.8, priority: 2, pitchJitter: 1,
    variants: [
      word('BLOOP!',
        T('sine', [150, 200], [600, 800], 0.85, 0.3, { vibRate: 9, vibDepth: 0.05, curve: 'lin' }),
        N('highpass', [2500, 3000], [5000, 6500], 0.8, 0.12),
        T('sine', [1500, 1700], [2200, 2500], 0.08, 0.15, { delay: 0.82 })),
      word('BLORP!',
        T('triangle', [200, 240], [700, 900], 0.8, 0.28, { vibRate: 12, vibDepth: 0.06, curve: 'lin' }),
        N('bandpass', [2000, 2500], [4500, 5500], 0.8, 0.14)),
    ],
  },
  /** Deflating balloon "pffffft" with a sad little slide whistle down when Big ends. */
  deflate: {
    cooldownMs: 300, volume: 0.9, priority: 2, duck: 0.2, duckMs: 600, pitchJitter: 1,
    variants: [
      word('PFFFT!',
        N('bandpass', [4500, 5500], [800, 1100], 0.65, 0.4),
        T('sawtooth', [500, 650], [150, 220], 0.6, 0.15, { vibRate: 35, vibDepth: 0.15 }),
        T('sine', [900, 1000], [280, 320], 0.5, 0.25, { delay: 0.5 })),
      word('PBBBT!',
        N('bandpass', [3500, 4200], [600, 800], 0.7, 0.4),
        T('sawtooth', [380, 480], [110, 150], 0.65, 0.16, { vibRate: 28, vibDepth: 0.2 }),
        T('sine', [700, 800], [220, 260], 0.55, 0.25, { delay: 0.55 })),
    ],
  },
  /** A hard hit knocks time off a Big bar: sad squelch. */
  bigHit: {
    cooldownMs: 100, volume: 0.7, priority: 1,
    variants: [word('SQUISH!', N('lowpass', 900, 200, 0.2, 0.35, { q: 2 }), T('sine', [380, 440], [150, 200], 0.18, 0.25))],
  },

  // ----------------------------------------------------------------- falls
  /** Slide whistle falling for the length of the fall, then a comic plop at the bottom. */
  fall: {
    cooldownMs: 100, volume: 0.85, priority: 2, duck: 0.2, duckMs: 900, pitchJitter: 1.5,
    variants: [
      word('SPLAT!',
        T('sine', [1500, 1800], [170, 230], 1.0, 0.35, { vibRate: 8, vibDepth: 0.025 }),
        N('lowpass', [900, 1200], [150, 200], 0.18, 0.5, { delay: 1.0, fixedPitch: true }),
        T('sine', [280, 340], [70, 90], 0.14, 0.5, { delay: 1.0, fixedPitch: true })),
      word('PLOP!',
        T('sine', [1600, 1900], [190, 240], 1.0, 0.35, { vibRate: 7, vibDepth: 0.03 }),
        T('sine', [500, 600], [90, 110], 0.12, 0.55, { delay: 1.0, fixedPitch: true }),
        N('bandpass', [600, 800], [200, 300], 0.1, 0.3, { delay: 1.0, fixedPitch: true })),
      word('BOINGOING!',
        T('sine', [1400, 1700], [160, 210], 1.0, 0.35, { vibRate: 9, vibDepth: 0.03 }),
        T('sine', [200, 240], [90, 110], 0.12, 0.5, { delay: 1.0, fixedPitch: true }),
        T('sine', [200, 260], [700, 800], 0.35, 0.25, { delay: 1.1, vibRate: 25, vibDepth: 0.25, fixedPitch: true })),
    ],
  },
  /** "aaaah" while falling. */
  aaah: {
    cooldownMs: 600, volume: 0.7, priority: 1, chance: 0.5, pitchJitter: 3,
    variants: [plain(V('a', [480, 600], [260, 340], [0.8, 1.0], 0.4, { vibRate: 7, vibDepth: 0.05 }))],
  },
  /** The last elimination of a round: an extra silly sting (played when the faller lands). */
  finalFall: {
    cooldownMs: 800, volume: 0.9, priority: 3, duck: 0.6, duckMs: 1500,
    variants: [
      word('WAH-WAH-WAAAH',
        V('kazoo', 311, 305, 0.18, 0.3, { fixedPitch: true }),
        V('kazoo', 294, 288, 0.18, 0.3, { delay: 0.2, fixedPitch: true }),
        V('kazoo', 277, 271, 0.18, 0.3, { delay: 0.4, fixedPitch: true }),
        V('kazoo', 247, 200, 0.7, 0.32, { delay: 0.6, vibRate: 6, vibDepth: 0.05, fixedPitch: true })),
      word('CRASH!',
        N('highpass', [5000, 7000], [2000, 3000], 0.8, 0.35),
        T('sine', 90, 40, 0.5, 0.6, { fixedPitch: true }),
        S(4, 0.14, T('sine', [600, 700], [200, 250], 0.12, 0.2), -2, { delay: 0.3 })),
    ],
  },

  // ----------------------------------------------------- pickups & pranks
  spawnGoo: {
    cooldownMs: 120, volume: 0.6, priority: 1,
    variants: [plain(T('sine', [300, 360], [700, 800], 0.12, 0.3), T('sine', [500, 560], [900, 1000], 0.1, 0.2, { delay: 0.08 }))],
  },
  spawnGift: {
    cooldownMs: 120, volume: 0.6, priority: 1,
    variants: [plain(S(4, 0.07, T('triangle', 1046, 1046, 0.12, 0.2, { fixedPitch: true }), 4))],
  },
  /** One tick of the prank slot machine (the game plays ~12 while the reel spins). */
  slotTick: {
    cooldownMs: 25, volume: 0.5, priority: 1, pitchJitter: 4,
    variants: [plain(T('square', [900, 1300], [700, 900], 0.03, 0.12), N('highpass', 5000, 5000, 0.02, 0.08))],
  },
  /** "Ta-da" kazoo sting when the prank is revealed. */
  prankReveal: {
    cooldownMs: 200, volume: 0.9, priority: 3, duck: 0.4, duckMs: 900,
    variants: [
      word('TA-DA!',
        V('kazoo', 392, 392, 0.1, 0.35, { fixedPitch: true }),
        V('kazoo', 587, 587, 0.55, 0.4, { delay: 0.12, vibRate: 6, vibDepth: 0.03, fixedPitch: true }),
        N('highpass', 6000, 4000, 0.3, 0.06, { delay: 0.12 })),
    ],
  },
  prank_reverse: {
    cooldownMs: 300, volume: 0.8, priority: 2,
    variants: [plain(
      S(3, 0.09, N('bandpass', [300, 400], [3000, 3500], 0.08, 0.35), 0),
      T('sawtooth', [120, 150], [700, 900], 0.3, 0.1, { vibRate: 20, vibDepth: 0.1, delay: 0.03 }))],
  },
  prank_butter: {
    cooldownMs: 300, volume: 0.8, priority: 2,
    variants: [plain(
      T('sine', [900, 1000], [2000, 2300], 0.2, 0.3, { vibRate: 30, vibDepth: 0.1 }),
      T('sine', [1000, 1100], [2400, 2700], 0.2, 0.25, { delay: 0.22, vibRate: 30, vibDepth: 0.1 }),
      N('highpass', 5000, 3000, 0.3, 0.06))],
  },
  prank_hiccups: {
    cooldownMs: 300, volume: 0.8, priority: 2,
    variants: [plain(S(3, 0.2, T('sine', [500, 600], [900, 1000], 0.06, 0.35), 2), S(3, 0.2, V('i', 600, 520, 0.07, 0.18, { delay: 0.04 }), 2))],
  },
  prank_lag: {
    cooldownMs: 300, volume: 0.8, priority: 2,
    variants: [plain(T('sine', [240, 280], [110, 130], 1.0, 0.3, { vibRate: 3, vibDepth: 0.4 }), T('triangle', [120, 140], [60, 70], 1.0, 0.18, { vibRate: 3, vibDepth: 0.4 }))],
  },
  prank_banana: {
    cooldownMs: 300, volume: 0.8, priority: 2,
    variants: [plain(T('sine', [500, 700], [2000, 2400], 0.15, 0.3), T('sine', [2300, 2500], [200, 260], 0.3, 0.3, { delay: 0.15, vibRate: 10, vibDepth: 0.03 }))],
  },
  prank_stink: {
    cooldownMs: 300, volume: 0.8, priority: 2,
    variants: [plain(S([6, 8], [0.06, 0.09], N('bandpass', [400, 700], [150, 250], 0.06, 0.35, { q: 3 }), -1), T('sawtooth', [80, 100], [50, 60], 0.5, 0.1, { vibRate: 45, vibDepth: 0.3 }))],
  },
  prank_swap: {
    cooldownMs: 300, volume: 0.8, priority: 2,
    variants: [plain(T('sine', [200, 240], [650, 750], 0.15, 0.35), T('sine', [1500, 1700], [3800, 4200], 0.1, 0.3, { delay: 0.16 }), N('highpass', 4000, 6000, 0.1, 0.1, { delay: 0.16 }))],
  },
  prank_backfire: {
    cooldownMs: 300, volume: 0.8, priority: 2,
    variants: [plain(S(3, 0.08, V('i', [1300, 1500], [1700, 1900], 0.08, 0.3), 2))],
  },
  /** A banana peel slip / any slip. */
  slip: {
    cooldownMs: 120, volume: 0.9, priority: 2, pitchJitter: 1,
    variants: [word('WHOOPS!',
      T('sine', [500, 700], [2000, 2400], 0.15, 0.35),
      T('sine', [2300, 2500], [200, 260], 0.35, 0.35, { delay: 0.15, vibRate: 10, vibDepth: 0.03 }),
      T('triangle', [200, 250], [60, 70], 0.15, 0.5, { delay: 0.5, fixedPitch: true }))],
  },
  /** One hiccup (played on every hiccup auto-dash). */
  hic: {
    cooldownMs: 100, volume: 0.8, priority: 1, pitchJitter: 2,
    variants: [word('HIC!', T('sine', [500, 650], [900, 1100], 0.06, 0.4), V('i', [600, 700], [500, 550], 0.07, 0.2, { delay: 0.04 }))],
  },
  power_freeze: {
    cooldownMs: 150, volume: 0.8, priority: 3,
    variants: [plain(S(5, 0.05, T('sine', [1500, 1700], 1450, 0.3, 0.15), 3), N('highpass', 9000, 4000, 0.4, 0.15))],
  },
  power_gravity: {
    cooldownMs: 150, volume: 0.9, priority: 3,
    variants: [plain(T('sine', 80, 400, 0.7, 0.4, { vibRate: 14, vibDepth: 0.15 }), T('sawtooth', 600, 100, 0.8, 0.1, { delay: 0.05, vibRate: 10, vibDepth: 0.1 }))],
  },
  power_decoy: {
    cooldownMs: 150, volume: 0.8, priority: 3,
    variants: [plain(T('sine', 300, 800, 0.15, 0.3), T('triangle', 500, 250, 0.2, 0.3, { delay: 0.12 }), N('bandpass', 3000, 800, 0.15, 0.2))],
  },
  decoyPop: {
    cooldownMs: 80, volume: 0.8, priority: 2, pitchJitter: 2,
    variants: [word('POP!', T('sine', [600, 800], [200, 260], 0.08, 0.4), N('bandpass', [2500, 3500], [800, 1200], 0.08, 0.3))],
  },

  // -------------------------------------------------------------- hazards
  bombFuse: {
    cooldownMs: 150, volume: 0.7, priority: 1,
    variants: [plain(N('highpass', [4500, 5500], [3000, 3500], 1.5, 0.09))],
  },
  /** Bomb tick; intensity rises as the fuse burns down. */
  bombTick: {
    cooldownMs: 40, volume: 0.6, priority: 1,
    variants: [plain(T('square', [900, 1000], undefined, 0.04, 0.12, { pitchI: 7 }))],
  },
  /** Cartoon boom followed by little falling "boing" bits. */
  boom: {
    cooldownMs: 100, volume: 1.0, priority: 3, duck: 0.6, duckMs: 900,
    variants: [word('KABOOM!',
      N('lowpass', [2200, 2800], [80, 110], 0.8, 0.8),
      T('sine', [110, 130], [28, 34], 0.7, 0.9, { fixedPitch: true }),
      T('square', [60, 70], [28, 34], 0.25, 0.18, { fixedPitch: true }),
      S(4, 0.17, T('sine', [700, 800], [200, 260], 0.14, 0.2), -3, { delay: 0.6 }))],
  },
  /** Big spring BOING from the bounce pad. */
  padBoing: {
    cooldownMs: 80, volume: 1.0, priority: 2, duck: 0.3, duckMs: 500, pitchJitter: 2,
    variants: [
      word('BOOOING!',
        T('sine', [110, 140], [900, 1100], 0.7, 0.55, { vibRate: 19, vibDepth: 0.2 }),
        T('triangle', [220, 260], [1800, 2000], 0.5, 0.12)),
      word('SPROING!',
        T('sine', [130, 160], [1000, 1200], 0.6, 0.5, { vibRate: 24, vibDepth: 0.25 }),
        T('sine', [1000, 1200], [250, 300], 0.35, 0.3, { delay: 0.55, vibRate: 22, vibDepth: 0.2 })),
    ],
  },
  /** Squeaky slide when ice is dropped. */
  iceSlide: {
    cooldownMs: 150, volume: 0.7, priority: 1,
    variants: [word('SKREEE!', T('sine', [2200, 2600], [900, 1100], 0.55, 0.18, { vibRate: 55, vibDepth: 0.04 }), N('highpass', [6000, 8000], [3000, 4000], 0.5, 0.1))],
  },
  /** Spooky "woooOOOoo" when a ghost drops a hazard. */
  ghostDrop: {
    cooldownMs: 300, volume: 0.7, priority: 1, pitchJitter: 2,
    variants: [plain(
      V('u', [260, 320], [480, 560], 0.8, 0.3, { vibRate: 5, vibDepth: 0.08 }),
      V('o', [480, 540], [250, 300], 0.7, 0.25, { delay: 0.5, vibRate: 5, vibDepth: 0.08 }))],
  },
  /** A player becomes a ghost. */
  ghostAppear: {
    cooldownMs: 300, volume: 0.6, priority: 1, pitchJitter: 2,
    variants: [plain(V('u', [300, 340], [520, 600], 0.6, 0.25, { vibRate: 6, vibDepth: 0.08 }))],
  },

  // ----------------------------------------------------------- match flow
  countdown: {
    cooldownMs: 100, volume: 0.6, priority: 2,
    variants: [plain(T('square', 520, 520, 0.12, 0.16, { fixedPitch: true }))],
  },
  countdownGo: {
    cooldownMs: 100, volume: 0.7, priority: 3,
    variants: [plain(T('square', 1040, 1040, 0.3, 0.16, { fixedPitch: true }), T('sine', 520, 1040, 0.3, 0.25, { fixedPitch: true }))],
  },
  /** Goofy kazoo / toy trumpet round-win fanfare. */
  roundWin: {
    cooldownMs: 500, volume: 0.9, priority: 3, duck: 0.5, duckMs: 2000,
    variants: [plain(
      V('kazoo', NOTE(523), NOTE(523), 0.12, 0.35, { fixedPitch: true }),
      V('kazoo', NOTE(659), NOTE(659), 0.12, 0.35, { delay: 0.14, fixedPitch: true }),
      V('kazoo', NOTE(784), NOTE(784), 0.12, 0.35, { delay: 0.28, fixedPitch: true }),
      V('kazoo', NOTE(1047), NOTE(1047), 0.6, 0.4, { delay: 0.42, vibRate: 6, vibDepth: 0.03, fixedPitch: true }),
      S(4, 0.14, T('triangle', 262, 262, 0.1, 0.25, { fixedPitch: true }), 0))],
  },
  roundDraw: {
    cooldownMs: 500, volume: 0.8, priority: 3, duck: 0.4, duckMs: 1500,
    variants: [plain(
      V('kazoo', 392, 385, 0.25, 0.3, { fixedPitch: true }),
      V('kazoo', 370, 360, 0.25, 0.3, { delay: 0.3, fixedPitch: true }),
      V('kazoo', 349, 340, 0.25, 0.3, { delay: 0.6, fixedPitch: true }),
      V('kazoo', 330, 250, 0.8, 0.3, { delay: 0.9, vibRate: 6, vibDepth: 0.05, fixedPitch: true }))],
  },
  matchWin: {
    cooldownMs: 500, volume: 0.9, priority: 3, duck: 0.6, duckMs: 3000,
    variants: [plain(
      V('kazoo', NOTE(523), NOTE(523), 0.14, 0.33, { fixedPitch: true }),
      V('kazoo', NOTE(523), NOTE(523), 0.14, 0.33, { delay: 0.16, fixedPitch: true }),
      V('kazoo', NOTE(523), NOTE(523), 0.14, 0.33, { delay: 0.32, fixedPitch: true }),
      V('kazoo', NOTE(659), NOTE(659), 0.2, 0.33, { delay: 0.5, fixedPitch: true }),
      V('kazoo', NOTE(784), NOTE(784), 0.2, 0.33, { delay: 0.74, fixedPitch: true }),
      V('kazoo', NOTE(659), NOTE(659), 0.2, 0.33, { delay: 0.98, fixedPitch: true }),
      V('kazoo', NOTE(784), NOTE(784), 0.2, 0.33, { delay: 1.2, fixedPitch: true }),
      V('kazoo', NOTE(1047), NOTE(1047), 0.9, 0.4, { delay: 1.45, vibRate: 6, vibDepth: 0.03, fixedPitch: true }),
      S(6, 0.24, T('triangle', 262, 262, 0.12, 0.25, { fixedPitch: true }), 0))],
  },
  /** Royal "toot-toot" when someone takes the crown. */
  crown: {
    cooldownMs: 300, volume: 0.9, priority: 3, duck: 0.3, duckMs: 900,
    variants: [word('TOOT TOOT!',
      V('kazoo', 784, 784, 0.1, 0.4, { fixedPitch: true }),
      V('kazoo', 784, 784, 0.1, 0.4, { delay: 0.15, fixedPitch: true }),
      V('kazoo', 1047, 1047, 0.4, 0.42, { delay: 0.32, vibRate: 6, vibDepth: 0.03, fixedPitch: true }))],
  },
  /** Dramatic "dun dun DUN" for the showdown. */
  showdown: {
    cooldownMs: 1000, volume: 1.0, priority: 3, duck: 0.7, duckMs: 2200,
    variants: [plain(
      T('sawtooth', 98, 92, 0.35, 0.4, { fixedPitch: true }), T('sine', 60, 40, 0.4, 0.6, { fixedPitch: true }),
      T('sawtooth', 98, 92, 0.35, 0.4, { delay: 0.55, fixedPitch: true }), T('sine', 60, 40, 0.4, 0.6, { delay: 0.55, fixedPitch: true }),
      T('sawtooth', 73, 65, 0.9, 0.5, { delay: 1.1, fixedPitch: true }), T('sine', 55, 30, 0.9, 0.8, { delay: 1.1, fixedPitch: true }),
      N('highpass', 5000, 2000, 0.9, 0.2, { delay: 1.1 }))],
  },
  /** Pop when a player joins the lobby. */
  join: {
    cooldownMs: 80, volume: 0.7, priority: 2, pitchJitter: 3,
    variants: [word('POP!', T('sine', [400, 500], [900, 1100], 0.08, 0.35), N('bandpass', [2500, 3000], [1000, 1500], 0.05, 0.2))],
  },
  hostChange: {
    cooldownMs: 300, volume: 0.6, priority: 2,
    variants: [plain(T('sine', 660, 660, 0.12, 0.25, { fixedPitch: true }), T('sine', 880, 880, 0.2, 0.25, { delay: 0.1, fixedPitch: true }))],
  },
} satisfies Record<string, SoundDef>;

export type SoundId = keyof typeof SOUNDS;
export const SOUND_IDS = Object.keys(SOUNDS) as SoundId[];
