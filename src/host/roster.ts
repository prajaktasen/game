import type { Connection } from '../net/transport';
import { MAX_PLAYERS, PLAYER_COLORS } from '../shared/colors';
import { HOST_GRACE } from '../sim/balance';
import { GAME_NAME } from '../shared/config';
import {
  PROTOCOL_VERSION,
  parseClientMsg,
  type ClientMsg,
  type HazardKind,
  type HostMsg,
} from '../shared/protocol';
import { randomId } from '../shared/util';

export type PlayerKind = 'phone' | 'bot' | 'keyboard';

export interface PlayerInput {
  x: number;
  y: number;
  b: boolean;
  h: HazardKind;
}

export interface Player {
  id: string;
  name: string;
  color: number;
  kind: PlayerKind;
  conn: Connection | null;
  connected: boolean;
  /** performance.now() of the last message from this player's phone. */
  lastSeen: number;
  /** performance.now() when the player was last seen disconnecting. */
  disconnectedAt: number;
  wins: number;
  input: PlayerInput;
  /** Joined after the match started: plays from the next round. */
  waiting: boolean;
  keyScheme?: 'wasd' | 'arrows';
  /** Join order (1 = first to join the room). The earliest remaining phone becomes host if the host leaves. */
  joinSeq: number;
}

/** A phone that has not sent anything for this long is treated as disconnected. */
const SILENCE_TIMEOUT_MS = 3000;
/** In the lobby, players who stay disconnected this long are removed. */
const LOBBY_DROP_MS = 20000;

const BOT_NAMES = ['Wobbles', 'Gloop', 'Squishy', 'Blorp', 'Jellybean', 'Puddin', 'Mochi', 'Bloop', 'Gummy', 'Slurp', 'Dumpling', 'Noodle'];

export class Roster {
  readonly players = new Map<string, Player>();
  private changeCbs: (() => void)[] = [];
  private msgCbs: ((p: Player, m: ClientMsg) => void)[] = [];
  /** Is a match in progress? Controls whether new joiners must wait for the next round. */
  matchRunning = false;
  /** Name/color changes are refused while this returns true (from match start until back in the lobby). */
  profileLocked: () => boolean = () => false;
  /** Every open phone connection, joined or not (they all get live color updates). */
  private conns = new Set<Connection>();
  /** The HOST: a normal player (always a phone) who also gets Start / Next Round / Back to Lobby buttons. */
  hostId: string | null = null;
  private seq = 0;
  private hostCbs: ((newHost: Player, hadHost: boolean) => void)[] = [];

  onChange(cb: () => void) {
    this.changeCbs.push(cb);
  }
  /** Gameplay messages (input) from a known player. */
  onPlayerMessage(cb: (p: Player, m: ClientMsg) => void) {
    this.msgCbs.push(cb);
  }
  /** Called when the host role moves to another player (`hadHost` = false for the very first host). */
  onHostChange(cb: (newHost: Player, hadHost: boolean) => void) {
    this.hostCbs.push(cb);
  }

  host(): Player | undefined {
    return this.hostId ? this.players.get(this.hostId) : undefined;
  }

  isHost(id: string) {
    return this.hostId === id;
  }

  /**
   * Keep the host role valid. The first phone to join becomes host. If the host stays
   * disconnected (or is removed) past HOST_GRACE, the earliest-joined remaining phone takes over.
   * A host that comes back after losing the role is just a normal player. Returns true if it changed.
   */
  updateHost(now: number): boolean {
    const cur = this.host();
    if (cur && (cur.connected || now - cur.disconnectedAt <= HOST_GRACE * 1000)) return false;
    const next = this.list()
      .filter((p) => p.kind === 'phone' && p.connected && p.id !== cur?.id)
      .sort((a, b) => a.joinSeq - b.joinSeq)[0];
    if (!next) {
      if (!cur && this.hostId) {
        this.hostId = null;
        return true;
      }
      return false; // nobody better: the disconnected host keeps the role
    }
    const hadHost = this.hostId !== null;
    this.hostId = next.id;
    this.hostCbs.forEach((cb) => cb(next, hadHost));
    return true;
  }

  changed() {
    this.updateHost(performance.now());
    this.changeCbs.forEach((cb) => cb());
    this.broadcastColors();
  }

  takenColors(): number[] {
    return this.list().map((p) => p.color);
  }

  private broadcastColors() {
    const msg: HostMsg = { t: 'colors', taken: this.takenColors() };
    for (const c of this.conns) c.send(msg);
  }

  list(): Player[] {
    return [...this.players.values()];
  }

  freeColor(preferred: number, exceptId?: string): number {
    const used = new Set(this.list().filter((p) => p.id !== exceptId).map((p) => p.color));
    if (preferred >= 0 && preferred < MAX_PLAYERS && !used.has(preferred)) return preferred;
    for (let i = 0; i < MAX_PLAYERS; i++) if (!used.has(i)) return i;
    return 0;
  }

  private uniqueName(name: string, exceptId?: string): string {
    const base = name.trim() || 'Blob';
    const taken = new Set(this.list().filter((p) => p.id !== exceptId).map((p) => p.name.toLowerCase()));
    if (!taken.has(base.toLowerCase())) return base;
    for (let i = 2; ; i++) {
      const n = `${base.slice(0, 10)}${i}`;
      if (!taken.has(n.toLowerCase())) return n;
    }
  }

