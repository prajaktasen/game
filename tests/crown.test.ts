import { describe, expect, it } from 'vitest';
import { crownHolders, newlyCrowned } from '../src/shared/crown';

const P = (...w: number[]) => w.map((wins, i) => ({ id: 'p' + i, wins }));

describe('crown holders', () => {
  it('nobody wears a crown while everyone has 0 wins', () => {
    expect(crownHolders(P(0, 0, 0))).toEqual([]);
    expect(crownHolders([])).toEqual([]);
  });
  it('the single leader wears it', () => {
    expect(crownHolders(P(0, 2, 1))).toEqual(['p1']);
  });
  it('tied leaders all wear one', () => {
    expect(crownHolders(P(1, 1, 0))).toEqual(['p0', 'p1']);
    expect(crownHolders(P(2, 2, 2))).toEqual(['p0', 'p1', 'p2']);
  });
  it('a tie at 0 is not a tie for the lead, but 1-1 is', () => {
    expect(crownHolders(P(0, 0))).toEqual([]);
    expect(crownHolders(P(1, 1))).toEqual(['p0', 'p1']);
  });
  it('the lead can change hands', () => {
    expect(crownHolders(P(2, 1))).toEqual(['p0']);
    expect(crownHolders(P(2, 3))).toEqual(['p1']);
  });
});

describe('crown change banner', () => {
  it('announces only players who newly hold the crown', () => {
    expect(newlyCrowned([], ['a'])).toEqual(['a']);
    expect(newlyCrowned(['a'], ['a'])).toEqual([]);
    expect(newlyCrowned(['a'], ['b'])).toEqual(['b']);
    expect(newlyCrowned(['a'], ['a', 'b'])).toEqual(['b']);
    expect(newlyCrowned(['a', 'b'], ['b'])).toEqual([]);
    expect(newlyCrowned(['a'], [])).toEqual([]);
  });
});
