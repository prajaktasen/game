import * as B from '../sim/balance';
import { botGhostInput, botInput, botWantsPower, newBrain, type BotBrain } from '../sim/bot';
import { aliveBlobs, checkShowdown, createWorld, eliminate, getBlob, getGhost, spawnPickup, startShowdown, stepWorld, type SimEvent, type SimInput, type World } from '../sim/world';
import { getPower, grantPowers, usePower, type PowerId } from '../sim/powerups';
import { applyRandomPrank, EFFECT_INFO, type PrankId } from '../sim/pranks';
import { crownHolders } from '../shared/crown';
import type { Phase, PlayerStatus } from '../shared/protocol';
import type { KeyboardInput } from './keyboard';
import type { Player, Roster } from './roster';

export type RoundResult = { winnerId: string | null };

/** Per-player match stats, for the silly awards on the champion screen. */
export interface PlayerStats {
  kos: number;
  hardHits: number;
  /** Times this player ate goo and went Big. */
  bigs: number;
  hazards: number;
  falls: number;
}
export interface Award {
  icon: string;
  title: string;
  playerId: string;
  detail: string;
}

/**
 * Match flow: lobby → (countdown → playing → roundOver)×N → matchOver → lobby.
 * Owns the simulation world for the current round.
 */
export class Match {
  phase: Phase = 'lobby';
  /** Seconds left in timed phases (countdown, roundOver). */
  phaseT = 0;
  round = 0;
  winsToWin = 3;
  world: World | null = null;
  /** Player ids taking part in the current match (scoreboard order). */
  participants: string[] = [];
  lastResult: RoundResult | null = null;
  championId: string | null = null;
  /** Set when the round's winner is decided; the round keeps running briefly. */
  private endTimer = -1;
  private pendingWinner: string | null = null;
  private brains = new Map<string, BotBrain>();
  private inputs = new Map<string, SimInput>();
  private acc = 0;
  /** Real seconds of final-fall slow motion left. */
  slowmoT = 0;
  /** Real seconds of hit-stop (a tiny freeze on hard hits) left. */
  hitStopT = 0;
  /** Events from the sim since the last drain (for rendering, sounds, buzzes). */
  events: SimEvent[] = [];
  stats = new Map<string, PlayerStats>();

  constructor(
    private roster: Roster,
    private keyboard: KeyboardInput,
  ) {}

  get inMatch() {
    return this.phase !== 'lobby';
  }

  start(winsToWin: number) {
    this.winsToWin = winsToWin;
    for (const p of this.roster.list()) {
      p.wins = 0;
      p.waiting = false;
    }
    this.round = 0;
    this.championId = null;
    this.stats.clear();
    this.roster.matchRunning = true;
    this.nextRound();
  }

  backToLobby() {
    this.phase = 'lobby';
    this.world = null;
    this.roster.matchRunning = false;
    this.slowmoT = 0;
    this.championId = null;
    this.lastResult = null;
    // Scores reset, same players kept.
    for (const p of this.roster.list()) {
      p.waiting = false;
      p.wins = 0;
    }
    this.roster.changed();
  }

  /** Players who can be spawned into a new round. */
  private eligible(): Player[] {
    return this.roster.list().filter((p) => p.connected);
  }

  private nextRound() {
    const players = this.eligible();
    if (players.length < 2) {
      this.backToLobby();
      return;
    }
    for (const p of players) p.waiting = false;
    this.participants = [...new Set([...this.participants.filter((id) => this.roster.players.has(id)), ...players.map((p) => p.id)])];
    this.round++;
    this.world = createWorld(players.map((p) => p.id));
    grantPowers(this.world); // secret one-use power-ups, one per alive player
    this.brains.clear();
    for (const p of players) if (p.kind === 'bot') this.brains.set(p.id, newBrain());
    this.phase = 'countdown';
    this.phaseT = B.COUNTDOWN_TIME;
    this.endTimer = -1;
    this.pendingWinner = null;
    this.lastResult = null;
    this.acc = 0;
    this.slowmoT = 0;
    this.hitStopT = 0;
    this.roster.changed();
  }

