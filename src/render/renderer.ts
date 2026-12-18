import {
  arenaRadiusAt, BANANA_ARM_TIME, BIG_DURATION, BIG_LOW_WARNING, BOMB_FUSE, BOMB_RADIUS, HAZARD_COOLDOWN, ICE_RADIUS,
  BIG_HIT_PENALTY, PAD_RADIUS, PICKUP_RADIUS, PRANK_REVEAL_TIME, PRANK_SHUFFLE_TIME, SHRINK_WARNING_TIME,
  SHOWDOWN_BANNER_TIME, SHOWDOWN_CAM_EASE, SHOWDOWN_CAM_PADDING, SHOWDOWN_EDGE_REACH, SHOWDOWN_MAX_ZOOM,
  SHOWDOWN_VIGNETTE_HZ, SHOWDOWN_VIGNETTE_STRENGTH, GRAVITY_RANGE,
  BUG_EYES_FROM, BUMP_SPARK_PER_STRENGTH, COMIC_JUICE, COMIC_TEXT_LIFETIME, COMIC_TEXT_SIZE_MAX, COMIC_TEXT_SIZE_MIN,
} from '../sim/balance';
import { EFFECT_INFO, getPrank, PRANKS, type PrankDef, type Prop } from '../sim/pranks';
import type { Ghost, Hazard } from '../sim/ghosts';
import type { Blob, Pickup, SimEvent, World } from '../sim/world';
import { colorOf } from '../shared/colors';
import type { HazardKind, Phase } from '../shared/protocol';
import { drawBlob, INK } from './blobArt';

export const FONT = `'Trebuchet MS', 'Arial Rounded MT Bold', system-ui, sans-serif`;

/** What the renderer needs to know about a player. */
export interface PlayerView {
  id: string;
  name: string;
  color: number;
  wins: number;
  connected: boolean;
  /** Controls hint for local keyboard players (shown as a "YOU" marker), e.g. "WASD". */
  localKeys?: string;
  /** Hazard this player would drop as a ghost (if known). */
  hazard?: HazardKind;
}

export interface Scene {
  phase: Phase;
  phaseT: number;
  round: number;
  winsToWin: number;
  world: World | null;
  players: Map<string, PlayerView>;
  scoreboard: PlayerView[];
  roundWinnerId: string | null;
  championId: string | null;
  /** Silly awards for the champion screen. */
  awards?: { icon: string; title: string; playerId: string; detail: string }[];
  /** Ids wearing the match-leader crown. */
  crowns: string[];
  /** Current host's name (null if no phone is host, e.g. debug games with only bots/keyboards). */
  hostName: string | null;
  /** Is the big-screen fallback (click / Enter) the only way to continue? */
  timeScale?: number;
  /** Debug-mode help panel (host ?debug): key help plus numbered players for the knock-out shortcut. */
  debug?: { open: boolean; title: string; lines: [string, string][]; players: { n: number; name: string; color: number; out: boolean }[] };
}

interface Particle {
  x: number; y: number; vx: number; vy: number;
  life: number; max: number; size: number; color: string;
  kind: 'puff' | 'star' | 'chunk' | 'trail' | 'confetti';
  rot: number; vr: number;
}