  private newPlayer(id: string, kind: PlayerKind, name: string, color: number): Player {
    return {
      id,
      kind,
      name: this.uniqueName(name, id),
      color: this.freeColor(color),
      conn: null,
      connected: true,
      lastSeen: performance.now(),
      disconnectedAt: 0,
      wins: 0,
      input: { x: 0, y: 0, b: false, h: 'bomb' },
      waiting: this.matchRunning,
      joinSeq: ++this.seq,
    };
  }

  addLocal(kind: 'bot' | 'keyboard', keyScheme?: 'wasd' | 'arrows'): Player | null {
    if (this.players.size >= MAX_PLAYERS) return null;
    const used = new Set(this.list().map((p) => p.name));
    const name =
      kind === 'keyboard'
        ? keyScheme === 'arrows' ? 'Arrows' : 'WASD'
        : BOT_NAMES.find((n) => !used.has(n)) ?? 'Bot';
    const p = this.newPlayer(`${kind}-${randomId(6)}`, kind, name, -1);
    p.keyScheme = keyScheme;
    this.players.set(p.id, p);
    this.changed();
    return p;
  }

  remove(id: string) {
    const p = this.players.get(id);
    if (!p) return;
    p.conn?.close();
    this.players.delete(id);
    this.changed();
  }

  send(p: Player, msg: HostMsg) {
    if (p.connected) p.conn?.send(msg);
  }

  /** A phone opened a data channel. It must say hello before it is a player. */
  handleConnection(conn: Connection) {
    let player: Player | null = null;
    this.conns.add(conn);
    conn.send({ t: 'colors', taken: this.takenColors() } satisfies HostMsg);
    conn.onMessage((raw) => {
      const msg = parseClientMsg(raw);
      if (!msg) return;
      if (!player) {
        if (msg.t !== 'hello') return;
        player = this.handleHello(conn, msg);
        return;
      }
      // Ignore a stale connection that has been replaced by a newer one.
      if (player.conn !== conn) return;
      player.lastSeen = performance.now();
      if (!player.connected) this.markConnected(player);
      this.handleMessage(player, msg);
    });
    conn.onClose(() => {
      this.conns.delete(conn);
      if (player && player.conn === conn) this.markDisconnected(player);
    });
  }

  private handleHello(conn: Connection, msg: Extract<ClientMsg, { t: 'hello' }>): Player | null {
    if (msg.v !== PROTOCOL_VERSION) {
      conn.send({ t: 'reject', reason: 'Version mismatch: reload both the big screen and your phone.' } satisfies HostMsg);
      return null;
    }
    const pid = msg.pid || randomId();
    let p = this.players.get(pid);
    if (p && p.kind === 'phone') {
      // Rejoin: rebind the blob to the new connection.
      if (p.conn && p.conn !== conn) p.conn.close();
      p.conn = conn;
      this.markConnected(p);
    } else {
      if (this.players.size >= MAX_PLAYERS) {
        conn.send({ t: 'reject', reason: `The game is full (${MAX_PLAYERS} players max).` } satisfies HostMsg);
        return null;
      }
      p = this.newPlayer(pid, 'phone', msg.name, msg.color);
      p.conn = conn;
      this.players.set(pid, p);
    }
    p.lastSeen = performance.now();
    conn.send({ t: 'welcome', pid: p.id, name: p.name, color: p.color, game: GAME_NAME } satisfies HostMsg);
    this.changed();
    return p;
  }

  private handleMessage(p: Player, msg: ClientMsg) {
    switch (msg.t) {
      case 'profile': {
        if (!this.profileLocked()) {
          if (msg.name !== undefined) p.name = this.uniqueName(msg.name, p.id);
          // Keep the current color if the requested one was just taken by someone else.
          if (msg.color !== undefined && msg.color !== p.color) {
            const free = this.freeColor(msg.color, p.id);
            if (free === msg.color) p.color = free;
          }
        }
        // Always answer, so the phone snaps back to what the host actually has.
        this.send(p, { t: 'welcome', pid: p.id, name: p.name, color: p.color, game: GAME_NAME });
        this.changed();
        break;
      }
      case 'in':
        p.input.x = msg.x;
        p.input.y = msg.y;
        p.input.b = msg.b === 1;
        if (msg.h) p.input.h = msg.h;
        break;
    }
    this.msgCbs.forEach((cb) => cb(p, msg));
  }

  private markConnected(p: Player) {
    if (p.connected) return;
    p.connected = true;
    p.disconnectedAt = 0;
    this.changed();
  }

  private markDisconnected(p: Player) {
    if (!p.connected) return;
    p.connected = false;
    p.disconnectedAt = performance.now();
    p.input.x = p.input.y = 0;
    p.input.b = false;
    this.changed();
  }

  /** Call regularly: detects silent phones and drops long-gone lobby players. */
  tick(now: number, inLobby: boolean) {
    for (const p of this.list()) {
      if (p.kind !== 'phone') continue;
      if (!p.connected && inLobby && now - p.disconnectedAt > LOBBY_DROP_MS) {
        this.remove(p.id);
        continue;
      }
      if (p.connected && now - p.lastSeen > SILENCE_TIMEOUT_MS) this.markDisconnected(p);
    }
    if (this.updateHost(now)) this.changed();
  }

  colorName(p: Player) {
    return PLAYER_COLORS[p.color].name;
  }
}