  /** Start the next round now (host's Next Round button, or the big-screen fallback). Only valid on the round-over screen. */
  nextRoundNow() {
    if (this.phase === 'roundOver') this.nextRound();
  }

  /** Sim speed multiplier (1 normally, slow during the final-fall slow-mo). */
  get timeScale() {
    return this.slowmoT > 0 ? B.SHOWDOWN_SLOWMO_SCALE : 1;
  }

  /** Called every animation frame with real elapsed seconds. */
  update(dt: number) {
    dt = Math.min(dt, 0.25);
    switch (this.phase) {
      case 'countdown':
        this.phaseT -= dt;
        if (this.phaseT <= 0) {
          this.phase = 'playing';
          this.acc = 0;
        }
        break;
      case 'playing':
        if (this.hitStopT > 0) {
          // hit-stop: the whole sim freezes for a couple of frames after a hard hit
          this.hitStopT = Math.max(0, this.hitStopT - dt);
          break;
        }
        this.acc += dt * this.timeScale;
        this.slowmoT = Math.max(0, this.slowmoT - dt);
        while (this.acc >= B.SIM_DT && this.phase === 'playing' && this.hitStopT <= 0) {
          this.acc -= B.SIM_DT;
          this.fixedStep();
        }
        if (this.hitStopT > 0) this.acc = 0;
        break;
      default:
        break;
    }
  }

  private fixedStep() {
    const w = this.world!;
    const now = performance.now();
    // Remove blobs whose player left or stayed disconnected too long.
    for (const b of w.blobs) {
      if (b.status === 'out') continue;
      const p = this.roster.players.get(b.id);
      if (!p) eliminate(w, b.id, 'removed');
      else if (!p.connected && now - p.disconnectedAt > B.DISCONNECT_GRACE * 1000) eliminate(w, b.id, 'disconnected');
    }
    // Gather inputs.
    for (const b of w.blobs) {
      const p = this.roster.players.get(b.id);
      if (!p) continue;
      let inp: SimInput;
      const ghost = b.status === 'out' ? getGhost(w, b.id) : undefined;
      if (p.kind === 'bot') {
        const brain = this.brains.get(p.id) ?? newBrain();
        this.brains.set(p.id, brain);
        inp = ghost ? botGhostInput(w, ghost, brain) : botInput(w, b, brain);
      } else if (p.kind === 'keyboard') inp = this.keyboard.get(p.keyScheme ?? 'wasd');
      else inp = { x: p.input.x, y: p.input.y, b: p.input.b, h: p.input.h };
      this.inputs.set(b.id, inp);
    }
    // Power-up triggers from keyboard players and bots (phones send a message instead, see usePowerFor).
    for (const b of w.blobs) {
      const p = this.roster.players.get(b.id);
      if (!p || b.status !== 'alive' || !b.power) continue;
      if (p.kind === 'keyboard' && this.keyboard.takePower(p.keyScheme ?? 'wasd')) usePower(w, b.id);
      else if (p.kind === 'bot' && botWantsPower(w, b, this.brains.get(b.id) ?? newBrain())) usePower(w, b.id);
    }
    stepWorld(w, this.inputs, B.SIM_DT);
    checkShowdown(w);
    for (const e of w.events) this.track(e);
    this.events.push(...w.events);
    w.events.length = 0;

    // Round end: the moment one (or zero) blobs remain alive, the winner is locked in.
    if (this.endTimer < 0) {
      const alive = aliveBlobs(w);
      if (alive.length <= 1) {
        this.pendingWinner = alive[0]?.id ?? null;
        this.endTimer = B.ROUND_END_DELAY;
        // The final fall of a showdown gets a short slow-motion moment.
        if (w.showdown) this.slowmoT = B.SHOWDOWN_SLOWMO_TIME;
      }
    } else {
      this.endTimer -= B.SIM_DT;
      if (this.endTimer <= 0) this.finishRound();
    }
  }

