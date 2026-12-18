import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as B from '../src/sim/balance';
import type { Match as MatchT } from '../src/host/match';

let Match: typeof MatchT;
let Roster: typeof import('../src/host/roster').Roster;
let KeyboardInput: typeof import('../src/host/keyboard').KeyboardInput;

beforeAll(async () => {
  vi.stubGlobal('window', { addEventListener() {} });
  ({ Match } = await import('../src/host/match'));
  ({ Roster } = await import('../src/host/roster'));
  ({ KeyboardInput } = await import('../src/host/keyboard'));
});

function setup(bots = 3) {
  const roster = new Roster();
  for (let i = 0; i < bots; i++) roster.addLocal('bot');
  const match = new Match(roster, new KeyboardInput());
  return { roster, match };
}
const tick = (m: MatchT, secs: number) => {
  for (let i = 0; i < Math.round(secs * 60); i++) m.update(1 / 60);
};
/** Knock everyone out except the first scoreboard player so the round ends. */
function finishRoundWithWinner(m: MatchT) {
  const keep = m.scoreboard()[0].id;
  for (const p of m.scoreboard()) if (p.id !== keep) m.world!.blobs.find((b) => b.id === p.id)!.status === 'alive' && m.debugKnockOut(m.scoreboard().findIndex((q) => q.id === p.id) + 1);
  tick(m, 10);
  return keep;
}

describe('match flow', () => {
  it('the round-over screen waits: it never advances by itself', () => {
    const { match } = setup();
    match.start(3);
    tick(match, B.COUNTDOWN_TIME + 0.2);
    expect(match.phase).toBe('playing');
    finishRoundWithWinner(match);
    expect(match.phase).toBe('roundOver');
    tick(match, 120); // two minutes of nobody touching anything
    expect(match.phase).toBe('roundOver');
    match.nextRoundNow();
    expect(match.phase).toBe('countdown');
    expect(match.round).toBe(2);
  });

  it('nextRoundNow does nothing outside the round-over screen', () => {
    const { match } = setup();
    match.start(3);
    match.nextRoundNow();
    expect(match.round).toBe(1);
    expect(match.phase).toBe('countdown');
  });

  it('a showdown final fall triggers slow motion, then it ends', () => {
    const { match } = setup(3);
    match.start(5);
    tick(match, B.COUNTDOWN_TIME + 0.2);
    match.debugKnockOut(3); // 3 -> 2 alive: showdown
    tick(match, 0.1);
    expect(match.world!.showdown).toBe(true);
    expect(match.timeScale).toBe(1);
    match.debugKnockOut(2);
    tick(match, 0.1);
    expect(match.timeScale).toBe(B.SHOWDOWN_SLOWMO_SCALE);
    tick(match, B.SHOWDOWN_SLOWMO_TIME + 0.2);
    expect(match.timeScale).toBe(1);
  });

  it('no slow motion when the round ends without a showdown', () => {
    const { match } = setup(2);
    match.start(5);
    tick(match, B.COUNTDOWN_TIME + 0.2);
    match.debugKnockOut(2);
    tick(match, 0.1);
    expect(match.world!.showdown).toBe(false);
    expect(match.timeScale).toBe(1);
  });

  it('crown follows round wins, and back-to-lobby resets scores but keeps players', () => {
    const { match, roster } = setup(3);
    match.start(3);
    expect(match.crownIds()).toEqual([]);
    match.debugAddWin(2);
    expect(match.crownIds()).toHaveLength(1);
    match.debugAddWin(2); // the scoreboard re-sorts: #1 is now the leader, #2 someone else
    expect(match.crownIds()).toHaveLength(2); // tie shares it
    match.backToLobby();
    expect(match.crownIds()).toEqual([]);
    expect(roster.list()).toHaveLength(3);
    expect(roster.list().every((p) => p.wins === 0)).toBe(true);
    expect(match.phase).toBe('lobby');
  });

  it('phone status carries host, canStart and crown info', () => {
    const { match, roster } = setup(2);
    const p = roster.list()[0];
    expect(match.statusFor(p).canStart).toBe(true);
    expect(match.statusFor(p).crown).toBe(false);
    match.start(3);
    match.debugAddWin(1);
    const leader = match.scoreboard()[0];
    expect(match.statusFor(leader).crown).toBe(true);
  });
});

describe('hit-stop', () => {
  it('freezes the sim briefly after a hard hit, then resumes', () => {
    const { match } = setup();
    match.start(3);
    tick(match, B.COUNTDOWN_TIME + 0.2);
    expect(match.phase).toBe('playing');
    match.hitStopT = 3 / 60;
    const t0 = match.world!.t;
    match.update(1 / 60);
    match.update(1 / 60);
    expect(match.world!.t).toBe(t0);
    tick(match, 0.2);
    expect(match.hitStopT).toBe(0);
    expect(match.world!.t).toBeGreaterThan(t0);
  });
});