const GOO_COLOR = '#b8f03c';
const BIG_HIT_PENALTY_LABEL = BIG_HIT_PENALTY.toFixed(1).replace(/\.0$/, '');
const PRANK_PINK = '#ff6fcf';
const EFFECT_ICON: Record<string, string> = Object.fromEntries(Object.entries(EFFECT_INFO).map(([k, v]) => [k, v.icon]));
const PLATFORM_TOP = '#5fd3c4';
const PLATFORM_TOP_2 = '#7fe6d6';
const PLATFORM_SIDE = '#2a8a86';

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private w = 0;
  private h = 0;
  private dpr = 1;
  private viewR = 400;
  /** Camera: eased view radius and center (world units). Zooms in during the showdown. */
  private camR = 400;
  private camX = 0;
  private camY = 0;
  /** 0..1 fade of the showdown vignette. */
  private vig = 0;
  /** Banners: big center ones (showdown) and small top ones ("took the crown", "is now the host"). */
  private banners: { text: string; sub?: string; color: string; t: number; max: number; big: boolean }[] = [];
  /** Current world→screen scale (for constant-size labels). */
  private scale = 1;
  private particles: Particle[] = [];
  private time = 0;
  private crumbleAcc = 0;
  private lastR = 0;
  private shakeAmt = 0;
  /** "X bumped Y off!" messages. */
  private feed: { text: string; color: string; t: number }[] = [];
  /** Screen-space confetti for round wins. */
  private confetti: Particle[] = [];
  private rings: { x: number; y: number; t: number; max: number; r: number; color: string }[] = [];
  /** Bomb fireballs (expanding filled blasts). */
  private fireballs: { x: number; y: number; t: number; max: number; r: number }[] = [];
  /** Full-screen white flash (bomb), decays. */
  private flash = 0;
  /** Small rising texts in world space ("BOOM!", "-1.5s", "HIC!"). */
  private floaters: { text: string; x: number; y: number; t: number; max: number; color: string; px: number }[] = [];
  /** Cartoon onomatopoeia ("BONK!") at impact points. */
  private comics: { text: string; x: number; y: number; t: number; max: number; px: number; rot: number; color: string }[] = [];
  /** Prank slot-machine popups, newest first. */
  private popups: { t: number; def: PrankDef; name: string; color: string; line: string }[] = [];

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  private resize() {
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
  }

  /** Feed sim events for particles. */
  onEvents(events: SimEvent[], world: World | null, players: Map<string, PlayerView>) {
    for (const e of events) {
      if (e.type === 'bump') {
        if (e.hard) this.shake(Math.min(10, e.strength / 90));
        const n = (e.hard ? 14 : 5) + (COMIC_JUICE ? Math.round(e.strength / BUMP_SPARK_PER_STRENGTH) : 0);
        for (let i = 0; i < n; i++) this.spawn(e.x, e.y, e.hard ? 'star' : 'puff', e.hard ? '#fff27a' : '#ffffff', 60 + Math.random() * (e.hard ? 320 : 120));
      } else if (e.type === 'dash') {
        const p = players.get(e.id);
        for (let i = 0; i < 6 + e.charge * 10; i++) {
          const pt = this.spawn(e.x - e.dx * 20, e.y - e.dy * 20, 'puff', p ? colorOf(p.color) : '#fff', 40 + Math.random() * 120);
          pt.vx -= e.dx * 150;
          pt.vy -= e.dy * 150;
        }
      } else if (e.type === 'eat') {
        for (let i = 0; i < 10; i++) this.spawn(e.x, e.y, 'puff', GOO_COLOR, 60 + Math.random() * 140);
        this.rings.push({ x: e.x, y: e.y, t: 0, max: 0.4, r: 90, color: GOO_COLOR });
        const blob = world?.blobs.find((b) => b.id === e.id);
        if (blob) this.floater(e.refill ? 'BIG REFILL!' : 'BIG!', blob.x, blob.y - blob.radius * 1.6, GOO_COLOR, 26);
      } else if (e.type === 'bigHit') {
        for (let i = 0; i < 8; i++) this.spawn(e.x, e.y, 'puff', GOO_COLOR, 120 + Math.random() * 200);
        this.floater(`-${BIG_HIT_PENALTY_LABEL}s`, e.x, e.y - 30, '#ff8a9a', 24);
      } else if (e.type === 'bigEnd') {
        // The squishy shrink + a little pop.
        this.shake(3);
        this.rings.push({ x: e.x, y: e.y, t: 0, max: 0.35, r: 100, color: '#ffffff' });
        for (let i = 0; i < 14; i++) this.spawn(e.x, e.y, i % 2 ? 'star' : 'puff', i % 2 ? '#fff27a' : GOO_COLOR, 80 + Math.random() * 260);
      } else if (e.type === 'showdown') {
        this.shake(11);
        this.flash = Math.max(this.flash, 0.22);
        const names = e.ids.map((id) => players.get(id)?.name).filter(Boolean);
        this.banners.push({
          text: 'SHOWDOWN!', color: '#ff4d5e', t: 0, max: SHOWDOWN_BANNER_TIME, big: true,
          sub: names.length === 2 ? `${names[0]}  vs  ${names[1]}` : 'Final blobs!',
        });
      } else if (e.type === 'power') {
        this.onPower(e, world);
      } else if (e.type === 'decoyPop') {
        for (let i = 0; i < 12; i++) this.spawn(e.x, e.y, i % 3 ? 'puff' : 'star', i % 3 ? '#ffffff' : '#fff27a', 80 + Math.random() * 220);
        this.rings.push({ x: e.x, y: e.y, t: 0, max: 0.3, r: 80, color: '#ffffff' });
        this.floater('poof!', e.x, e.y - 40, '#fff8e7', 22, 0.8);
      } else if (e.type === 'spawn') {
        for (let i = 0; i < 8; i++) this.spawn(e.x, e.y, 'star', e.kind === 'gift' ? '#ffd1f0' : '#e6ff9a', 40 + Math.random() * 120);
        this.rings.push({ x: e.x, y: e.y, t: 0, max: 0.5, r: 70, color: e.kind === 'gift' ? '#ff6fcf' : GOO_COLOR });
      } else if (e.type === 'prank') {
        this.onPrank(e, world, players);
      } else if (e.type === 'slip') {
        this.shake(4);
        for (let i = 0; i < 10; i++) this.spawn(e.x, e.y, 'star', '#ffe14d', 80 + Math.random() * 240);
        this.floater('WHOOPS!', e.x, e.y - 40, '#ffe14d', 26);
      } else if (e.type === 'hiccup') {
        for (let i = 0; i < 5; i++) this.spawn(e.x, e.y, 'puff', '#ffb3d9', 40 + Math.random() * 100);
        this.floater('HIC!', e.x, e.y - 45, '#ff9ed1', 22, 0.7);
      } else if (e.type === 'out' && e.reason === 'debug') {
        const blob = world?.blobs.find((b) => b.id === e.id);
        const p = players.get(e.id);
        if (blob) for (let i = 0; i < 16; i++) this.spawn(blob.x, blob.y, 'puff', p ? colorOf(p.color) : '#fff', 80 + Math.random() * 200);
        if (p) {
          this.feed.push({ text: `🛠 ${p.name} was knocked out (debug)`, color: '#fff8e7', t: 0 });
          if (this.feed.length > 4) this.feed.shift();
        }
      } else if (e.type === 'boom') {
        // Big, unmissable blast: screen flash, fireball, shockwave, sparks + smoke, hard shake.
        this.shake(22);
        this.flash = 0.6;
        this.fireballs.push({ x: e.x, y: e.y, t: 0, max: 0.55, r: BOMB_RADIUS * 1.15 });
        this.rings.push({ x: e.x, y: e.y, t: 0, max: 0.5, r: BOMB_RADIUS * 1.3, color: '#ffcf3f' });
        this.rings.push({ x: e.x, y: e.y, t: 0, max: 0.35, r: BOMB_RADIUS * 0.8, color: '#ffffff' });
        for (let i = 0; i < 44; i++) {
          const kind = i % 3 === 0 ? 'star' : 'puff';
          const col = i % 4 === 0 ? '#fff27a' : i % 4 === 1 ? '#ff8c2a' : i % 4 === 2 ? '#ff4d5e' : '#6b6478';
          this.spawn(e.x, e.y, kind, col, 120 + Math.random() * 520);
        }
        this.floater('💥 BOOM!', e.x, e.y - BOMB_RADIUS * 0.5, '#fff27a', 38, 1.0);
      } else if (e.type === 'bounce') {
        this.rings.push({ x: e.x, y: e.y, t: 0, max: 0.3, r: PAD_RADIUS * 2.2, color: '#ff6fcf' });
      } else if (e.type === 'hazardDrop') {
        for (let i = 0; i < 8; i++) this.spawn(e.x, e.y, 'puff', '#e9e4ff', 60 + Math.random() * 100);
      } else if (e.type === 'fall') {
        this.shake(5);
        const victim = players.get(e.id);
        const by = e.by ? players.get(e.by) : undefined;
        if (victim) {
          const ghostKo = by && world?.ghosts.some((g) => g.id === by.id);
          const text = by
            ? ghostKo ? `👻 ${by.name} haunted ${victim.name} off!` : `💥 ${by.name} bumped ${victim.name} off!`
            : `🪂 ${victim.name} ${['slipped off', 'took a dive', 'fell off', 'went for a swim'][Math.floor(Math.random() * 4)]}!`;
          this.feed.push({ text, color: colorOf((by ?? victim).color), t: 0 });
          if (this.feed.length > 4) this.feed.shift();
        }
        const blob = world?.blobs.find((b) => b.id === e.id);
        const p = players.get(e.id);
        for (let i = 0; i < 12; i++) this.spawn(e.x, e.y, 'puff', p ? colorOf(p.color) : '#fff', 80 + Math.random() * 160, blob?.radius);
      }
    }
  }

  /** A chunky comic-book word at a world position. `intensity` 0..1 scales its size. */
  comic(text: string, x: number, y: number, intensity: number) {
    if (!COMIC_JUICE) return;
    const color = /BOING|SPROING|BLOOP|BLORP|WHEEE|ZOOM/.test(text) ? '#8ef06a'
      : /SPLAT|SQUISH|PLOP|GLUP|SLURP|PFFFT|PBBBT/.test(text) ? '#ff8ad8'
      : /KABOOM|WHAM|SMACK/.test(text) ? '#ff7a45'
      : /OOF|OW|UGH|HIC/.test(text) ? '#9be7ff'
      : '#ffe14d';
    this.comics.push({
      text, x: x + (Math.random() - 0.5) * 30, y: y - 20, t: 0, max: COMIC_TEXT_LIFETIME,
      px: COMIC_TEXT_SIZE_MIN + (COMIC_TEXT_SIZE_MAX - COMIC_TEXT_SIZE_MIN) * Math.max(0, Math.min(1, intensity)),
      rot: (Math.random() - 0.5) * 0.5, color,
    });
    if (this.comics.length > 4) this.comics.shift();
  }

  private floater(text: string, x: number, y: number, color: string, px = 24, max = 1.1) {
    this.floaters.push({ text, x, y, t: 0, max, color, px });
    if (this.floaters.length > 20) this.floaters.shift();
  }

  /** A secret power-up was used: now everyone gets to see what it was. */
  private onPower(e: Extract<SimEvent, { type: 'power' }>, world: World | null) {
    const label = e.power === 'freeze' ? '❄️ FREEZE!' : e.power === 'gravity' ? '🌀 GRAVITY PULL!' : '🎭 DECOY!';
    const color = e.power === 'freeze' ? '#9be7ff' : e.power === 'gravity' ? '#c9a0ff' : '#ffd1f0';
    this.floater(label, e.x, e.y - 70, color, 34, 1.6);
    this.shake(6);
    if (e.power === 'freeze') {
      this.rings.push({ x: e.x, y: e.y, t: 0, max: 0.7, r: 900, color: '#9be7ff' });
      this.rings.push({ x: e.x, y: e.y, t: 0, max: 0.45, r: 500, color: '#ffffff' });
      this.flash = Math.max(this.flash, 0.18);
      for (const b of world?.blobs ?? []) {
        if (b.status !== 'alive' || Math.hypot(b.x - e.x, b.y - e.y) < 1) continue;
        for (let i = 0; i < 10; i++) this.spawn(b.x, b.y, 'star', i % 2 ? '#d9f6ff' : '#9be7ff', 60 + Math.random() * 200);
      }
    } else if (e.power === 'gravity') {
      this.rings.push({ x: e.x, y: e.y, t: 0, max: 0.6, r: GRAVITY_RANGE, color: '#b07cff' });
      for (let i = 0; i < 16; i++) this.spawn(e.x, e.y, 'star', i % 2 ? '#e0ccff' : '#b07cff', 100 + Math.random() * 240);
    } else {
      this.rings.push({ x: e.x, y: e.y, t: 0, max: 0.4, r: 110, color: '#ffd1f0' });
      for (let i = 0; i < 16; i++) this.spawn(e.x, e.y, i % 2 ? 'puff' : 'star', i % 2 ? '#ffffff' : '#ffd1f0', 80 + Math.random() * 220);
    }
  }

  /** A prank was triggered: start the slot-machine popup and puff at everyone involved. */
  private onPrank(e: Extract<SimEvent, { type: 'prank' }>, world: World | null, players: Map<string, PlayerView>) {
    const def = getPrank(e.prank);
    const c = players.get(e.collector);
    if (!c) return;
    const names = e.targets.map((id) => players.get(id)?.name ?? '?');
    let line: string;
    if (def.id === 'swap') line = `${c.name} ⇄ ${names[0]}`;
    else if (def.id === 'banana') line = `${c.name} dropped a banana for ${names[0]}!`;
    else if (def.id === 'stink') line = `${c.name} is leaving a stink trail!`;
    else if (def.id === 'backfire') line = `${c.name} went tiny & zippy!`;
    else if (def.target === 'allOpponents') line = `${c.name} pranked EVERYONE ELSE!`;
    else line = `${c.name} pranked ${names.join(' & ')}!`;
    this.popups.unshift({ t: 0, def, name: c.name, color: colorOf(c.color), line });
    if (this.popups.length > 3) this.popups.pop();
    this.shake(5);
    this.rings.push({ x: e.x, y: e.y, t: 0, max: 0.45, r: 110, color: PRANK_PINK });
    for (const id of [e.collector, ...e.targets]) {
      const b = world?.blobs.find((x) => x.id === id);
      const pv = players.get(id);
      if (b) for (let i = 0; i < 10; i++) this.spawn(b.x, b.y, i % 2 ? 'star' : 'puff', i % 2 ? '#fff27a' : pv ? colorOf(pv.color) : '#fff', 80 + Math.random() * 220);
    }
  }

  shake(amount: number) {
    this.shakeAmt = Math.min(22, Math.max(this.shakeAmt, amount));
  }

  /** Confetti burst across the whole screen (round/match win). */
  celebrate(colors: string[]) {
    for (let i = 0; i < 140; i++) {
      this.confetti.push({
        x: Math.random() * this.w, y: -20 - Math.random() * this.h * 0.5,
        vx: (Math.random() - 0.5) * 120, vy: 120 + Math.random() * 220,
        life: 0, max: 3 + Math.random() * 2, size: 6 + Math.random() * 6,
        color: colors[i % colors.length], kind: 'confetti', rot: Math.random() * 6, vr: (Math.random() - 0.5) * 10,
      });
    }
  }

  /** Clear transient effects (new round). */
  resetEffects() {
    this.particles = [];
    this.rings = [];
    this.fireballs = [];
    this.floaters = [];
    this.comics = [];
    this.popups = [];
    this.flash = 0;
    this.feed = [];
  }

  private spawn(x: number, y: number, kind: Particle['kind'], color: string, speed: number, size = 0): Particle {
    const a = Math.random() * Math.PI * 2;
    const p: Particle = {
      x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed,
      life: 0, max: kind === 'chunk' ? 1.2 : 0.45 + Math.random() * 0.4,
      size: size ? size * 0.3 : kind === 'star' ? 7 + Math.random() * 6 : 5 + Math.random() * 8,
      color, kind, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 12,
    };
    this.particles.push(p);
    return p;
  }

  render(scene: Scene, dt: number) {
    this.time += dt;
    const { ctx } = this;
    const w = scene.world;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.drawBackground();

    if (w) {
      // Camera follows the arena size so the action stays big on screen.
      const target = Math.max(w.arenaR * 1.15 + 40, 280);
      const fresh = scene.phase === 'countdown' && scene.phaseT > 2.6;
      if (fresh) {
        this.viewR = target;
        this.camR = target;
        this.camX = this.camY = 0;
      }
      this.viewR += (target - this.viewR) * Math.min(1, dt * 1.5);
      // Showdown: ease toward the midpoint of the final blobs, zoomed to frame them (clamped).
      let fx = 0;
      let fy = 0;
      let fr = this.viewR;
      const focus = scene.phase === 'playing' ? this.showdownFocus(w) : null;
      if (focus) {
        fx = focus.x;
        fy = focus.y;
        fr = Math.min(this.viewR, Math.max(this.viewR / SHOWDOWN_MAX_ZOOM, focus.view));
      }
      const k = Math.min(1, dt * SHOWDOWN_CAM_EASE);
      this.camR += (fr - this.camR) * k;
      this.camX += (fx - this.camX) * k;
      this.camY += (fy - this.camY) * k;
      const scale = (Math.min(this.w, this.h * 1.05) / (2 * this.camR)) * 0.94;
      this.scale = scale;
      ctx.save();
      this.shakeAmt *= Math.exp(-dt * 9);
      const sx = (Math.random() - 0.5) * this.shakeAmt * 2;
      const sy = (Math.random() - 0.5) * this.shakeAmt * 2;
      ctx.translate(this.w / 2 + sx, this.h / 2 + this.h * 0.03 + sy);
      ctx.scale(scale, scale);
      ctx.translate(-this.camX, -this.camY);
      this.drawWorld(scene, w, dt);
      ctx.restore();
    }

    this.drawVignette(dt, !!w && scene.phase === 'playing' && w.showdown);
    if (this.flash > 0.01) {
      this.ctx.fillStyle = `rgba(255,250,220,${this.flash})`;
      this.ctx.fillRect(0, 0, this.w, this.h);
      this.flash *= Math.exp(-dt * 7);
    }
    this.drawHud(scene);
    if (scene.phase === 'playing') this.drawPrankPopups(dt);
    this.drawBanners(dt);
    if (scene.phase === 'countdown') this.drawCountdown(scene);
    if (scene.phase === 'playing' && w && w.t < 0.8) this.drawBigText('BUMP!', 1 - w.t / 0.8, '#ffcf3f');
    if (scene.phase === 'roundOver') this.drawRoundOver(scene);
    if (scene.phase === 'matchOver') this.drawMatchOver(scene);
    this.drawConfetti(dt);
    if (scene.debug) this.drawDebug(scene.debug);
  }

  /**
   * Where the showdown camera should look: the midpoint of the two blobs, and a view radius that keeps
   * both blobs (plus padding) and the nearby platform edge on screen. Null when there is no showdown.
   */
  private showdownFocus(w: World): { x: number; y: number; view: number } | null {
    if (!w.showdown) return null;
    const bs = w.blobs.filter((b) => b.status === 'alive' || (b.status === 'falling' && w.showdownIds.includes(b.id)));
    if (!bs.length) return null;
    let mx = 0;
    let my = 0;
    for (const b of bs) {
      mx += b.x;
      my += b.y;
    }
    mx /= bs.length;
    my /= bs.length;
    let hx = 0;
    let hy = 0;
    for (const b of bs) {
      hx = Math.max(hx, Math.abs(b.x - mx) + b.radius + SHOWDOWN_CAM_PADDING);
      hy = Math.max(hy, Math.abs(b.y - my) + b.radius + SHOWDOWN_CAM_PADDING);
    }
    // keep the closest bit of platform edge in view too
    const md = Math.hypot(mx, my) || 1;
    if (w.arenaR - md < SHOWDOWN_EDGE_REACH) {
      hx = Math.max(hx, Math.abs((mx / md) * w.arenaR - mx) + 40);
      hy = Math.max(hy, Math.abs((my / md) * w.arenaR - my) + 40);
    }
    const sReq = Math.min(this.w / (2 * hx), (this.h * 0.86) / (2 * hy));
    return { x: mx, y: my, view: (Math.min(this.w, this.h * 1.05) * 0.94) / (2 * sReq) };
  }

  /** Pulsing red vignette around the screen edges during the showdown. */
  private drawVignette(dt: number, on: boolean) {
    this.vig += ((on ? 1 : 0) - this.vig) * Math.min(1, dt * 4);
    if (this.vig < 0.01) return;
    const { ctx } = this;
    const pulse = 0.65 + 0.35 * Math.sin(this.time * Math.PI * 2 * SHOWDOWN_VIGNETTE_HZ);
    const inner = Math.min(this.w, this.h) * 0.42;
    const outer = Math.hypot(this.w, this.h) / 2;
    const g = ctx.createRadialGradient(this.w / 2, this.h / 2, inner, this.w / 2, this.h / 2, outer);
    g.addColorStop(0, 'rgba(255,40,60,0)');
    g.addColorStop(1, `rgba(255,40,60,${SHOWDOWN_VIGNETTE_STRENGTH * pulse * this.vig})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.w, this.h);
  }

  /** Quick announcement banner at the top ("X took the crown!", "Y is now the host!"). */
  announce(text: string, color = '#ffcf3f') {
    this.banners = this.banners.filter((b) => b.big || b.text !== text);
    this.banners.push({ text, color, t: 0, max: 2.6, big: false });
    if (this.banners.length > 4) this.banners.shift();
  }

  private drawBanners(dt: number) {
    const { ctx } = this;
    for (const b of this.banners) b.t += dt;
    this.banners = this.banners.filter((b) => b.t < b.max);
    const u = Math.max(0.7, Math.min(1.5, this.h / 720));
    let row = 0;
    for (const b of this.banners) {
      const kIn = Math.min(1, b.t / 0.22);
      const pop = 1 + 1.2 * Math.pow(kIn - 1, 3) + 0.8 * Math.pow(kIn - 1, 2);
      const alpha = Math.min(1, (b.max - b.t) / 0.4) * Math.min(1, b.t / 0.08);
      ctx.save();
      ctx.globalAlpha = Math.max(0, alpha);
      if (b.big) {
        ctx.translate(this.w / 2, this.h * 0.4);
        ctx.rotate(-0.04);
        ctx.scale(pop * (1 + Math.max(0, 0.15 - b.t * 0.3)), pop);
        this.text(b.text, 0, 0, 128 * u, b.color, 'center', 14 * u);
        if (b.sub) this.text(b.sub, 0, 60 * u, 34 * u, '#fff8e7', 'center', 8 * u);
      } else {
        const y = this.h * 0.17 + row++ * 52 * u;
        ctx.translate(this.w / 2, y);
        ctx.scale(pop, pop);
        ctx.font = `900 ${34 * u}px ${FONT}`;
        const tw = ctx.measureText(b.text).width;
        ctx.fillStyle = 'rgba(26,16,38,0.78)';
        ctx.beginPath();
        ctx.roundRect(-tw / 2 - 26 * u, -30 * u, tw + 52 * u, 50 * u, 18 * u);
        ctx.fill();
        ctx.strokeStyle = b.color;
        ctx.lineWidth = 3;
        ctx.stroke();
        this.text(b.text, 0, 8 * u, 34 * u, b.color, 'center', 6 * u);
      }
      ctx.restore();
    }
  }

  /** A short "how to play" card under the scoreboard. */
  private drawRules(x: number, y: number, width: number) {
    const { ctx } = this;
    const rules: [string, string][] = [
      ['💥', 'Bump rivals off the edge'],
      ['⚡', 'Hold, then release to DASH'],
      ['🟢', 'Goo makes you BIG'],
      ['🎁', 'Gift box = random prank'],
      ['✨', 'Tap your secret power-up'],
      ['👻', 'Knocked out? Haunt them!'],
    ];
    const pad = 12;
    const titleH = 34;
    const rowH = 25;
    const hgt = titleH + rules.length * rowH + pad;
    if (y + hgt > this.h - 70) return; // not enough room on a short screen
    ctx.save();
    const g = ctx.createLinearGradient(0, y, 0, y + hgt);
    g.addColorStop(0, 'rgba(70,40,120,0.82)');
    g.addColorStop(1, 'rgba(26,16,38,0.82)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.roundRect(x, y, width, hgt, 16);
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255,207,63,0.55)';
    ctx.stroke();
    // title with a little underline
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.font = `900 16px ${FONT}`;
    ctx.lineJoin = 'round';
    ctx.lineWidth = 4;
    ctx.strokeStyle = INK;
    ctx.strokeText('HOW TO PLAY', x + width / 2, y + 19);
    ctx.fillStyle = '#ffcf3f';
    ctx.fillText('HOW TO PLAY', x + width / 2, y + 19);
    ctx.strokeStyle = 'rgba(255,207,63,0.35)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x + 24, y + titleH - 3);
    ctx.lineTo(x + width - 24, y + titleH - 3);
    ctx.stroke();
    rules.forEach(([icon, text], i) => {
      const ry = y + titleH + i * rowH + rowH / 2 + 1;
      ctx.textAlign = 'center';
      ctx.font = `16px ${FONT}`;
      ctx.fillStyle = '#fff';
      ctx.fillText(icon, x + 24, ry);
      ctx.textAlign = 'left';
      ctx.font = `bold 14.5px ${FONT}`;
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(26,16,38,0.9)';
      ctx.strokeText(text, x + 44, ry);
      ctx.fillStyle = '#fff8e7';
      ctx.fillText(text, x + 44, ry);
    });
    ctx.restore();
    ctx.textBaseline = 'alphabetic';
  }

  /** Debug-mode key help: a small pill that opens into a tidy panel with the ` key. */
  private drawDebug(d: NonNullable<Scene['debug']>) {
    const { ctx } = this;
    const u = Math.max(1, Math.min(1.35, this.h / 800));
    ctx.save();
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    if (!d.open) {
      const label = '🛠  Debug keys  ·  press `';
      ctx.font = `bold ${13 * u}px ${FONT}`;
      const w = ctx.measureText(label).width + 24 * u;
      ctx.fillStyle = 'rgba(26,16,38,0.6)';
      ctx.beginPath();
      ctx.roundRect(12, this.h - 70 * u, w, 28 * u, 14 * u);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,248,231,0.85)';
      ctx.fillText(label, 24, this.h - 56 * u);
      ctx.restore();
      return;
    }
    const rowH = 24 * u;
    const width = 500 * u;
    const hgt = 40 * u + d.lines.length * rowH + 38 * u;
    const x0 = 12;
    const y0 = this.h - hgt - 48 * u;
    const g = ctx.createLinearGradient(0, y0, 0, y0 + hgt);
    g.addColorStop(0, 'rgba(70,40,120,0.9)');
    g.addColorStop(1, 'rgba(26,16,38,0.9)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.roundRect(x0, y0, width, hgt, 16 * u);
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(176,124,255,0.7)';
    ctx.stroke();
    ctx.font = `900 ${14 * u}px ${FONT}`;
    ctx.fillStyle = '#c9a0ff';
    ctx.fillText(d.title, x0 + 16 * u, y0 + 20 * u);
    d.lines.forEach(([key, text], i) => {
      const ry = y0 + 44 * u + i * rowH;
      ctx.font = `900 ${12 * u}px ${FONT}`;
      const kw = Math.max(34 * u, ctx.measureText(key).width + 14 * u);
      ctx.fillStyle = '#ffcf3f';
      ctx.beginPath();
      ctx.roundRect(x0 + 14 * u, ry - 10 * u, kw, 20 * u, 7 * u);
      ctx.fill();
      ctx.fillStyle = INK;
      ctx.textAlign = 'center';
      ctx.fillText(key, x0 + 14 * u + kw / 2, ry + 1);
      ctx.textAlign = 'left';
      ctx.font = `bold ${13 * u}px ${FONT}`;
      ctx.fillStyle = '#fff8e7';
      ctx.fillText(text, x0 + 14 * u + 94 * u, ry + 1);
    });
    // numbered players = the knock-out / win keys
    let px = x0 + 16 * u;
    const py = y0 + hgt - 16 * u;
    ctx.font = `900 ${13 * u}px ${FONT}`;
    for (const p of d.players) {
      const label = `${p.n === 10 ? 0 : p.n} ${p.name}${p.out ? ' 👻' : ''}`;
      ctx.fillStyle = p.out ? 'rgba(255,255,255,0.4)' : colorOf(p.color);
      ctx.fillText(label, px, py);
      px += ctx.measureText(label).width + 14 * u;
    }
    ctx.restore();
  }

  private drawConfetti(dt: number) {
    const { ctx } = this;
    for (const c of this.confetti) {
      c.life += dt;
      c.x += (c.vx + Math.sin(c.life * 3 + c.rot) * 60) * dt;
      c.y += c.vy * dt;
      c.rot += c.vr * dt;
    }
    this.confetti = this.confetti.filter((c) => c.life < c.max && c.y < this.h + 30);
    for (const c of this.confetti) {
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.rotate(c.rot);
      ctx.scale(1, Math.cos(c.life * 8 + c.rot));
      ctx.fillStyle = c.color;
      ctx.fillRect(-c.size / 2, -c.size / 3, c.size, (c.size * 2) / 3);
      ctx.restore();
    }
  }

  private drawFeed(dt: number) {
    for (const f of this.feed) f.t += dt;
    this.feed = this.feed.filter((f) => f.t < 4);
    this.feed.forEach((f, i) => {
      const a = Math.min(1, f.t * 5, (4 - f.t) * 2);
      const slide = Math.max(0, 1 - f.t * 6) * -200;
      this.ctx.globalAlpha = a;
      this.text(f.text, 22 + slide, 116 + i * 30, 20, f.color, 'left', 5);
      this.ctx.globalAlpha = 1;
    });
  }

  private drawBackground() {
    const { ctx } = this;
    const g = ctx.createRadialGradient(this.w / 2, this.h / 2, 50, this.w / 2, this.h / 2, Math.max(this.w, this.h) * 0.75);
    g.addColorStop(0, '#3d2766');
    g.addColorStop(1, '#170d2b');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.w, this.h);
    // drifting bubbles in the void
    ctx.fillStyle = 'rgba(255,255,255,0.05)';
    for (let i = 0; i < 24; i++) {
      const sx = ((i * 137.5) % 100) / 100;
      const sp = 0.02 + (i % 5) * 0.008;
      const sy = 1 - ((this.time * sp + (i * 0.618) % 1) % 1);
      ctx.beginPath();
      ctx.arc(sx * this.w, sy * this.h * 1.1 - this.h * 0.05, 4 + (i % 4) * 5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawWorld(scene: Scene, w: World, dt: number) {
    const { ctx } = this;
    const R = w.arenaR;
    const time = this.time;

    // Falling blobs on the far side go behind the platform.
    const behind = w.blobs.filter((b) => b.status === 'falling' && b.y < 0);
    for (const b of behind) this.drawBlobOf(scene, b);

    // ---- platform
    const thick = 28;
    if (R > 1) {
      ctx.fillStyle = PLATFORM_SIDE;
      ctx.strokeStyle = INK;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(0, thick, R, 0, Math.PI);
      ctx.lineTo(-R, 0);
      ctx.arc(0, 0, R, Math.PI, 0, true);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // goo drips on the side
      ctx.fillStyle = '#237572';
      for (let i = 0; i < 9; i++) {
        const a = Math.PI * (0.1 + 0.8 * (i / 8));
        const dx = Math.cos(a) * R;
        const dy = Math.sin(a) * R + thick * 0.5;
        const len = 8 + ((i * 7) % 5) * 4 + Math.sin(time * 2 + i) * 3;
        ctx.beginPath();
        ctx.ellipse(dx, dy + len * 0.5, 5, len, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // top
      ctx.beginPath();
      ctx.arc(0, 0, R, 0, Math.PI * 2);
      ctx.fillStyle = PLATFORM_TOP;
      ctx.fill();
      // concentric candy rings
      ctx.save();
      ctx.clip();
      ctx.strokeStyle = PLATFORM_TOP_2;
      ctx.lineWidth = 18;
      for (let rr = 40; rr < w.plan.startRadius; rr += 70) {
        ctx.beginPath();
        ctx.arc(0, 0, rr, 0, Math.PI * 2);
        ctx.stroke();
      }
      // crumble warning band: everything outside the radius it will have in a few seconds
      const rNext = arenaRadiusAt(w.plan, w.shrinkT + SHRINK_WARNING_TIME * w.shrinkMult);
      if (rNext < R - 0.5 && scene.phase === 'playing') {
        const flash = 0.45 + 0.35 * Math.sin(time * 14);
        ctx.beginPath();
        ctx.arc(0, 0, R, 0, Math.PI * 2);
        ctx.arc(0, 0, Math.max(0, rNext), 0, Math.PI * 2, true);
        ctx.fillStyle = `rgba(255,70,90,${flash})`;
        ctx.fill();
        // cracks
        ctx.strokeStyle = 'rgba(26,16,38,0.6)';
        ctx.lineWidth = 3;
        const cracks = Math.ceil(R / 14);
        for (let i = 0; i < cracks; i++) {
          const a = (i / cracks) * Math.PI * 2 + 0.3;
          ctx.beginPath();
          ctx.moveTo(Math.cos(a) * R, Math.sin(a) * R);
          const mid = (R + rNext) / 2;
          ctx.lineTo(Math.cos(a + 0.03) * mid, Math.sin(a + 0.03) * mid);
          ctx.lineTo(Math.cos(a - 0.01) * rNext, Math.sin(a - 0.01) * rNext);
          ctx.stroke();
        }
      }
      ctx.restore();
      ctx.beginPath();
      ctx.arc(0, 0, R, 0, Math.PI * 2);
      ctx.strokeStyle = INK;
      ctx.lineWidth = 6;
      ctx.stroke();

      // crumbling chunks falling off the shrinking edge
      if (this.lastR > R) {
        this.crumbleAcc += (this.lastR - R) * R * 0.02;
        while (this.crumbleAcc > 1) {
          this.crumbleAcc -= 1;
          const a = Math.random() * Math.PI * 2;
          const p = this.spawn(Math.cos(a) * R, Math.sin(a) * R, 'chunk', Math.random() < 0.5 ? PLATFORM_TOP : PLATFORM_SIDE, 30);
          p.vx = Math.cos(a) * 40;
          p.vy = Math.sin(a) * 40 - 60;
        }
      }
    }
    this.lastR = R;

    // ---- ground hazards, goo, bombs
    for (const h of w.hazards) if (h.kind === 'ice') this.drawIce(h);
    for (const h of w.hazards) if (h.kind === 'bounce') this.drawPad(h);
    for (const pr of w.props) if (pr.kind === 'stink') this.drawStink(pr);
    for (const pr of w.props) if (pr.kind === 'banana') this.drawBanana(pr);
    for (const pk of w.pickups) this.drawPickup(pk);
    for (const h of w.hazards) if (h.kind === 'bomb') this.drawBomb(h);

    // ---- particles (under blobs: puffs)
    this.updateParticles(dt);
    this.drawParticles(false);

    // ---- blobs, sorted by y for overlap
    const front = w.blobs.filter((b) => b.status === 'alive' || (b.status === 'falling' && b.y >= 0));
    front.sort((a, b) => a.y - b.y);
    // gravity fields sit under the blobs
    for (const b of w.blobs) if (b.status === 'alive' && b.effects.some((e) => e.id === 'gravity')) this.drawGravityField(w, b);
    const bodies = [...front, ...w.decoys].sort((a, b) => a.y - b.y);
    for (const b of bodies) {
      const decoy = w.decoys.includes(b as never);
      this.drawBlobOf(scene, b, decoy ? 2.3 : 0);
      if (b.status === 'alive' && b.effects.some((e) => e.id === 'freeze')) this.drawFrozen(b);
    }
    for (const b of bodies) if (b.status === 'alive') this.drawNameTag(scene, b, w.decoys.includes(b as never));

    this.drawParticles(true);

    // shockwaves
    for (const r of this.rings) r.t += dt;
    this.rings = this.rings.filter((r) => r.t < r.max);
    for (const r of this.rings) {
      const k = r.t / r.max;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r * (0.3 + 0.7 * k), 0, Math.PI * 2);
      ctx.strokeStyle = r.color;
      ctx.globalAlpha = 1 - k;
      ctx.lineWidth = 14 * (1 - k) + 2;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    for (const f of this.fireballs) f.t += dt;
    this.fireballs = this.fireballs.filter((f) => f.t < f.max);
    for (const f of this.fireballs) {
      const k = f.t / f.max;
      const rr = f.r * (0.25 + 0.75 * Math.sqrt(k));
      const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, rr);
      g.addColorStop(0, `rgba(255,255,230,${1 - k})`);
      g.addColorStop(0.35, `rgba(255,207,63,${0.95 * (1 - k)})`);
      g.addColorStop(0.7, `rgba(255,110,40,${0.8 * (1 - k)})`);
      g.addColorStop(1, 'rgba(255,60,40,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(f.x, f.y, rr, 0, Math.PI * 2);
      ctx.fill();
    }

    // little rising texts (constant on-screen size)
    for (const f of this.floaters) f.t += dt;
    this.floaters = this.floaters.filter((f) => f.t < f.max);
    for (const f of this.floaters) {
      const k = f.t / f.max;
      const px = (f.px * (1 + 0.35 * Math.max(0, 1 - k * 6))) / this.scale;
      ctx.globalAlpha = Math.min(1, (1 - k) * 2.5);
      ctx.font = `900 ${px}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.lineJoin = 'round';
      ctx.lineWidth = px * 0.25;
      ctx.strokeStyle = INK;
      const y = f.y - k * 60 / this.scale;
      ctx.strokeText(f.text, f.x, y);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, y);
      ctx.globalAlpha = 1;
    }

    // comic words: chunky, pop in with an overshoot, drift up and fade
    for (const c of this.comics) c.t += dt;
    this.comics = this.comics.filter((c) => c.t < c.max);
    for (const c of this.comics) {
      const k = c.t / c.max;
      const kin = Math.min(1, c.t / 0.12);
      const pop = 1 + 1.7 * Math.pow(kin - 1, 3) + 1.1 * Math.pow(kin - 1, 2); // overshoot
      const px = c.px / this.scale;
      ctx.save();
      ctx.translate(c.x, c.y - k * 50 / this.scale);
      ctx.rotate(c.rot);
      ctx.scale(pop * (1 + 0.1 * (1 - k)), pop * (1 + 0.1 * (1 - k)));
      ctx.globalAlpha = 0.9 * Math.min(1, (1 - k) * 3);
      ctx.font = `900 italic ${px}px Impact, 'Arial Black', ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.lineWidth = px * 0.26;
      ctx.strokeStyle = INK;
      ctx.strokeText(c.text, 0, 0);
      ctx.lineWidth = px * 0.08;
      ctx.strokeStyle = '#fff';
      ctx.strokeText(c.text, 0, 0);
      ctx.fillStyle = c.color;
      ctx.fillText(c.text, 0, 0);
      ctx.restore();
    }
    ctx.textBaseline = 'alphabetic';

    // ghosts float above everything
    if (scene.phase === 'playing' || scene.phase === 'countdown') for (const g of w.ghosts) this.drawGhost(scene, g);
  }

  private drawIce(h: Hazard) {
    const { ctx } = this;
    const fade = Math.min(1, h.age / 0.3, h.timer / 1.5);
    ctx.save();
    ctx.globalAlpha = fade;
    ctx.translate(h.x, h.y);
    ctx.beginPath();
    const N = 18;
    for (let i = 0; i <= N; i++) {
      const a = (i / N) * Math.PI * 2;
      const k = 1 + 0.07 * Math.sin(a * 4 + h.id) + 0.04 * Math.sin(a * 7);
      ctx.lineTo(Math.cos(a) * ICE_RADIUS * k, Math.sin(a) * ICE_RADIUS * k);
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(200,240,255,0.75)';
    ctx.fill();
    ctx.strokeStyle = '#7fc8ff';
    ctx.lineWidth = 4;
    ctx.stroke();
    // shine streaks
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    for (const [x, y, l] of [[-40, -30, 40], [10, 20, 55], [35, -45, 25]]) {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + l, y - l * 0.6);
      ctx.stroke();
    }
    // sparkle
    const tw = 0.5 + 0.5 * Math.sin(this.time * 6 + h.id);
    ctx.fillStyle = `rgba(255,255,255,${tw})`;
    ctx.font = `bold 26px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText('❄', -10, 12);
    ctx.restore();
  }

  private drawPad(h: Hazard) {
    const { ctx } = this;
    const fade = Math.min(1, h.age / 0.2, h.timer / 1.2);
    const sq = 1 - h.boing * 0.35 * Math.cos(h.boing * 20);
    const R = PAD_RADIUS;
    ctx.save();
    ctx.globalAlpha = fade;
    ctx.translate(h.x, h.y);
    // springs underneath
    ctx.fillStyle = '#5b2a86';
    ctx.beginPath();
    ctx.ellipse(0, 10, R * 1.05, R * 0.75, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    ctx.stroke();
    // top
    ctx.scale(1 + (1 - sq) * 0.4, sq);
    ctx.beginPath();
    ctx.ellipse(0, 0, R, R * 0.8, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#ff6fcf';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(0, 0, R * 0.55, R * 0.42, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#ffd1f0';
    ctx.fill();
    ctx.restore();
    // zigzag spring icon
    ctx.save();
    ctx.globalAlpha = fade;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let i = 0; i <= 6; i++) ctx.lineTo(h.x - 12 + i * 4, h.y + (i % 2 ? -6 : 6) * sq);
    ctx.stroke();
    ctx.restore();
  }

  /** Cartoon bomb with a burning fuse, a ticking flash that speeds up, a closing countdown ring and a number. */
  private drawBomb(h: Hazard) {
    const { ctx } = this;
    const k = Math.min(1, Math.max(0, 1 - h.timer / BOMB_FUSE)); // 0 → 1 as it's about to blow
    const blink = Math.sin(this.time * (7 + k * 30)) > 0; // ticking flash, faster and faster
    // never smaller than ~22 px on screen, so it reads from across the room
    const br = Math.max(30, 22 / this.scale);

    // ---- blast zone: fills in redder, dashed rim, and a ring that closes in on the bomb
    ctx.beginPath();
    ctx.arc(h.x, h.y, BOMB_RADIUS, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(255,77,94,${0.06 + k * 0.2 + (blink ? 0.06 : 0)})`;
    ctx.fill();
    ctx.setLineDash([14, 10]);
    ctx.lineDashOffset = -this.time * 40;
    ctx.strokeStyle = blink ? '#ff4d5e' : 'rgba(255,77,94,0.55)';
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(h.x, h.y, BOMB_RADIUS * (1 - k * 0.85), 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(255,207,63,${0.35 + k * 0.5})`;
    ctx.lineWidth = 4 + k * 6;
    ctx.stroke();

    // ---- body (drops in from above)
    const drop = Math.max(0, 1 - h.age / 0.25);
    const y = h.y - drop * 150;
    const r = br * (1 + k * 0.16 + (blink ? 0.07 : 0));
    ctx.beginPath();
    ctx.ellipse(h.x, h.y + br * 0.55, r * 1.05, r * 0.4, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(h.x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = blink ? (k > 0.35 ? '#e23247' : '#6d5a8a') : '#2a2238';
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = Math.max(4, r * 0.14);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.beginPath();
    ctx.ellipse(h.x - r * 0.38, y - r * 0.4, r * 0.24, r * 0.15, -0.6, 0, Math.PI * 2);
    ctx.fill();
    // googly worried eyes
    for (const sd of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(h.x + sd * r * 0.3, y + r * 0.05, r * 0.22, 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = INK;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(h.x + sd * r * 0.3 + Math.sin(this.time * 9) * r * 0.05, y + r * 0.08, r * 0.1, 0, Math.PI * 2);
      ctx.fillStyle = INK;
      ctx.fill();
    }
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = Math.max(3, r * 0.1);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(h.x - r * 0.25, y + r * 0.5);
    for (let i = 1; i <= 4; i++) ctx.lineTo(h.x - r * 0.25 + i * r * 0.125, y + r * (i % 2 ? 0.42 : 0.55));
    ctx.stroke();
    // metal cap
    ctx.fillStyle = '#8c84a0';
    ctx.strokeStyle = INK;
    ctx.lineWidth = Math.max(3, r * 0.1);
    ctx.beginPath();
    ctx.roundRect(h.x - r * 0.3, y - r * 1.2, r * 0.6, r * 0.32, 4);
    ctx.fill();
    ctx.stroke();

    // ---- fuse: a curve that burns shorter, with a bright spark on its end
    const P0 = { x: h.x + r * 0.05, y: y - r * 1.18 };
    const P1 = { x: h.x + r * 0.35, y: y - r * 2.1 };
    const P2 = { x: h.x + r * 1.25, y: y - r * 1.65 };
    const burn = 1 - k * 0.82;
    const at = (t: number) => ({
      x: (1 - t) * (1 - t) * P0.x + 2 * (1 - t) * t * P1.x + t * t * P2.x,
      y: (1 - t) * (1 - t) * P0.y + 2 * (1 - t) * t * P1.y + t * t * P2.y,
    });
    ctx.strokeStyle = INK;
    ctx.lineWidth = Math.max(6, r * 0.2);
    ctx.beginPath();
    for (let i = 0; i <= 12; i++) {
      const pt = at((i / 12) * burn);
      if (i === 0) ctx.moveTo(pt.x, pt.y);
      else ctx.lineTo(pt.x, pt.y);
    }
    ctx.stroke();
    ctx.strokeStyle = '#c28a4a';
    ctx.lineWidth = Math.max(3.5, r * 0.11);
    ctx.stroke();
    const tip = at(burn);
    const flick = 0.75 + Math.random() * 0.5;
    const glow = ctx.createRadialGradient(tip.x, tip.y, 0, tip.x, tip.y, r * 0.9 * flick);
    glow.addColorStop(0, 'rgba(255,255,200,1)');
    glow.addColorStop(0.3, 'rgba(255,200,60,0.9)');
    glow.addColorStop(1, 'rgba(255,100,30,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(tip.x, tip.y, r * 0.9 * flick, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fffbe0';
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const rr = (i % 2 ? 0.16 : 0.42) * r * flick;
      const a = (i / 10) * Math.PI * 2 + this.time * 8;
      ctx.lineTo(tip.x + Math.cos(a) * rr, tip.y + Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.fill();
    if (Math.random() < 0.8) {
      const sp = this.spawn(tip.x, tip.y, 'star', Math.random() < 0.5 ? '#fff27a' : '#ff8c2a', 60 + Math.random() * 160, 14);
      sp.max = 0.25 + Math.random() * 0.25;
    }

    // ---- countdown number
    const secsLeft = Math.max(1, Math.ceil(h.timer));
    const px = Math.max(22, 26 / this.scale);
    ctx.font = `900 ${px}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    ctx.lineWidth = px * 0.3;
    ctx.strokeStyle = INK;
    ctx.strokeText(String(secsLeft), h.x - r * 1.45, y - r * 0.9);
    ctx.fillStyle = blink ? '#ff4d5e' : '#fff8e7';
    ctx.fillText(String(secsLeft), h.x - r * 1.45, y - r * 0.9);
  }

  private drawGhost(scene: Scene, g: Ghost) {
    const p = scene.players.get(g.id);
    if (!p) return;
    const { ctx } = this;
    const color = colorOf(p.color);
    const ready = g.cd <= 0;
    const s = 1 / this.scale;
    // reticle on the ground where the hazard will land
    ctx.save();
    ctx.translate(g.x, g.y);
    ctx.rotate(this.time * 1.5);
    ctx.strokeStyle = ready ? color : 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 3;
    ctx.setLineDash([8, 8]);
    ctx.beginPath();
    ctx.arc(0, 0, 22, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
    if (!ready) {
      ctx.beginPath();
      ctx.arc(g.x, g.y, 28, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - g.cd / HAZARD_COOLDOWN));
      ctx.strokeStyle = 'rgba(255,255,255,0.6)';
      ctx.lineWidth = 4;
      ctx.stroke();
    }
    // floating ghost body
    const bob = Math.sin(this.time * 3 + g.id.length) * 6;
    const gx = g.x;
    const gy = g.y - 46 + bob;
    ctx.save();
    ctx.globalAlpha = 0.75;
    // wavy tail
    ctx.beginPath();
    ctx.moveTo(gx - 20, gy);
    for (let i = 0; i <= 4; i++) {
      const tx = gx - 20 + i * 10;
      ctx.lineTo(tx, gy + 26 + Math.sin(this.time * 8 + i * 1.6) * 5);
    }
    ctx.lineTo(gx + 20, gy);
    ctx.closePath();
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.fill();
    ctx.restore();
    drawBlob(ctx, {
      x: gx, y: gy, r: 22, color, ghost: true, time: this.time, alpha: 0.85,
      lookX: g.vx / 400, lookY: g.vy / 400 + 0.3, shadow: false, wobble: 1.4,
    });
    // selected hazard icon + name
    const icon = p.hazard === 'bounce' ? '🦘' : p.hazard === 'ice' ? '❄️' : p.hazard === 'bomb' ? '💣' : '';
    const px = Math.max(13, Math.min(20, this.h / 52)) * s;
    ctx.font = `900 ${px}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    ctx.lineWidth = px * 0.3;
    ctx.strokeStyle = INK;
    const label = `👻 ${p.name}${p.localKeys ? ' (YOU)' : ''}`;
    ctx.strokeText(label, gx, gy - 30);
    ctx.fillStyle = color;
    ctx.fillText(label, gx, gy - 30);
    if (icon) {
      ctx.font = `${px * 1.2}px ${FONT}`;
      ctx.fillText(icon, gx + 34, gy + 4);
    }
  }

  /** Swirling purple rings closing in on the blob that used Gravity Pull, plus faint pull lines to its victims. */
  private drawGravityField(w: World, src: Blob) {
    const { ctx } = this;
    const e = src.effects.find((x) => x.id === 'gravity')!;
    const fade = Math.min(1, e.t / 0.4, (e.max - e.t) / 0.15 + 0.01);
    ctx.save();
    ctx.translate(src.x, src.y);
    const g = ctx.createRadialGradient(0, 0, src.radius, 0, 0, GRAVITY_RANGE);
    g.addColorStop(0, `rgba(150,90,255,${0.28 * fade})`);
    g.addColorStop(1, 'rgba(150,90,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, GRAVITY_RANGE, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineCap = 'round';
    for (let i = 0; i < 4; i++) {
      const ph = (this.time * 0.9 + i / 4) % 1;
      const r = GRAVITY_RANGE * (1 - ph) + src.radius;
      ctx.setLineDash([22, 16]);
      ctx.lineDashOffset = -this.time * 90 * (i % 2 ? 1 : -1);
      ctx.strokeStyle = `rgba(200,160,255,${Math.min(1, ph * 1.6) * 0.8 * fade})`;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();
    ctx.save();
    ctx.strokeStyle = `rgba(210,180,255,${0.35 * fade})`;
    ctx.lineWidth = 3;
    ctx.setLineDash([10, 12]);
    ctx.lineDashOffset = this.time * 120;
    for (const o of w.blobs) {
      if (o === src || o.status !== 'alive') continue;
      if (Math.hypot(o.x - src.x, o.y - src.y) > GRAVITY_RANGE) continue;
      ctx.beginPath();
      ctx.moveTo(o.x, o.y);
      ctx.lineTo(src.x, src.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Ice shell over a frozen blob. */
  private drawFrozen(b: Blob) {
    const { ctx } = this;
    const r = b.radius * 1.18;
    ctx.save();
    ctx.translate(b.x + Math.sin(this.time * 40) * 0.8, b.y);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    const g = ctx.createRadialGradient(-r * 0.3, -r * 0.4, r * 0.1, 0, 0, r);
    g.addColorStop(0, 'rgba(235,252,255,0.75)');
    g.addColorStop(1, 'rgba(120,205,255,0.5)');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#e6faff';
    ctx.stroke();
    ctx.fillStyle = '#d5f4ff';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.5;
    ctx.lineJoin = 'round';
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + 0.4;
      ctx.save();
      ctx.rotate(a);
      ctx.beginPath();
      ctx.moveTo(r * 0.92, -r * 0.13);
      ctx.lineTo(r * (1.28 + (i % 3) * 0.1), 0);
      ctx.lineTo(r * 0.92, r * 0.13);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    ctx.beginPath();
    ctx.ellipse(-r * 0.35, -r * 0.4, r * 0.22, r * 0.1, -0.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawBlobOf(scene: Scene, b: Blob, timeOff = 0) {
    const p = scene.players.get(b.id);
    const color = p ? colorOf(p.color) : '#ccc';
    const ctx = this.ctx;
    let r = b.radius;
    let y = b.y;
    let alpha = 1;
    if (b.status === 'falling') {
      const f = b.fallT;
      r *= Math.max(0.15, 1 - f * 0.8);
      y += f * f * 260;
      alpha = Math.max(0, 1 - f * 0.9);
    }
    const speed = Math.hypot(b.vx, b.vy);
    const squashing = Math.abs(b.sq) > 0.04;
    let stretch = 1 + b.sq + (squashing ? 0 : Math.min(0.2, speed / 2400));
    let angle = squashing ? b.sqAngle : Math.atan2(b.vy, b.vx);
    // Drop in from the sky at the start of the countdown, with a splat on landing.
    if (scene.phase === 'countdown') {
      const k = Math.max(0, (scene.phaseT - 2.3) / 0.7); // 1 → 0 while falling
      const idx = (b.id.charCodeAt(b.id.length - 1) % 5) * 0.04;
      const kk = Math.min(1, k + idx);
      y -= kk * kk * 500;
      const land = scene.phaseT - 2.3;
      angle = Math.PI / 2;
      stretch = kk > 0 ? 1.25 : land > -0.35 ? 1 - 0.3 * Math.sin(((-land) / 0.35) * Math.PI) : 1;
    }
    // Afterimage trail while dashing.
    if (b.dashT > 0 && b.status === 'alive' && Math.random() < 0.8) {
      const t = this.spawn(b.x, b.y, 'trail', color, 0, b.radius / 0.3);
      t.vx = t.vy = 0;
      t.max = 0.22;
    }

    // charge ring
    if (b.charging) {
      const jitter = b.charge > 0.95 ? (Math.random() - 0.5) * 3 : 0;
      ctx.save();
      ctx.translate(b.x + jitter, b.y + jitter);
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.45, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * b.charge);
      ctx.strokeStyle = b.charge >= 1 ? '#ff4d5e' : '#ffcf3f';
      ctx.lineWidth = 7;
      ctx.lineCap = 'round';
      ctx.stroke();
      // aim arrow
      ctx.rotate(Math.atan2(b.fy, b.fx));
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.beginPath();
      ctx.moveTo(r * 1.65 + b.charge * 12, 0);
      ctx.lineTo(r * 1.3, -9);
      ctx.lineTo(r * 1.3, 9);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    drawBlob(ctx, {
      x: b.x, y, r, color,
      stretch, stretchAngle: angle,
      lookX: b.lookX, lookY: b.lookY,
      time: this.time + b.id.charCodeAt(0) + timeOff,
      wobble: b.wobble,
      falling: b.status === 'falling',
      charge: b.charging ? b.charge : 0,
      hit: b.hitT,
      bug: COMIC_JUICE ? Math.max(0, Math.min(1, (b.hitT - BUG_EYES_FROM) / (1 - BUG_EYES_FROM))) : 0,
      alpha,
      shadow: b.status === 'alive',
    });
    if (p && !p.connected && b.status === 'alive') {
      ctx.font = `900 ${r * 0.9}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText('📵', b.x, b.y - r * 1.3);
    }
  }

  /** Pickups are drawn at least ~20 px (screen) in radius so they are easy to spot. */
  private drawPickup(p: Pickup) {
    const { ctx } = this;
    const k = Math.max(1, 20 / (PICKUP_RADIUS * this.scale));
    const t0 = Math.min(1, p.age / 0.4);
    const c1 = 1.70158;
    const pop = t0 >= 1 ? 1 : 1 + (c1 + 1) * Math.pow(t0 - 1, 3) + c1 * Math.pow(t0 - 1, 2); // ease-out-back
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.scale(k * pop, k * pop);
    if (p.kind === 'goo') this.drawGooPickup(p);
    else this.drawGift(p);
    ctx.restore();
  }

  private sparkle(x: number, y: number, r: number, color = '#fff27a') {
    const { ctx } = this;
    ctx.fillStyle = color;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const rr = i % 2 ? r * 0.28 : r;
      const a = (i / 8) * Math.PI * 2;
      ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  /** Goo: a glowing lime blob with an up-arrow (it makes you BIG). */
  private drawGooPickup(p: Pickup) {
    const { ctx } = this;
    const R = PICKUP_RADIUS;
    const t = this.time * 3 + p.id;
    const glow = ctx.createRadialGradient(0, 0, R * 0.4, 0, 0, R * 2.3);
    glow.addColorStop(0, 'rgba(184,240,60,0.55)');
    glow.addColorStop(1, 'rgba(184,240,60,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, R * 2.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    const N = 16;
    for (let i = 0; i <= N; i++) {
      const a = (i / N) * Math.PI * 2;
      const kk = 1 + 0.1 * Math.sin(a * 3 + p.id) + 0.07 * Math.sin(a * 5 + t);
      const px = Math.cos(a) * R * kk;
      const py = Math.sin(a) * R * kk * 0.85;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    const g = ctx.createRadialGradient(-R * 0.3, -R * 0.3, R * 0.1, 0, 0, R * 1.1);
    g.addColorStop(0, '#e6ff9a');
    g.addColorStop(1, '#8fd11f');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.beginPath();
    ctx.ellipse(-R * 0.35, -R * 0.3, R * 0.28, R * 0.14, -0.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#6ea811';
    ctx.beginPath();
    ctx.arc(R * 0.35, R * 0.2, R * 0.13 * (1 + 0.3 * Math.sin(t * 1.3)), 0, Math.PI * 2);
    ctx.fill();
    // up-arrow chevron = "grow!"
    const bob = Math.sin(this.time * 4 + p.id) * 4;
    const ay = -R * 1.65 + bob;
    ctx.fillStyle = GOO_COLOR;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3.5;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(0, ay - R * 0.5);
    ctx.lineTo(R * 0.55, ay + R * 0.15);
    ctx.lineTo(R * 0.2, ay + R * 0.15);
    ctx.lineTo(R * 0.2, ay + R * 0.55);
    ctx.lineTo(-R * 0.2, ay + R * 0.55);
    ctx.lineTo(-R * 0.2, ay + R * 0.15);
    ctx.lineTo(-R * 0.55, ay + R * 0.15);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    for (let i = 0; i < 3; i++) {
      const a = this.time * 1.6 + (i * Math.PI * 2) / 3 + p.id;
      this.sparkle(Math.cos(a) * R * 1.5, Math.sin(a) * R * 1.25, R * (0.22 + 0.1 * Math.sin(this.time * 6 + i)), '#f4ffc2');
    }
  }

  /** Prank gift: a bouncing, wobbling box with googly eyes. Clearly not goo. */
  private drawGift(p: Pickup) {
    const { ctx } = this;
    const R = PICKUP_RADIUS;
    const ph = (this.time * 1.9 + p.id * 0.37) % 1;
    const up = 4 * ph * (1 - ph); // 0 on the ground, 1 at the top of the bounce
    const lift = up * R * 1.1;
    const land = ph < 0.1 ? 1 - ph / 0.1 : ph > 0.92 ? (ph - 0.92) / 0.08 : 0; // squash near the ground
    // ground shadow shrinks while it is in the air
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.beginPath();
    ctx.ellipse(0, R * 0.95, R * (1.1 - up * 0.35), R * 0.34 * (1 - up * 0.3), 0, 0, Math.PI * 2);
    ctx.fill();
    // twinkling sparkles around it
    for (let i = 0; i < 5; i++) {
      const a = this.time * 1.2 + i * 1.26 + p.id;
      const rr = R * (1.55 + 0.25 * Math.sin(this.time * 3 + i * 2));
      const tw = Math.abs(Math.sin(this.time * 5 + i * 1.7));
      this.sparkle(Math.cos(a) * rr, Math.sin(a) * rr * 0.8 - R * 0.3, R * (0.12 + 0.28 * tw), i % 2 ? '#fff27a' : '#ffd1f0');
    }
    ctx.save();
    ctx.translate(0, -lift);
    ctx.rotate(Math.sin(this.time * 6 + p.id) * 0.13);
    ctx.scale(1 + land * 0.22, 1 - land * 0.2);
    const S = R * 1.55; // box width
    // box body
    const g = ctx.createLinearGradient(0, -S * 0.4, 0, S * 0.6);
    g.addColorStop(0, '#ff7ac0');
    g.addColorStop(1, '#e03b8e');
    ctx.fillStyle = g;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 4.5;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.roundRect(-S / 2, -S * 0.3, S, S * 0.85, 7);
    ctx.fill();
    ctx.stroke();
    // lid
    ctx.fillStyle = '#ff9bd2';
    ctx.beginPath();
    ctx.roundRect(-S * 0.58, -S * 0.62, S * 1.16, S * 0.34, 6);
    ctx.fill();
    ctx.stroke();
    // yellow ribbon down the lid + bow
    ctx.fillStyle = '#ffd23f';
    ctx.beginPath();
    ctx.roundRect(-S * 0.1, -S * 0.62, S * 0.2, S * 0.34, 3);
    ctx.fill();
    ctx.stroke();
    for (const sd of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(sd * S * 0.2, -S * 0.78, S * 0.22, S * 0.15, sd * -0.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(0, -S * 0.68, S * 0.08, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // googly eyes that wander
    const look = this.time * 2.3 + p.id;
    for (const sd of [-1, 1]) {
      const ex = sd * S * 0.22;
      const ey = S * 0.05;
      ctx.beginPath();
      ctx.arc(ex, ey, S * 0.19, 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(ex + Math.cos(look + sd) * S * 0.07, ey + Math.sin(look * 1.3) * S * 0.07, S * 0.085, 0, Math.PI * 2);
      ctx.fillStyle = INK;
      ctx.fill();
    }
    // cheeky grin with a tongue
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(0, S * 0.22, S * 0.2, Math.PI * 0.1, Math.PI * 0.9);
    ctx.stroke();
    ctx.fillStyle = '#ff3b6b';
    ctx.beginPath();
    ctx.ellipse(S * 0.08, S * 0.45, S * 0.07, S * 0.09 + Math.sin(this.time * 8) * 1.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    // floating "?"
    ctx.font = `900 ${R * 0.95}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    ctx.lineWidth = R * 0.24;
    ctx.strokeStyle = INK;
    ctx.strokeText('?', 0, -R * 2.05 - lift + Math.sin(this.time * 5) * 3);
    ctx.fillStyle = '#fff27a';
    ctx.fillText('?', 0, -R * 2.05 - lift + Math.sin(this.time * 5) * 3);
  }

  /** Banana peel lying on the ground (flickers until it is armed). */
  private drawBanana(p: Prop) {
    const { ctx } = this;
    const r = p.radius * 1.25;
    const armed = p.age >= BANANA_ARM_TIME;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.id * 1.7);
    ctx.globalAlpha = Math.min(1, p.timer / 1.2) * (armed ? 1 : 0.55 + 0.4 * Math.sin(this.time * 30));
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.beginPath();
    ctx.ellipse(0, r * 0.15, r * 1.15, r * 0.7, 0, 0, Math.PI * 2);
    ctx.fill();
    // three peeled-open strips around a center
    for (let i = 0; i < 3; i++) {
      ctx.save();
      ctx.rotate((i * Math.PI * 2) / 3 + 0.4);
      ctx.beginPath();
      ctx.ellipse(r * 0.5, 0, r * 0.65, r * 0.3, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#ffe14d';
      ctx.fill();
      ctx.strokeStyle = INK;
      ctx.lineWidth = 3.5;
      ctx.stroke();
      ctx.fillStyle = '#8a5a1f';
      ctx.beginPath();
      ctx.arc(r * 1.12, 0, r * 0.09, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.3, 0, Math.PI * 2);
    ctx.fillStyle = '#f2c61a';
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.restore();
  }

  /** A puffy green stink cloud with wavy stink lines. */
  private drawStink(p: Prop) {
    const { ctx } = this;
    const fade = Math.min(1, p.age / 0.3, p.timer / 1.0);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.globalAlpha = fade * 0.62;
    for (let i = 0; i < 6; i++) {
      const a = i * 1.05 + this.time * 0.8 + p.id;
      const rr = p.radius * (0.38 + 0.08 * Math.sin(this.time * 2 + i));
      ctx.beginPath();
      ctx.arc(Math.cos(a) * p.radius * 0.45, Math.sin(a) * p.radius * 0.38, rr, 0, Math.PI * 2);
      ctx.fillStyle = i % 2 ? '#8fd33a' : '#6fb82a';
      ctx.fill();
    }
    ctx.globalAlpha = fade * 0.9;
    ctx.strokeStyle = '#3f7a14';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath();
      for (let j = 0; j <= 8; j++) {
        const yy = -j * p.radius * 0.16;
        const xx = i * p.radius * 0.4 + Math.sin(this.time * 4 + j * 0.9 + i) * p.radius * 0.1;
        if (j === 0) ctx.moveTo(xx, yy - p.radius * 0.1);
        else ctx.lineTo(xx, yy - p.radius * 0.1);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  private roundedBar(x: number, y: number, w: number, h: number, frac: number, fill: string, outline: number) {
    const { ctx } = this;
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.roundRect(x - outline, y - outline, w + outline * 2, h + outline * 2, h / 2 + outline);
    ctx.fill();
    ctx.fillStyle = 'rgba(40,50,20,0.85)';
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, h / 2);
    ctx.fill();
    if (frac > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, h / 2);
      ctx.clip();
      ctx.fillStyle = fill;
      ctx.fillRect(x, y, w * Math.min(1, frac), h);
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.fillRect(x, y + h * 0.12, w * Math.min(1, frac), h * 0.22);
      ctx.restore();
    }
  }

  /**
   * Name tag, then (stacked upward) the Big timer bar, then one icon + mini bar per prank effect.
   * Everything here is drawn in world space at a constant on-screen size: it follows the
   * blob but is never squished, stretched or wobbled with it.
   */
  private drawNameTag(scene: Scene, b: Blob, decoy = false) {
    const p = scene.players.get(b.id);
    if (!p) return;
    const ctx = this.ctx;
    const px = Math.max(15, Math.min(24, this.h / 45)) / this.scale;
    const gap = px * 0.35;
    // Crown for the match leader: sits on the head, wobbles a little, and is never squashed or
    // stretched with the blob. Everything else (name, bars) stacks above it.
    let nameY = b.y - b.radius * 1.25 - px * 0.3;
    if (scene.crowns.includes(b.id)) {
      const cw = Math.max(b.radius * 1.15, 30 / this.scale);
      const ch = cw * 0.8;
      const baseY = b.y - b.radius * 0.9;
      drawCrown(ctx, b.x, baseY, cw, Math.sin(this.time * 3 + b.x * 0.01) * 0.12, b.status === 'alive' ? 1 : 0.5);
      nameY = Math.min(nameY, baseY - ch - px * 0.3);
    }
    ctx.font = `900 ${px}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.lineWidth = px * 0.3;
    ctx.strokeStyle = INK;
    ctx.lineJoin = 'round';
    const y = nameY;
    ctx.strokeText(p.name, b.x, y);
    ctx.fillStyle = colorOf(p.color);
    ctx.fillText(p.name, b.x, y);
    let top = y - px * 1.0 - gap; // top edge of what is drawn so far

    // ---- Big timer bar: wide and bright so it reads from across the room
    if (b.bigT > 0) {
      const bw = px * 7.5;
      const bh = px * 1.05;
      const low = b.bigT < BIG_LOW_WARNING;
      const flashing = low && Math.sin(this.time * 18) > 0;
      this.roundedBar(b.x - bw / 2, top - bh, bw, bh, b.bigT / BIG_DURATION, flashing ? '#ff4d5e' : GOO_COLOR, px * 0.2);
      ctx.font = `900 ${px * 0.8}px ${FONT}`;
      ctx.textBaseline = 'middle';
      ctx.lineWidth = px * 0.22;
      ctx.strokeStyle = INK;
      const label = `BIG ${Math.max(0, b.bigT).toFixed(1)}s`;
      ctx.strokeText(label, b.x, top - bh / 2 + px * 0.04);
      ctx.fillStyle = '#fff8e7';
      ctx.fillText(label, b.x, top - bh / 2 + px * 0.04);
      ctx.textBaseline = 'alphabetic';
      top -= bh + gap * 1.6;
    }

    // ---- prank effects: icon + its own small bar (pink, so it can't be mistaken for Big)
    if (b.effects.length) {
      const cell = px * 2.5;
      const x0 = b.x - (b.effects.length * cell) / 2;
      b.effects.forEach((e, i) => {
        const cx = x0 + cell * (i + 0.5);
        ctx.font = `${px * 1.55}px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'alphabetic';
        ctx.fillStyle = '#fff';
        ctx.fillText(EFFECT_ICON[e.id], cx, top - px * 0.55);
        const bw = cell * 0.82;
        const bh = px * 0.5;
        const lowFx = e.t < 1 && Math.sin(this.time * 18) > 0;
        this.roundedBar(cx - bw / 2, top - px * 0.5 + 2, bw, bh, e.t / e.max, lowFx ? '#ffffff' : PRANK_PINK, px * 0.12);
      });
      top -= px * 2.5;
    }

    if (p.localKeys && !decoy) {
      // Bouncing "YOU" arrow so a keyboard player can find their blob instantly.
      const bob = Math.abs(Math.sin(this.time * 5)) * px * 0.6;
      const ay = top - px * 0.6 - bob;
      ctx.fillStyle = colorOf(p.color);
      ctx.strokeStyle = INK;
      ctx.lineWidth = px * 0.18;
      ctx.beginPath();
      ctx.moveTo(b.x, ay + px * 0.7);
      ctx.lineTo(b.x - px * 0.6, ay);
      ctx.lineTo(b.x + px * 0.6, ay);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.font = `900 ${px * 1.1}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.lineWidth = px * 0.3;
      ctx.lineJoin = 'round';
      ctx.strokeText('YOU', b.x, ay - px * 0.25);
      ctx.fillStyle = '#fff8e7';
      ctx.fillText('YOU', b.x, ay - px * 0.25);
    }
  }

  /** Slot-machine shuffle, then a big silly reveal: prank name + who got hit. */
  private drawPrankPopups(dt: number) {
    const { ctx } = this;
    for (const pp of this.popups) pp.t += dt;
    const total = PRANK_SHUFFLE_TIME + PRANK_REVEAL_TIME;
    this.popups = this.popups.filter((pp) => pp.t < total);
    const u = Math.max(0.7, Math.min(1.5, this.h / 720));
    this.popups.forEach((pp, i) => {
      const scale = i === 0 ? 1 : 0.55;
      const cy = i === 0 ? this.h * 0.25 : this.h * 0.25 + 120 * u + (i - 1) * 62 * u;
      const reveal = pp.t >= PRANK_SHUFFLE_TIME;
      const k = reveal ? Math.min(1, (pp.t - PRANK_SHUFFLE_TIME) / 0.25) : 0;
      const back = 1 + 1.4 * Math.pow(k - 1, 3) + 0.9 * Math.pow(k - 1, 2); // pop overshoot
      const pw = 640 * u * scale;
      const ph = 168 * u * scale;
      ctx.save();
      ctx.globalAlpha = Math.min(1, (total - pp.t) / 0.35, pp.t / 0.1);
      ctx.translate(this.w / 2, cy);
      ctx.scale(scale * (reveal ? 0.9 + 0.1 * back : 1), scale * (reveal ? 0.9 + 0.1 * back : 1));
      ctx.rotate(reveal ? Math.sin(pp.t * 9) * 0.02 * Math.max(0, 1 - k * 0.7) : 0);
      const W = 640 * u;
      const H = 168 * u;
      void pw; void ph;
      // panel
      ctx.fillStyle = '#fff8e7';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.roundRect(-W / 2, -H / 2, W, H, 26);
      ctx.fill();
      ctx.stroke();
      // marquee lights
      const lights = 22;
      for (let j = 0; j < lights; j++) {
        const t = j / lights;
        const per = 2 * (W + H);
        let d = t * per;
        let lx: number;
        let ly: number;
        if (d < W) { lx = -W / 2 + d; ly = -H / 2; }
        else if ((d -= W) < H) { lx = W / 2; ly = -H / 2 + d; }
        else if ((d -= H) < W) { lx = W / 2 - d; ly = H / 2; }
        else { d -= W; lx = -W / 2; ly = H / 2 - d; }
        ctx.beginPath();
        ctx.arc(lx, ly, 5.5, 0, Math.PI * 2);
        ctx.fillStyle = (j + Math.floor(pp.t * 10)) % 2 ? '#ffcf3f' : PRANK_PINK;
        ctx.fill();
      }
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(-W / 2 + 14, -H / 2 + 14, W - 28, H - 28, 18);
      ctx.clip();
      if (!reveal) {
        // spinning reel: names scroll past
        const speed = 22;
        const pos = pp.t * speed;
        const rowH = 70 * u;
        for (let r = -2; r <= 2; r++) {
          const idx = Math.floor(pos) + r;
          const def = PRANKS[((idx % PRANKS.length) + PRANKS.length) % PRANKS.length];
          const y = (r - (pos % 1)) * rowH;
          ctx.globalAlpha = Math.max(0.15, 1 - Math.abs(y) / (rowH * 1.4)) * Math.min(1, pp.t / 0.1);
          ctx.font = `900 ${40 * u}px ${FONT}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = INK;
          ctx.fillText(`${def.icon}  ${def.name}`, 0, y);
        }
        ctx.globalAlpha = 1;
      } else {
        ctx.textBaseline = 'alphabetic';
        ctx.textAlign = 'center';
        const title = `${pp.def.icon} ${pp.def.name} ${pp.def.icon}`;
        let size = 54 * u;
        ctx.font = `900 ${size}px ${FONT}`;
        const mw = ctx.measureText(title).width;
        if (mw > W - 70) size *= (W - 70) / mw;
        ctx.font = `900 ${size}px ${FONT}`;
        ctx.lineJoin = 'round';
        ctx.lineWidth = size * 0.2;
        ctx.strokeStyle = INK;
        ctx.strokeText(title, 0, -4 * u);
        ctx.fillStyle = PRANK_PINK;
        ctx.fillText(title, 0, -4 * u);
        let ls = 30 * u;
        ctx.font = `900 ${ls}px ${FONT}`;
        const lw = ctx.measureText(pp.line).width;
        if (lw > W - 60) ls *= (W - 60) / lw;
        ctx.font = `900 ${ls}px ${FONT}`;
        ctx.fillStyle = pp.color;
        ctx.lineWidth = ls * 0.2;
        ctx.strokeText(pp.line, 0, 46 * u);
        ctx.fillText(pp.line, 0, 46 * u);
      }
      ctx.restore();
      ctx.restore();
    });
    ctx.textBaseline = 'alphabetic';
  }

  private updateParticles(dt: number) {
    for (const p of this.particles) {
      p.life += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      if (p.kind === 'chunk') p.vy += 500 * dt;
      else {
        p.vx *= Math.exp(-4 * dt);
        p.vy *= Math.exp(-4 * dt);
      }
    }
    this.particles = this.particles.filter((p) => p.life < p.max);
  }

  private drawParticles(top: boolean) {
    const { ctx } = this;
    for (const p of this.particles) {
      const isTop = p.kind === 'star';
      if (isTop !== top) continue;
      const k = 1 - p.life / p.max;
      ctx.save();
      ctx.globalAlpha = Math.max(0, k);
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      if (p.kind === 'star') {
        ctx.beginPath();
        for (let i = 0; i < 10; i++) {
          const rr = i % 2 ? p.size * 0.45 : p.size;
          const a = (i / 10) * Math.PI * 2;
          ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
        }
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = INK;
        ctx.lineWidth = 2;
        ctx.stroke();
      } else if (p.kind === 'trail') {
        ctx.globalAlpha = Math.max(0, k) * 0.35;
        ctx.beginPath();
        ctx.arc(0, 0, p.size, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === 'chunk') {
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
        ctx.strokeStyle = INK;
        ctx.lineWidth = 2;
        ctx.strokeRect(-p.size / 2, -p.size / 2, p.size, p.size);
      } else {
        ctx.beginPath();
        ctx.arc(0, 0, p.size * (0.6 + (1 - k) * 0.8), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  // ------------------------------------------------------------------ HUD

  private text(s: string, x: number, y: number, size: number, color = '#fff8e7', align: CanvasTextAlign = 'left', stroke = 6) {
    const { ctx } = this;
    ctx.font = `900 ${size}px ${FONT}`;
    ctx.textAlign = align;
    ctx.textBaseline = 'alphabetic';
    ctx.lineJoin = 'round';
    if (stroke) {
      ctx.lineWidth = stroke;
      ctx.strokeStyle = INK;
      ctx.strokeText(s, x, y);
    }
    ctx.fillStyle = color;
    ctx.fillText(s, x, y);
  }

  private drawHud(scene: Scene) {
    const w = scene.world;
    if (!w || scene.phase === 'lobby') return;
    const alive = w.blobs.filter((b) => b.status === 'alive').length;
    this.text(`ROUND ${scene.round}`, 22, 44, 30, '#ffcf3f');
    this.text(`${alive} blob${alive === 1 ? '' : 's'} left`, 22, 76, 22);
    this.drawFeed(1 / 60);

    // shrink indicator
    const cx = this.w / 2;
    let label: string;
    if (scene.phase === 'countdown') label = 'Get ready!';
    else if (w.shrinkT < w.plan.delay) label = `Platform shrinks in ${Math.ceil(w.plan.delay - w.shrinkT)}…`;
    else if (w.showdown && w.arenaR > 0) label = '🔥 SHOWDOWN! Platform shrinking fast!';
    else if (w.arenaR > w.plan.finalRadius + 1) label = '⚠ Platform shrinking!';
    else label = '💥 FINAL COLLAPSE!';
    this.text(label, cx, 40, 24, w.shrinkT < w.plan.delay ? '#fff8e7' : '#ff8a9a', 'center');
    // mini bar of remaining platform size
    const bw = 220;
    const frac = Math.max(0, w.arenaR / w.plan.startRadius);
    const ctx = this.ctx;
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.roundRect(cx - bw / 2 - 3, 52, bw + 6, 16, 8);
    ctx.fill();
    ctx.fillStyle = frac > 0.4 ? '#5fd3c4' : '#ff4d5e';
    ctx.beginPath();
    ctx.roundRect(cx - bw / 2, 55, Math.max(4, bw * frac), 10, 5);
    ctx.fill();
    ctx.font = `bold 14px ${FONT}`;
    ctx.fillStyle = '#fff8e7aa';
    ctx.textAlign = 'center';
    ctx.fillText(formatTime(w.t), cx, 86);

    // scoreboard (top-right)
    this.drawScoreboard(scene, this.w - 20, 24, 'right');
    this.drawRules(this.w - 20 - 250 - 8, 24 + scene.scoreboard.length * 30 + 12 + 14, 266);

    // controls reminder for local keyboard players
    const hints = [...scene.players.values()]
      .filter((p) => p.localKeys && w.blobs.some((b) => b.id === p.id))
      .map((p) => `⌨️ ${p.localKeys}`);
    if (hints.length) this.text(hints.join('     '), cx, this.h - 18, 18, '#fff8e7', 'center', 5);
  }

  private drawScoreboard(scene: Scene, x: number, y: number, align: 'right' | 'center', highlightId: string | null = null) {
    const { ctx } = this;
    const rows = scene.scoreboard;
    const rowH = 30;
    const width = 250;
    const left = align === 'right' ? x - width : x - width / 2;
    ctx.fillStyle = 'rgba(26,16,38,0.55)';
    ctx.beginPath();
    ctx.roundRect(left - 8, y - 6, width + 16, rows.length * rowH + 12, 14);
    ctx.fill();
    rows.forEach((p, i) => {
      const ry = y + i * rowH + rowH / 2;
      const blob = scene.world?.blobs.find((b) => b.id === p.id);
      const out = blob ? blob.status !== 'alive' : true;
      ctx.globalAlpha = out && scene.phase === 'playing' ? 0.45 : 1;
      ctx.beginPath();
      ctx.arc(left + 12, ry, 9, 0, Math.PI * 2);
      ctx.fillStyle = colorOf(p.color);
      ctx.fill();
      ctx.strokeStyle = INK;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.font = `bold 17px ${FONT}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#fff8e7';
      ctx.fillText(p.name, left + 28, ry);
      if (scene.crowns.includes(p.id)) drawCrown(ctx, left + 28 + ctx.measureText(p.name).width + 14, ry + 8, 18, 0, 1);
      // win pips
      for (let k = 0; k < scene.winsToWin; k++) {
        const px = left + width - 8 - (scene.winsToWin - 1 - k) * 15;
        ctx.beginPath();
        ctx.arc(px, ry, 5.5, 0, Math.PI * 2);
        ctx.fillStyle = k < p.wins ? '#ffcf3f' : 'rgba(255,255,255,0.18)';
        ctx.fill();
        if (p.id === highlightId && k === p.wins - 1) {
          // the pip just won: pulse it
          ctx.beginPath();
          ctx.arc(px, ry, 8 + Math.abs(Math.sin(this.time * 6)) * 5, 0, Math.PI * 2);
          ctx.strokeStyle = '#ffcf3f';
          ctx.lineWidth = 2.5;
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
    });
    ctx.textBaseline = 'alphabetic';
  }

  private drawBigText(s: string, k: number, color: string) {
    const scale = 1 + (1 - k) * 0.4;
    const { ctx } = this;
    ctx.save();
    ctx.globalAlpha = Math.min(1, k * 2);
    ctx.translate(this.w / 2, this.h / 2);
    ctx.scale(scale, scale);
    ctx.rotate(-0.05);
    this.text(s, 0, 40, 130, color, 'center', 14);
    ctx.restore();
  }

  private drawCountdown(scene: Scene) {
    const n = Math.ceil(scene.phaseT);
    const k = scene.phaseT - Math.floor(scene.phaseT);
    this.drawBigText(String(n), k, '#fff8e7');
  }

  private dim(a = 0.55) {
    this.ctx.fillStyle = `rgba(23,13,43,${a})`;
    this.ctx.fillRect(0, 0, this.w, this.h);
  }

  private drawWinnerBlob(p: PlayerView, cx: number, cy: number, r: number) {
    const bounce = Math.abs(Math.sin(this.time * 4));
    drawBlob(this.ctx, {
      x: cx, y: cy - bounce * 22, r, color: colorOf(p.color),
      time: this.time, wobble: 1.5, stretch: 1 + (bounce - 0.5) * 0.15, stretchAngle: Math.PI / 2,
      lookX: Math.sin(this.time * 2) * 0.6, lookY: 0.3,
    });
  }

  private drawRoundOver(scene: Scene) {
    this.dim();
    const u = Math.min(1.4, this.h / 720);
    const p = scene.roundWinnerId ? scene.players.get(scene.roundWinnerId) : undefined;
    const cy = this.h * 0.26;
    if (p) {
      this.drawWinnerBlob(p, this.w / 2, cy, 75 * u);
      this.text(`${p.name} wins round ${scene.round}!`, this.w / 2, cy + 135 * u, 52 * u, colorOf(p.color), 'center', 10 * u);
    } else {
      this.text('DRAW!', this.w / 2, cy + 20 * u, 90 * u, '#fff8e7', 'center', 12 * u);
      this.text('Everyone fell at once. Nobody scores.', this.w / 2, cy + 80 * u, 28 * u, '#fff8e7', 'center');
    }
    this.drawScoreboard(scene, this.w / 2, cy + 170 * u, 'center', scene.roundWinnerId);
    const wait = scene.hostName
      ? `⏳ Waiting for ${scene.hostName} (host) to start the next round…`
      : 'Press Enter or click for the next round';
    this.text(wait, this.w / 2, this.h - 36, 26, '#fff8e7', 'center');
  }

  private drawMatchOver(scene: Scene) {
    this.dim(0.72);
    const u = Math.min(1.4, this.h / 720);
    const p = scene.championId ? scene.players.get(scene.championId) : undefined;
    const cy = this.h * 0.25;
    if (p) {
      this.drawWinnerBlob(p, this.w / 2, cy, 75 * u);
      // crown
      const { ctx } = this;
      const bob = Math.abs(Math.sin(this.time * 4)) * 22;
      ctx.save();
      ctx.translate(this.w / 2, cy - 75 * u - bob - 18 * u);
      ctx.rotate(Math.sin(this.time * 3) * 0.12);
      ctx.beginPath();
      const cw = 46 * u;
      ctx.moveTo(-cw, 12 * u);
      ctx.lineTo(-cw, -14 * u);
      ctx.lineTo(-cw / 2, 0);
      ctx.lineTo(0, -22 * u);
      ctx.lineTo(cw / 2, 0);
      ctx.lineTo(cw, -14 * u);
      ctx.lineTo(cw, 12 * u);
      ctx.closePath();
      ctx.fillStyle = '#ffcf3f';
      ctx.fill();
      ctx.strokeStyle = INK;
      ctx.lineWidth = 5;
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.restore();
      this.text(p.name, this.w / 2, cy + 135 * u, 60 * u, colorOf(p.color), 'center', 12 * u);
      this.text('is the BLOB CHAMPION!', this.w / 2, cy + 178 * u, 34 * u, '#ffcf3f', 'center', 8 * u);
    }
    const top = cy + 205 * u;
    const awards = scene.awards ?? [];
    if (awards.length) {
      this.drawScoreboard(scene, this.w / 2 - 170 * u, top, 'center');
      this.drawAwards(scene, this.w / 2 + 40 * u, top, u);
    } else {
      this.drawScoreboard(scene, this.w / 2, top, 'center');
    }
    this.text(
      scene.hostName ? `${scene.hostName} (host) taps “Back to Lobby” on their phone · or press Enter / click` : 'Press Enter or click to go back to the lobby',
      this.w / 2, this.h - 30, 22, '#fff8e7', 'center',
    );
  }

  private drawAwards(scene: Scene, x: number, y: number, u: number) {
    const { ctx } = this;
    const awards = scene.awards ?? [];
    const cardW = 300 * u;
    const cardH = 52 * u;
    awards.forEach((a, i) => {
      const p = scene.players.get(a.playerId);
      if (!p) return;
      // pop in one after another
      const k = Math.min(1, Math.max(0, (this.time * 3 - i * 0.6) % 1e9));
      const cy = y + i * (cardH + 10 * u);
      ctx.save();
      ctx.translate(x + cardW / 2, cy + cardH / 2);
      ctx.scale(0.8 + 0.2 * k, 0.8 + 0.2 * k);
      ctx.rotate((i % 2 ? 1 : -1) * 0.015);
      ctx.fillStyle = '#fff8e7';
      ctx.beginPath();
      ctx.roundRect(-cardW / 2, -cardH / 2, cardW, cardH, 14);
      ctx.fill();
      ctx.strokeStyle = INK;
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.font = `${28 * u}px ${FONT}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(a.icon, -cardW / 2 + 10, 2);
      ctx.font = `900 ${17 * u}px ${FONT}`;
      ctx.fillStyle = INK;
      ctx.fillText(a.title, -cardW / 2 + 52 * u, -10 * u);
      ctx.font = `bold ${15 * u}px ${FONT}`;
      ctx.fillStyle = colorOf(p.color);
      ctx.fillText(p.name, -cardW / 2 + 52 * u, 11 * u);
      ctx.fillStyle = '#5a4a70';
      ctx.textAlign = 'right';
      ctx.fillText(a.detail, cardW / 2 - 12, 11 * u);
      ctx.restore();
    });
    ctx.textBaseline = 'alphabetic';
  }
}

function formatTime(t: number) {
  const s = Math.floor(t);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** A little gold crown with its base centered on (x, baseY). Used on blobs' heads and in the scoreboard. */
function drawCrown(ctx: CanvasRenderingContext2D, x: number, baseY: number, w: number, rot: number, alpha: number) {
  const h = w * 0.8;
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.translate(x, baseY);
  ctx.rotate(rot);
  ctx.beginPath();
  ctx.moveTo(-w / 2, 0);
  ctx.lineTo(-w / 2, -h * 0.65);
  ctx.lineTo(-w / 4, -h * 0.3);
  ctx.lineTo(0, -h);
  ctx.lineTo(w / 4, -h * 0.3);
  ctx.lineTo(w / 2, -h * 0.65);
  ctx.lineTo(w / 2, 0);
  ctx.closePath();
  ctx.fillStyle = '#ffcf3f';
  ctx.fill();
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(2, w * 0.1);
  ctx.strokeStyle = INK;
  ctx.stroke();
  ctx.fillStyle = '#ff4d5e';
  ctx.beginPath();
  ctx.arc(0, -h * 0.22, w * 0.07, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.fillRect(-w * 0.38, -h * 0.12, w * 0.76, h * 0.07);
  ctx.restore();
}