  private finishRound() {
    const winner = this.pendingWinner ? this.roster.players.get(this.pendingWinner) : undefined;
    if (winner) winner.wins++;
    this.lastResult = { winnerId: winner?.id ?? null };
    if (winner && winner.wins >= this.winsToWin) {
      this.championId = winner.id;
      this.phase = 'matchOver';
      this.roster.matchRunning = false;
    } else {
      this.phase = 'roundOver';
    }
    this.roster.changed();
  }

  /** Players wearing the crown right now: most round wins this match (ties share it, nobody at 0 wins). */
  crownIds(): string[] {
    if (!this.inMatch) return [];
    return crownHolders(this.scoreboard().map((p) => ({ id: p.id, wins: p.wins })));
  }

  /** Players to show on the scoreboard, best first. */
  scoreboard(): Player[] {
    return this.participants
      .map((id) => this.roster.players.get(id))
      .filter((p): p is Player => !!p)
      .sort((a, b) => b.wins - a.wins);
  }

  private stat(id: string): PlayerStats {
    let s = this.stats.get(id);
    if (!s) this.stats.set(id, (s = { kos: 0, hardHits: 0, bigs: 0, hazards: 0, falls: 0 }));
    return s;
  }

  private track(e: SimEvent) {
    if (e.type === 'bump' && e.hard) {
      this.stat(e.by).hardHits++;
      this.hitStopT = Math.max(this.hitStopT, B.hitStopFrames(e.strength) / 60);
    }
    else if (e.type === 'fall') {
      this.stat(e.id).falls++;
      if (e.by && e.by !== e.id) this.stat(e.by).kos++;
    } else if (e.type === 'hazardDrop') this.stat(e.owner).hazards++;
    else if (e.type === 'eat' && !e.refill) this.stat(e.id).bigs++;
  }

  /** Fun end-of-match awards (only for categories someone actually scored in). */
  awards(): Award[] {
    const best = (f: (s: PlayerStats) => number, min: number) => {
      let id: string | null = null;
      let v = min;
      for (const [pid, s] of this.stats) {
        if (!this.roster.players.has(pid)) continue;
        if (f(s) > v) {
          v = f(s);
          id = pid;
        }
      }
      return id ? { id, v } : null;
    };
    const out: Award[] = [];
    const ko = best((s) => s.kos, 0);
    if (ko) out.push({ icon: '🥊', title: 'Knockout King', playerId: ko.id, detail: `${ko.v} knockout${ko.v === 1 ? '' : 's'}` });
    const big = best((s) => s.bigs, 0);
    if (big) out.push({ icon: '🍮', title: 'Goo Glutton', playerId: big.id, detail: `went Big ${big.v} time${big.v === 1 ? '' : 's'}` });
    const haunt = best((s) => s.hazards, 0);
    if (haunt) out.push({ icon: '👻', title: 'Top Haunter', playerId: haunt.id, detail: `${haunt.v} hazard${haunt.v === 1 ? '' : 's'}` });
    const fly = best((s) => s.falls, 0);
    if (fly) out.push({ icon: '🪂', title: 'Frequent Flyer', playerId: fly.id, detail: `fell ${fly.v} time${fly.v === 1 ? '' : 's'}` });
    return out;
  }

  // ---- debug-only helpers (host keyboard shortcuts in ?debug mode)

  /** Instantly knock out the Nth player (1-based, scoreboard order) so you can test ghost controls. Returns who, or null. */
  debugKnockOut(n: number): Player | null {
    const w = this.world;
    if (!w || this.phase !== 'playing') return null;
    const p = this.scoreboard()[n - 1];
    const b = p && getBlob(w, p.id);
    if (!p || !b || b.status !== 'alive') return null;
    eliminate(w, p.id, 'debug');
    this.events.push(...w.events);
    w.events.length = 0;
    return p;
  }

  /** Drop a pickup next to the first alive keyboard player (or anywhere if there isn't one). */
  debugSpawn(kind: 'goo' | 'gift') {
    const w = this.world;
    if (!w || this.phase !== 'playing') return;
    const kb = this.roster.list().find((p) => p.kind === 'keyboard' && getBlob(w, p.id)?.status === 'alive');
    const b = kb && getBlob(w, kb.id);
    if (b) spawnPickup(w, kind, b.x + b.fx * (b.radius + 70), b.y + b.fy * (b.radius + 70));
    else spawnPickup(w, kind);
    this.events.push(...w.events);
    w.events.length = 0;
  }

