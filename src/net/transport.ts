/**
 * Minimal networking abstraction so the game does not care whether it runs
 * over PeerJS, Trystero, a local loopback (tests) or anything else.
 *
 * Messages are JSON-serializable objects.
 */

export interface Connection {
  /** Unique per connection (not per player: a rejoining phone gets a new one). */
  readonly id: string;
  send(msg: unknown): void;
  onMessage(cb: (msg: unknown) => void): void;
  onClose(cb: () => void): void;
  close(): void;
}

export type HostStatus = 'connecting' | 'ready' | 'reconnecting' | 'error';

export interface HostTransport {
  /** Start hosting. Resolves with the room code once phones can join. */
  start(preferredCode?: string): Promise<string>;
  onConnection(cb: (conn: Connection) => void): void;
  onStatus(cb: (status: HostStatus, detail?: string) => void): void;
  destroy(): void;
}

export interface ClientTransport {
  /** Connect to a host's room. Rejects if the room cannot be reached. */
  connect(roomCode: string, timeoutMs?: number): Promise<Connection>;
  destroy(): void;
}
