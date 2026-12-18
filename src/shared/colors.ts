/** Player palette: bright, saturated, readable against the arena. Up to 12 players. */
export const PLAYER_COLORS = [
  { name: 'Red', fill: '#ff4d5e' },
  { name: 'Blue', fill: '#3d8bff' },
  { name: 'Yellow', fill: '#ffd23f' },
  { name: 'Green', fill: '#3ddc5c' },
  { name: 'Purple', fill: '#a35cff' },
  { name: 'Orange', fill: '#ff8c2a' },
  { name: 'Pink', fill: '#ff6fcf' },
  { name: 'Cyan', fill: '#2fe0e0' },
  { name: 'Lime', fill: '#b6f23a' },
  { name: 'Brown', fill: '#b4703c' },
  { name: 'White', fill: '#f4f1ff' },
  { name: 'Navy', fill: '#4a4fd6' },
] as const;

export const MAX_PLAYERS = PLAYER_COLORS.length;

export function colorOf(idx: number): string {
  return PLAYER_COLORS[((idx % MAX_PLAYERS) + MAX_PLAYERS) % MAX_PLAYERS].fill;
}

/** Darken/lighten a #rrggbb color by a factor (0.7 = darker, 1.2 = lighter). */
export function shade(hex: string, f: number): string {
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(f > 1 ? v + (255 - v) * (f - 1) : v * f)));
  return `rgb(${c((n >> 16) & 255)},${c((n >> 8) & 255)},${c(n & 255)})`;
}
