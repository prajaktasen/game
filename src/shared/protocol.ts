/**
 * Every network message exchanged between the host (big screen) and the
 * controllers (phones). Keep this the single source of truth.
 *
 * Messages are plain JSON objects with a short `t` (type) field.
 */

export const PROTOCOL_VERSION = 5;

export type Phase = 'lobby' | 'countdown' | 'playing' | 'roundOver' | 'matchOver';

export type HazardKind = 'bomb' | 'bounce' | 'ice';
export const HAZARD_KINDS: HazardKind[] = ['bomb', 'bounce', 'ice'];

/** What a controller's player is currently doing, as far as the phone UI cares. */
export type Role =
  | 'lobby'      // waiting in the lobby for the match to start
  | 'waiting'    // joined mid-match, will play from the next round
  | 'alive'      // has a blob on the arena
  | 'ghost';     // eliminated this round: sabotage time

// ---------------------------------------------------------------- phone → host

export interface HelloMsg {
  t: 'hello';
  v: number;            // PROTOCOL_VERSION
  pid: string;          // persistent player id (sessionStorage) for rejoining
  name: string;
  color: number;        // preferred palette index, -1 = no preference
}
/** Change name and/or color (palette index). Only allowed in the lobby, before the match starts. */
export interface ProfileMsg { t: 'profile'; name?: string; color?: number }
/**
 * Controller input. x/y is the joystick in [-1, 1] (y down), b is the main button.
 * `h` is the selected hazard while ghosting. Sent on change and as a heartbeat.
 */
export interface InputMsg { t: 'in'; x: number; y: number; b: 0 | 1; h?: HazardKind }

/**
 * Host-only actions, sent from the host player's phone. The big screen ignores them
 * unless the sender is the current host (and the game is in the matching phase).
 */
export interface HostStartMsg { t: 'hostStart' }
export interface HostNextRoundMsg { t: 'hostNextRound' }
export interface HostBackToLobbyMsg { t: 'hostBackToLobby' }
export type HostActionMsg = HostStartMsg | HostNextRoundMsg | HostBackToLobbyMsg;

/** Use the secret power-up the phone holds (the host validates that it has one). */
export interface UsePowerMsg { t: 'usePower' }

export type ClientMsg = HelloMsg | ProfileMsg | InputMsg | HostActionMsg | UsePowerMsg;

// ---------------------------------------------------------------- host → phone

/** Join accepted, or the result of a profile change (the host has the final say on name/color). */
export interface WelcomeMsg { t: 'welcome'; pid: string; name: string; color: number; game: string }
/**
 * Palette indexes currently taken by joined players (including the receiver's own).
 * Sent to every connected phone, joined or not, whenever the roster changes,
 * so color selectors can skip taken colors live.
 */
export interface ColorsMsg { t: 'colors'; taken: number[] }
export interface RejectMsg { t: 'reject'; reason: string }

/** Per-player status pushed to each phone at a few Hz. */
export interface PlayerStatus {
  phase: Phase;
  role: Role;
  name: string;
  color: number;
  wins: number;
  winsToWin: number;
  round: number;
  aliveCount: number;
  /** Dash charge 0..1 (alive). */
  charge: number;
  /** Seconds of dash cooldown left (alive). */
  dashCd: number;
  /** Seconds of the Big size-up left, and its full length (alive). 0 = not Big. */
  bigLeft: number;
  bigMax: number;
  /** Active prank effects on this player's blob (alive). */
  effects: { icon: string; name: string; left: number; max: number }[];
  /** Seconds until the next hazard can be dropped (ghost). */
  hazardCd: number;
  hazardCdMax: number;
  /** Name of the last round's winner, or '' (roundOver / matchOver). */
  winner: string;
  /** This player is the HOST (gets the Start / Next Round / Back to Lobby buttons). */
  isHost: boolean;
  /** Name of the current host, or '' if there is none (debug games without phones). */
  hostName: string;
  /** Enough players are connected to start a match (host's Start button). */
  canStart: boolean;
  /** This player currently wears the match-leader crown. */
  crown: boolean;
  /** The secret power-up this player holds (only ever sent to its owner), or null. */
  power: { icon: string; name: string; tip: string } | null;
}
export interface StatusMsg { t: 'status'; s: PlayerStatus }
/** Ask the phone to vibrate (got hit, fell, ...). */
/** `snd`: which little sound the phone may play too (only if its player switched phone sounds on). */
export interface BuzzMsg { t: 'buzz'; ms: number; snd?: 'hit' | 'fall' }

export type HostMsg = WelcomeMsg | RejectMsg | ColorsMsg | StatusMsg | BuzzMsg;

// ---------------------------------------------------------------- validation

const clamp1 = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? Math.max(-1, Math.min(1, n)) : 0);
const str = (s: unknown, max: number) => (typeof s === 'string' ? s.slice(0, max) : '');

export const MAX_NAME_LEN = 12;

/** Defensive parse of anything a phone sends. Returns null for garbage. */
export function parseClientMsg(raw: unknown): ClientMsg | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  switch (m.t) {
    case 'hello':
      return {
        t: 'hello',
        v: typeof m.v === 'number' ? m.v : 0,
        pid: str(m.pid, 40),
        name: str(m.name, MAX_NAME_LEN),
        color: typeof m.color === 'number' ? m.color | 0 : -1,
      };
    case 'profile':
      return {
        t: 'profile',
        name: m.name === undefined ? undefined : str(m.name, MAX_NAME_LEN),
        color: typeof m.color === 'number' ? m.color | 0 : undefined,
      };
    case 'usePower':
      return { t: 'usePower' };
    case 'hostStart':
    case 'hostNextRound':
    case 'hostBackToLobby':
      return { t: m.t };
    case 'in': {
      const h = HAZARD_KINDS.includes(m.h as HazardKind) ? (m.h as HazardKind) : undefined;
      return { t: 'in', x: clamp1(m.x), y: clamp1(m.y), b: m.b ? 1 : 0, h };
    }
  }
  return null;
}