  /** Force a specific prank on the first alive keyboard player (debug). */
  debugPrank(id: PrankId) {
    const w = this.world;
    if (!w || this.phase !== 'playing') return;
    const kb = this.roster.list().find((p) => p.kind === 'keyboard' && getBlob(w, p.id)?.status === 'alive');
    const b = kb && getBlob(w, kb.id);
    if (b) applyRandomPrank(w, b, id);
    this.events.push(...w.events);
    w.events.length = 0;
  }

  /** A phone tapped its power-up chip. Only valid while playing; the sim checks the player is alive and holds one. */
  usePowerFor(id: string) {
    const w = this.world;
    if (!w || this.phase !== 'playing') return;
    usePower(w, id);
    this.events.push(...w.events);
    w.events.length = 0;
  }

  /** Debug: hand the first alive keyboard player a specific power-up. */
  debugGrantPower(id: PowerId) {
    const w = this.world;
    if (!w || this.phase !== 'playing') return;
    const kb = this.roster.list().find((p) => p.kind === 'keyboard' && getBlob(w, p.id)?.status === 'alive');
    const b = kb && getBlob(w, kb.id);
    if (b) b.power = id;
  }

  /** Debug: force the showdown now (frames all alive blobs if more than two). */
  debugShowdown() {
    const w = this.world;
    if (!w || this.phase !== 'playing' || aliveBlobs(w).length < 2) return;
    startShowdown(w);
    this.events.push(...w.events);
    w.events.length = 0;
  }

  /** Debug: give the Nth player (1-based, scoreboard order) a round win, capped just below the match target. */
  debugAddWin(n: number) {
    const p = this.scoreboard()[n - 1];
    if (!p || !this.inMatch) return;
    p.wins = Math.min(this.winsToWin - 1, p.wins + 1);
    this.roster.changed();
  }

  /** What a ghost bot is about to drop (for the renderer). */
  botHazard(id: string) {
    return this.brains.get(id)?.nextHazard;
  }

  drainEvents(): SimEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  statusFor(p: Player): PlayerStatus {
    const w = this.world;
    const blob = w ? getBlob(w, p.id) : undefined;
    const ghost = w ? getGhost(w, p.id) : undefined;
    let role: PlayerStatus['role'] = 'lobby';
    if (this.phase !== 'lobby') {
      if (p.waiting || !blob) role = 'waiting';
      else role = blob.status === 'out' ? 'ghost' : 'alive';
    }
    const winner = this.phase === 'matchOver' ? this.championId : this.lastResult?.winnerId;
    return {
      phase: this.phase,
      role,
      name: p.name,
      color: p.color,
      wins: p.wins,
      winsToWin: this.winsToWin,
      round: this.round,
      aliveCount: w ? aliveBlobs(w).length : 0,
      charge: blob?.charge ?? 0,
      dashCd: blob?.dashCd ?? 0,
      bigLeft: blob && blob.bigT > 0 ? blob.bigT : 0,
      bigMax: B.BIG_DURATION,
      effects: (blob?.effects ?? []).map((e) => ({ ...EFFECT_INFO[e.id], left: e.t, max: e.max })),
      hazardCd: ghost?.cd ?? 0,
      hazardCdMax: B.HAZARD_COOLDOWN,
      winner: winner ? (this.roster.players.get(winner)?.name ?? '') : '',
      isHost: this.roster.isHost(p.id),
      hostName: this.roster.host()?.name ?? '',
      canStart: this.roster.list().filter((q) => q.connected).length >= 2,
      crown: this.crownIds().includes(p.id),
      power: blob?.status === 'alive' && blob.power ? { icon: getPower(blob.power).icon, name: getPower(blob.power).name, tip: getPower(blob.power).tip } : null,
    };
  }
}
