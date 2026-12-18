import { describe, expect, it } from 'vitest';
import { isValidHostAction } from '../src/host/hostFlow';
import { Roster } from '../src/host/roster';
import { HOST_GRACE } from '../src/sim/balance';
import { PROTOCOL_VERSION, parseClientMsg } from '../src/shared/protocol';
import type { Connection } from '../src/net/transport';

function fakeConn() {
  let onMsg: (m: unknown) => void = () => {};
  let onClose: () => void = () => {};
  return {
    id: Math.random().toString(36),
    sent: [] as unknown[],
    send(m: unknown) { this.sent.push(m); },
    onMessage(cb: (m: unknown) => void) { onMsg = cb; },
    onClose(cb: () => void) { onClose = cb; },
    close() {},
    emit(m: unknown) { onMsg(m); },
    drop() { onClose(); },
  };
}
type FC = ReturnType<typeof fakeConn>;

function join(roster: Roster, pid: string, name = pid): FC {
  const c = fakeConn();
  roster.handleConnection(c as unknown as Connection);
  c.emit({ t: 'hello', v: PROTOCOL_VERSION, pid, name, color: -1 });
  return c;
}
/** Disconnect a phone and pretend it happened at time `at` (ms). */
function disconnect(roster: Roster, c: FC, pid: string, at: number) {
  c.drop();
  roster.players.get(pid)!.disconnectedAt = at;
}

describe('host assignment', () => {
  it('the first phone to join is the host', () => {
    const r = new Roster();
    join(r, 'a');
    join(r, 'b');
    expect(r.hostId).toBe('a');
    expect(r.isHost('a')).toBe(true);
    expect(r.isHost('b')).toBe(false);
  });

  it('bots and keyboard players are never the host', () => {
    const r = new Roster();
    r.addLocal('keyboard', 'wasd');
    r.addLocal('bot');
    expect(r.hostId).toBeNull();
    join(r, 'a');
    expect(r.hostId).toBe('a');
  });

  it('announces only when the role MOVES, not for the first host', () => {
    const r = new Roster();
    const seen: [string, boolean][] = [];
    r.onHostChange((p, had) => seen.push([p.id, had]));
    const a = join(r, 'a');
    join(r, 'b');
    expect(seen).toEqual([['a', false]]);
    disconnect(r, a, 'a', 0);
    r.updateHost(HOST_GRACE * 1000 + 1);
    expect(seen).toEqual([['a', false], ['b', true]]);
  });
});

describe('host reassignment', () => {
  it('keeps the host during the grace period', () => {
    const r = new Roster();
    const a = join(r, 'a');
    join(r, 'b');
    disconnect(r, a, 'a', 1000);
    expect(r.updateHost(1000 + HOST_GRACE * 1000 - 1)).toBe(false);
    expect(r.hostId).toBe('a');
  });

  it('passes to the player who joined earliest among the remaining, after the grace period', () => {
    const r = new Roster();
    const a = join(r, 'a');
    join(r, 'b');
    join(r, 'c');
    disconnect(r, a, 'a', 1000);
    expect(r.updateHost(1000 + HOST_GRACE * 1000 + 1)).toBe(true);
    expect(r.hostId).toBe('b');
  });

  it('skips remaining players who are themselves disconnected', () => {
    const r = new Roster();
    const a = join(r, 'a');
    const b = join(r, 'b');
    join(r, 'c');
    disconnect(r, b, 'b', 0);
    disconnect(r, a, 'a', 0);
    r.updateHost(HOST_GRACE * 1000 + 1);
    expect(r.hostId).toBe('c');
  });

  it('a host who rejoins after losing the role is a normal player', () => {
    const r = new Roster();
    const a = join(r, 'a');
    join(r, 'b');
    disconnect(r, a, 'a', 0);
    r.updateHost(HOST_GRACE * 1000 + 1);
    expect(r.hostId).toBe('b');
    join(r, 'a'); // same saved identity
    expect(r.hostId).toBe('b');
    expect(r.isHost('a')).toBe(false);
  });

  it('a host who rejoins within the grace period keeps the role', () => {
    const r = new Roster();
    const a = join(r, 'a');
    join(r, 'b');
    disconnect(r, a, 'a', 0);
    join(r, 'a');
    r.updateHost(HOST_GRACE * 1000 + 1);
    expect(r.hostId).toBe('a');
  });

  it('a removed host is replaced immediately', () => {
    const r = new Roster();
    join(r, 'a');
    join(r, 'b');
    r.remove('a');
    expect(r.hostId).toBe('b');
  });

  it('with nobody else around, the disconnected host keeps the role', () => {
    const r = new Roster();
    const a = join(r, 'a');
    disconnect(r, a, 'a', 0);
    r.updateHost(HOST_GRACE * 1000 + 1);
    expect(r.hostId).toBe('a');
  });

  it('the last host leaving clears the role, and the next joiner becomes host', () => {
    const r = new Roster();
    join(r, 'a');
    r.remove('a');
    expect(r.hostId).toBeNull();
    join(r, 'z');
    expect(r.hostId).toBe('z');
  });
});

describe('host actions are validated', () => {
  const ok = (a: Parameters<typeof isValidHostAction>[0], o: Partial<Parameters<typeof isValidHostAction>[1]> = {}) =>
    isValidHostAction(a, { senderIsHost: true, phase: 'lobby', connectedPlayers: 3, ...o });

  it('ignores anyone who is not the host', () => {
    expect(ok('hostStart', { senderIsHost: false })).toBe(false);
    expect(ok('hostNextRound', { senderIsHost: false, phase: 'roundOver' })).toBe(false);
    expect(ok('hostBackToLobby', { senderIsHost: false, phase: 'matchOver' })).toBe(false);
  });
  it('start needs the lobby and 2+ connected players', () => {
    expect(ok('hostStart')).toBe(true);
    expect(ok('hostStart', { connectedPlayers: 1 })).toBe(false);
    expect(ok('hostStart', { phase: 'playing' })).toBe(false);
  });
  it('next round only on the round-over screen, back to lobby only after the match', () => {
    expect(ok('hostNextRound', { phase: 'roundOver' })).toBe(true);
    expect(ok('hostNextRound', { phase: 'playing' })).toBe(false);
    expect(ok('hostBackToLobby', { phase: 'matchOver' })).toBe(true);
    expect(ok('hostBackToLobby', { phase: 'roundOver' })).toBe(false);
  });
  it('the messages parse from the wire and unknown ones are dropped', () => {
    expect(parseClientMsg({ t: 'hostStart', junk: 1 })).toEqual({ t: 'hostStart' });
    expect(parseClientMsg({ t: 'hostNextRound' })).toEqual({ t: 'hostNextRound' });
    expect(parseClientMsg({ t: 'hostBackToLobby' })).toEqual({ t: 'hostBackToLobby' });
    expect(parseClientMsg({ t: 'hostDestroyEverything' })).toBeNull();
  });
});
