/** Crown rules (pure, unit tested). The crown is purely visual: no gameplay effect. */

/**
 * Ids wearing the crown: everyone tied for the most round wins, but only if that
 * is at least 1. Nobody wears it while everybody has 0 wins.
 */
export function crownHolders(players: { id: string; wins: number }[]): string[] {
  const best = players.reduce((m, p) => Math.max(m, p.wins), 0);
  if (best < 1) return [];
  return players.filter((p) => p.wins === best).map((p) => p.id);
}

/** Who is wearing the crown now but was not before ("took the crown!" banner). */
export function newlyCrowned(prev: string[], next: string[]): string[] {
  const had = new Set(prev);
  return next.filter((id) => !had.has(id));
}
