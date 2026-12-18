import Peer, { type DataConnection } from 'peerjs';
import { PEER_ID_PREFIX } from '../shared/config';
import { randomRoomCode } from '../shared/util';
import type { ClientTransport, Connection, HostStatus, HostTransport } from './transport';

/** Uses the free public PeerJS cloud server (0.peerjs.com) for signaling only. */
const PEER_OPTIONS = { debug: 1 };

const hostPeerId = (code: string) => PEER_ID_PREFIX + code;

class PeerConnection implements Connection {
  readonly id: string;
  private closed = false;
  private closeCbs: (() => void)[] = [];
  constructor(private dc: DataConnection) {
    this.id = dc.connectionId;
    const fire = () => {
      if (this.closed) return;
      this.closed = true;
      this.closeCbs.forEach((cb) => cb());
    };
    dc.on('close', fire);
    dc.on('error', fire);
    // ICE failure is not always surfaced as 'close' by PeerJS; watch it directly.
    const pc = dc.peerConnection;
    if (pc) {
      pc.addEventListener('iceconnectionstatechange', () => {
        if (pc.iceConnectionState === 'failed' || pc.iceConnectionState === 'closed') fire();
      });
    }
  }
  send(msg: unknown) {
    if (this.closed || !this.dc.open) return;
    try {
      void this.dc.send(msg);
    } catch {
      /* channel went away between checks */
    }
  }
  onMessage(cb: (msg: unknown) => void) {
    this.dc.on('data', cb);
  }
  onClose(cb: () => void) {
    this.closeCbs.push(cb);
  }
  close() {
    this.dc.close();
  }
}

export class PeerHostTransport implements HostTransport {
  private peer: Peer | null = null;
  private connCbs: ((c: Connection) => void)[] = [];
  private statusCbs: ((s: HostStatus, d?: string) => void)[] = [];
  private destroyed = false;

  onConnection(cb: (c: Connection) => void) {
    this.connCbs.push(cb);
  }
  onStatus(cb: (s: HostStatus, d?: string) => void) {
    this.statusCbs.push(cb);
  }
  private status(s: HostStatus, d?: string) {
    this.statusCbs.forEach((cb) => cb(s, d));
  }

  async start(preferredCode?: string): Promise<string> {
    // Try the preferred code first (host page reload keeps the same room),
    // then fall back to fresh random codes if the id is taken.
    const candidates = [preferredCode, randomRoomCode(), randomRoomCode(), randomRoomCode(), randomRoomCode()].filter(
      Boolean,
    ) as string[];
    let lastErr = 'unknown error';
    for (const code of candidates) {
      this.status('connecting');
      try {
        await this.tryOpen(code);
        return code;
      } catch (e) {
        lastErr = String((e as Error).message ?? e);
        if (!lastErr.includes('unavailable-id')) break;
      }
    }
    this.status('error', lastErr);
    throw new Error(lastErr);
  }

  private tryOpen(code: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const peer = new Peer(hostPeerId(code), PEER_OPTIONS);
      let opened = false;
      peer.on('open', () => {
        opened = true;
        this.peer = peer;
        this.status('ready');
        resolve();
      });
      peer.on('error', (err: { type?: string; message?: string }) => {
        if (!opened) {
          peer.destroy();
          reject(new Error(`${err.type ?? 'error'}: ${err.message ?? ''}`));
          return;
        }
        // Errors about a single peer (e.g. peer-unavailable) are not fatal for the host.
        if (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error') {
          this.status('reconnecting', err.type);
        }
      });
      peer.on('disconnected', () => {
        // Lost the signaling server. Existing data channels keep working, but
        // new phones can't join until we reconnect.
        if (this.destroyed || peer.destroyed) return;
        this.status('reconnecting');
        setTimeout(() => {
          if (!this.destroyed && !peer.destroyed && peer.disconnected) peer.reconnect();
        }, 1000);
      });
      peer.on('connection', (dc) => {
        dc.on('open', () => {
          const c = new PeerConnection(dc);
          this.connCbs.forEach((cb) => cb(c));
        });
      });
    });
  }

  destroy() {
    this.destroyed = true;
    this.peer?.destroy();
  }
}

export class PeerClientTransport implements ClientTransport {
  private peer: Peer | null = null;

  private getPeer(): Promise<Peer> {
    if (this.peer && !this.peer.destroyed && this.peer.open) return Promise.resolve(this.peer);
    this.peer?.destroy();
    return new Promise((resolve, reject) => {
      const peer = new Peer(PEER_OPTIONS);
      this.peer = peer;
      peer.on('open', () => resolve(peer));
      peer.on('error', (err: { type?: string }) => reject(new Error(err.type ?? 'peer error')));
    });
  }

  async connect(roomCode: string, timeoutMs = 12000): Promise<Connection> {
    const peer = await this.getPeer();
    return new Promise((resolve, reject) => {
      const dc = peer.connect(hostPeerId(roomCode), { reliable: true, serialization: 'json' });
      const timer = setTimeout(() => {
        dc.close();
        reject(new Error('timeout'));
      }, timeoutMs);
      const onErr = (err: { type?: string }) => {
        if (err.type === 'peer-unavailable') {
          clearTimeout(timer);
          reject(new Error('room-not-found'));
        }
      };
      peer.on('error', onErr);
      dc.on('open', () => {
        clearTimeout(timer);
        peer.off('error', onErr);
        resolve(new PeerConnection(dc));
      });
    });
  }

  destroy() {
    this.peer?.destroy();
  }
}
