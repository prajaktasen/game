import { HAZARD_KINDS, type HazardKind } from '../shared/protocol';
import type { SimInput } from '../sim/world';

const SCHEMES = {
  wasd: { up: ['KeyW'], down: ['KeyS'], left: ['KeyA'], right: ['KeyD'], btn: ['Space', 'ShiftLeft'], cycle: ['KeyE', 'KeyQ'], power: ['KeyR'] },
  arrows: { up: ['ArrowUp'], down: ['ArrowDown'], left: ['ArrowLeft'], right: ['ArrowRight'], btn: ['Slash', 'ShiftRight'], cycle: ['Period', 'Comma'], power: ['Quote'] },
} as const;

/** Debug keyboard players: two local schemes sharing one keyboard. */
export class KeyboardInput {
  private down = new Set<string>();
  /** Selected ghost hazard per scheme (cycled with E / .). */
  readonly hazard: Record<keyof typeof SCHEMES, HazardKind> = { wasd: 'bomb', arrows: 'bomb' };
  /** Keyboard-player keys are only captured while this returns true. */
  capture: () => boolean = () => true;
  /** Power-up key presses waiting to be consumed (R for WASD, ' for arrows). */
  private powerPressed = new Set<keyof typeof SCHEMES>();

  /** Did this scheme press its power-up key since the last call? */
  takePower(scheme: keyof typeof SCHEMES): boolean {
    return this.powerPressed.delete(scheme);
  }

  constructor() {
    const all = new Set<string>(Object.values(SCHEMES).flatMap((s) => Object.values(s).flat()));
    window.addEventListener('keydown', (e) => {
      if (!e.repeat) {
        for (const k of Object.keys(SCHEMES) as (keyof typeof SCHEMES)[]) {
          if ((SCHEMES[k].cycle as readonly string[]).includes(e.code)) {
            this.hazard[k] = HAZARD_KINDS[(HAZARD_KINDS.indexOf(this.hazard[k]) + 1) % HAZARD_KINDS.length];
          }
          if ((SCHEMES[k].power as readonly string[]).includes(e.code)) this.powerPressed.add(k);
        }
      }
      this.down.add(e.code);
      if (all.has(e.code) && this.capture()) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => this.down.clear());
  }

  get(scheme: keyof typeof SCHEMES): SimInput {
    const s = SCHEMES[scheme];
    const any = (codes: readonly string[]) => codes.some((c) => this.down.has(c));
    const x = (any(s.right) ? 1 : 0) - (any(s.left) ? 1 : 0);
    const y = (any(s.down) ? 1 : 0) - (any(s.up) ? 1 : 0);
    const l = Math.hypot(x, y) || 1;
    return { x: x / l, y: y / l, b: any(s.btn), h: this.hazard[scheme] };
  }
}
