import { PeerClientTransport } from '../net/peerjsTransport';
import type { ClientTransport, Connection } from '../net/transport';
import type { ClientMsg, HostMsg } from '../shared/protocol';

export type LinkState = 'connecting' | 'connected' | 'reconnecting' | 'not-found';

/** If the host is silent this long, assume the connection is dead and reconnect. */
const HOST_SILENCE_MS = 4000;

/**
 * Keeps a connection to the host alive: connects, detects drops (close events
 * and silence) and reconnects with backoff.
 */
export class HostLink {
  private transport: ClientTransport = new PeerClientTransport();
  private conn: Connection | null = null;
  private lastMsg = 0;
  private attempts = 0;
  private stopped = false;
  private connecting = false;

  onState: (s: LinkState, detail?: string) => void = () => {};
  onOpen: () => void = () => {};
  onMessage: (m: HostMsg) => void = () => {};

  constructor(private room: string) {
    setInterval(() => {
      if (this.conn && performance.now() - this.lastMsg > HOST_SILENCE_MS) this.drop();
    }, 1000);
  }

  get connected() {
    return !!this.conn;
  }

  send(msg: ClientMsg) {
    this.conn?.send(msg);
  }

  start() {
    void this.connectLoop();
  }

  stop() {
    this.stopped = true;
    this.conn?.close();
    this.transport.destroy();
  }

  private drop() {
    if (!this.conn) return;
    const c = this.conn;
    this.conn = null;
    c.close();
    if (!this.stopped) {
      this.onState('reconnecting');
      void this.connectLoop();
    }
  }

  private async connectLoop() {
    if (this.connecting) return;
    this.connecting = true;
    while (!this.stopped && !this.conn) {
      this.onState(this.attempts === 0 ? 'connecting' : 'reconnecting');
      try {
        const conn = await this.transport.connect(this.room);
        this.attempts = 0;
        this.conn = conn;
        this.lastMsg = performance.now();
        conn.onMessage((raw) => {
          if (this.conn !== conn) return;
          this.lastMsg = performance.now();
          this.onMessage(raw as HostMsg);
        });
        conn.onClose(() => {
          if (this.conn === conn) this.drop();
        });
        this.onState('connected');
        this.onOpen();
      } catch (e) {
        this.attempts++;
        const msg = String((e as Error).message ?? e);
        if (msg === 'room-not-found') this.onState('not-found');
        // Fresh signaling peer on repeated failures (it may have died).
        if (this.attempts % 3 === 0) {
          this.transport.destroy();
          this.transport = new PeerClientTransport();
        }
        await new Promise((r) => setTimeout(r, Math.min(5000, 800 * this.attempts)));
      }
    }
    this.connecting = false;
  }
}
