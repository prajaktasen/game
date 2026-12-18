import { CHARGE_TIME } from '../sim/balance';
import { colorOf, shade } from '../shared/colors';
import { HAZARD_KINDS, type HazardKind, type PlayerStatus } from '../shared/protocol';
import { INK } from '../render/blobArt';

const FONT = `'Trebuchet MS', 'Arial Rounded MT Bold', system-ui, sans-serif`;

export interface PadInput {
  x: number;
  y: number;
  b: boolean;
  /** Selected ghost hazard. */
  h: HazardKind;
}

const HAZARD_INFO: Record<HazardKind, { icon: string; name: string; tip: string }> = {
  bomb: { icon: '💣', name: 'BOMB', tip: 'blows blobs away' },
  bounce: { icon: '🦘', name: 'BOUNCE PAD', tip: 'launches blobs' },
  ice: { icon: '❄️', name: 'ICE', tip: 'makes blobs slide' },
};

/**
 * The in-game phone UI, drawn on one canvas:
 * left half = floating virtual joystick, right half = one big button.
 * Multi-touch via pointer events: each half tracks its own pointer id.
 */
export class PlayUI {
  readonly input: PadInput = { x: 0, y: 0, b: false, h: 'bomb' };
  /** Called immediately when the button goes down/up (sent right away, no waiting for the next tick). */
  onButton: (down: boolean) => void = () => {};
  /** Called when the player taps their secret power-up chip. */
  onPower: () => void = () => {};
  /** performance.now() of the last power tap (hides the chip right away, before the host confirms). */
  private powerUsedAt = -1e9;

  private ctx: CanvasRenderingContext2D;
  private w = 0;
  private h = 0;
  private dpr = 1;
  private stick = { id: -1, ox: 0, oy: 0, x: 0, y: 0 };
  private btnId = -1;
  private status: PlayerStatus | null = null;
  private statusAt = 0;
  /** Local estimate of when the current charge began (ms), or -1. */
  private chargeFrom = -1;
  /** When the host says the dash cooldown ends (ms, performance.now clock). */
  private cdEndAt = 0;
  /** When the host says the ghost hazard cooldown ends. */
  private hazardEndAt = 0;
  private fullBuzzed = false;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    canvas.addEventListener('pointerup', (e) => this.up(e));
    canvas.addEventListener('pointercancel', (e) => this.up(e));
    canvas.addEventListener('lostpointercapture', (e) => this.up(e));
  }

  /** Joystick knob travel in CSS px. */
  private selectorRect() {
    return { x: this.w / 2 + 16, y: 56, w: this.w / 2 - 32, h: 52 };
  }

  private inSelector(x: number, y: number) {
    const r = this.selectorRect();
    return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
  }

  private get stickR() {
    return Math.max(45, Math.min(this.w, this.h) * 0.17);
  }

  private down(e: PointerEvent) {
    e.preventDefault();
    const { x, y } = this.pos(e);
    if (this.status?.role === 'ghost' && x >= this.w / 2 && this.inSelector(x, y)) {
      // Tap-to-cycle hazard selector (doesn't press the button).
      this.input.h = HAZARD_KINDS[(HAZARD_KINDS.indexOf(this.input.h) + 1) % HAZARD_KINDS.length];
      navigator.vibrate?.(10);
      return;
    }
    if (this.status?.role === 'alive' && this.status.power && this.status.phase === 'playing' && x >= this.w / 2 && this.inSelector(x, y)) {
      // Tap the secret power-up chip: use it (doesn't dash).
      this.powerUsedAt = performance.now();
      navigator.vibrate?.(30);
      this.onPower();
      return;
    }
    if (x < this.w / 2) {
      if (this.stick.id !== -1) return;
      this.stick = { id: e.pointerId, ox: x, oy: y, x, y };
      this.updateStick();
    } else {
      if (this.btnId !== -1) return;
      this.btnId = e.pointerId;
      this.setButton(true);
    }
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      /* not all browsers allow it for every pointer */
    }
  }

  private move(e: PointerEvent) {
    if (e.pointerId !== this.stick.id) return;
    e.preventDefault();
    const { x, y } = this.pos(e);
    this.stick.x = x;
    this.stick.y = y;
    // Drag the origin along if the finger goes way past the rim (feels better than a hard wall).
    const R = this.stickR;
    const dx = x - this.stick.ox;
    const dy = y - this.stick.oy;
    const d = Math.hypot(dx, dy);
    if (d > R * 1.6) {
      this.stick.ox = x - (dx / d) * R * 1.6;
      this.stick.oy = y - (dy / d) * R * 1.6;
    }
    this.updateStick();
  }

  private up(e: PointerEvent) {
    if (e.pointerId === this.stick.id) {
      this.stick.id = -1;
      this.input.x = 0;
      this.input.y = 0;
    } else if (e.pointerId === this.btnId) {
      this.btnId = -1;
      this.setButton(false);
    }
  }

  /** Release everything (e.g. when the screen changes or the page is hidden). */
  reset() {
    this.stick.id = -1;
    this.input.x = this.input.y = 0;
    if (this.btnId !== -1) {
      this.btnId = -1;
      this.setButton(false);
    }
  }

  private setButton(down: boolean) {
    if (this.input.b === down) return;
    this.input.b = down;
    if (down) {
      this.chargeFrom = performance.now();
      this.fullBuzzed = false;
    } else {
      if (this.chargeFrom >= 0 && this.status?.role === 'alive') navigator.vibrate?.(15);
      this.chargeFrom = -1;
    }
    this.onButton(down);
  }

  private updateStick() {
    const R = this.stickR;
    let dx = (this.stick.x - this.stick.ox) / R;
    let dy = (this.stick.y - this.stick.oy) / R;
    const d = Math.hypot(dx, dy);
    if (d > 1) {
      dx /= d;
      dy /= d;
    }
    this.input.x = Math.round(dx * 100) / 100;
    this.input.y = Math.round(dy * 100) / 100;
  }

  private pos(e: PointerEvent) {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  setStatus(s: PlayerStatus) {
    this.status = s;
    this.statusAt = performance.now();
    if (s.dashCd > 0) this.cdEndAt = this.statusAt + s.dashCd * 1000;
    this.hazardEndAt = this.statusAt + s.hazardCd * 1000;
  }

  /** Estimated charge 0..1 right now (host sends charge only ~10x/s). */
  private chargeNow(now: number): number {
    const s = this.status;
    if (!this.input.b || !s || s.role !== 'alive' || s.phase !== 'playing') return 0;
    // The host only starts charging once the dash cooldown is over.
    const from = Math.max(this.chargeFrom, this.cdEndAt);
    if (now < from) return 0;
    return Math.min(1, (now - from) / 1000 / CHARGE_TIME);
  }

  private resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (w !== this.w || h !== this.h || dpr !== this.dpr) {
      this.w = w;
      this.h = h;
      this.dpr = dpr;
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
  }

  draw(now: number) {
    this.resize();
    const { ctx, w, h } = this;
    const s = this.status;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!s) return;
    const color = colorOf(s.color);
    const alive = s.role === 'alive';
    const ghost = s.role === 'ghost';

    // halves
    ctx.fillStyle = 'rgba(255,255,255,0.04)';
    ctx.fillRect(0, 0, w / 2, h);
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.setLineDash([8, 10]);
    ctx.beginPath();
    ctx.moveTo(w / 2, 50);
    ctx.lineTo(w / 2, h - 10);
    ctx.stroke();
    ctx.setLineDash([]);

    this.drawTopInfo(s, color);

    // ---- joystick
    const R = this.stickR;
    const active = this.stick.id !== -1;
    const ox = active ? this.stick.ox : w / 4;
    const oy = active ? this.stick.oy : h * 0.6;
    ctx.globalAlpha = alive || ghost ? 1 : 0.35;
    ctx.beginPath();
    ctx.arc(ox, oy, R, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.stroke();
    const kx = ox + this.input.x * R;
    const ky = oy + this.input.y * R;
    ctx.beginPath();
    ctx.arc(kx, ky, R * 0.5, 0, Math.PI * 2);
    ctx.fillStyle = ghost ? 'rgba(255,255,255,0.5)' : color;
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = INK;
    ctx.stroke();
    if (!active) this.label(ghost ? 'MOVE GHOST' : 'MOVE', w / 4, oy + R + 30, 18, 'rgba(255,248,231,0.6)');
    ctx.globalAlpha = 1;

    if (ghost) {
      this.drawGhostButton(s, now);
      this.drawOverlay(s);
      return;
    }

    // ---- big button
    const bx = (w * 3) / 4;
    // keep the big button below the power-up chip (which ends at about y = 120)
    const br = Math.max(40, Math.min(w / 4 - 16, h * 0.33, (h - 136) / 2));
    const by = Math.max(h * 0.58, 124 + br);
    const charge = this.chargeNow(now);
    if (charge >= 1 && !this.fullBuzzed) {
      this.fullBuzzed = true;
      navigator.vibrate?.(25);
    }
    const cdLeft = Math.max(0, (this.cdEndAt - now) / 1000);
    const ready = alive && s.phase === 'playing' && cdLeft <= 0;
    const pressed = this.input.b;
    const squish = pressed ? 0.9 - charge * 0.08 : 1;
    ctx.save();
    ctx.translate(bx, by + (pressed ? 4 : 0));
    ctx.scale(1 + (1 - squish) * 0.5, squish);
    ctx.beginPath();
    ctx.arc(0, 8, br, 0, Math.PI * 2);
    ctx.fillStyle = INK;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, pressed ? 6 : 0, br, 0, Math.PI * 2);
    const g = ctx.createRadialGradient(-br * 0.3, -br * 0.35, br * 0.1, 0, 0, br);
    const base = ready || pressed ? color : '#8c84a0';
    g.addColorStop(0, shade(base, 1.35));
    g.addColorStop(1, shade(base, 0.8));
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.restore();
    // charge ring
    if (charge > 0) {
      ctx.beginPath();
      ctx.arc(bx, by, br + 14, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * charge);
      ctx.lineWidth = 12;
      ctx.lineCap = 'round';
      ctx.strokeStyle = charge >= 1 ? '#ff4d5e' : '#ffcf3f';
      ctx.stroke();
      ctx.lineCap = 'butt';
    }
    // cooldown sweep
    if (alive && cdLeft > 0 && s.phase === 'playing') {
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.arc(bx, by, br, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, cdLeft / 0.75));
      ctx.closePath();
      ctx.fillStyle = 'rgba(26,16,38,0.35)';
      ctx.fill();
    }
    const btnText = charge >= 1 ? 'RELEASE!' : pressed ? 'CHARGING' : 'DASH';
    this.label(btnText, bx, by + 10, Math.max(20, br * 0.3), '#fff8e7');
    if (alive && !pressed) this.label('hold · release', bx, by + br * 0.45, 14, 'rgba(255,248,231,0.85)', 3);

    // ---- secret power-up chip: drawn last so nothing covers it
    if (alive && s.power && now - this.powerUsedAt > 800) this.drawPowerChip(s, now);

    // ---- overlays
    this.drawOverlay(s);
  }

  private drawPowerChip(s: PlayerStatus, now: number) {
    const { ctx } = this;
    const r = this.selectorRect();
    const p = s.power!;
    const ready = s.phase === 'playing';
    const pulse = ready ? 1 + Math.sin(now / 160) * 0.03 : 1;
    ctx.save();
    ctx.translate(r.x + r.w / 2, r.y + r.h / 2);
    ctx.scale(pulse, pulse);
    const g = ctx.createLinearGradient(0, -r.h / 2, 0, r.h / 2);
    g.addColorStop(0, ready ? '#ffe98a' : '#c9c2d6');
    g.addColorStop(1, ready ? '#ffcf3f' : '#a59db8');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.roundRect(-r.w / 2, -r.h / 2, r.w, r.h, 16);
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `28px ${FONT}`;
    ctx.fillText(p.icon, -r.w / 2 + 12, 2);
    ctx.font = `900 17px ${FONT}`;
    ctx.fillStyle = INK;
    ctx.fillText(p.name, -r.w / 2 + 52, -9);
    ctx.font = `bold 12px ${FONT}`;
    ctx.fillStyle = '#5a4a70';
    ctx.fillText(ready ? p.tip : 'ready when the round starts', -r.w / 2 + 52, 10);
    ctx.textAlign = 'right';
    ctx.font = `900 13px ${FONT}`;
    ctx.fillStyle = INK;
    ctx.fillText(ready ? 'TAP!' : '', r.w / 2 - 10, 0);
    ctx.restore();
    ctx.textBaseline = 'alphabetic';
  }

  private drawGhostButton(s: PlayerStatus, now: number) {
    const { ctx, w, h } = this;
    // hazard selector chip (tap to cycle)
    const r = this.selectorRect();
    const info = HAZARD_INFO[this.input.h];
    ctx.fillStyle = '#fff8e7';
    ctx.beginPath();
    ctx.roundRect(r.x, r.y, r.w, r.h, 16);
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.font = `28px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.fillText(info.icon, r.x + 12, r.y + 36);
    ctx.font = `900 18px ${FONT}`;
    ctx.fillStyle = INK;
    ctx.fillText(info.name, r.x + 54, r.y + 23);
    ctx.font = `bold 13px ${FONT}`;
    ctx.fillStyle = '#5a4a70';
    ctx.fillText(info.tip, r.x + 54, r.y + 41);
    ctx.textAlign = 'right';
    ctx.font = `bold 13px ${FONT}`;
    ctx.fillText('tap ⟳', r.x + r.w - 10, r.y + 32);
    // dots showing which of the three is selected
    HAZARD_KINDS.forEach((k, i) => {
      ctx.beginPath();
      ctx.arc(r.x + r.w / 2 - 14 + i * 14, r.y + r.h + 9, 4, 0, Math.PI * 2);
      ctx.fillStyle = k === this.input.h ? '#ffcf3f' : 'rgba(255,255,255,0.3)';
      ctx.fill();
    });

    // drop button
    const bx = (w * 3) / 4;
    const by = h * 0.66;
    const br = Math.max(40, Math.min(w / 4 - 20, h * 0.25));
    const left = Math.max(0, (this.hazardEndAt - now) / 1000);
    const ready = left <= 0 && s.phase === 'playing';
    const pressed = this.input.b;
    ctx.beginPath();
    ctx.arc(bx, by + 7, br, 0, Math.PI * 2);
    ctx.fillStyle = INK;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(bx, by + (pressed ? 5 : 0), br, 0, Math.PI * 2);
    ctx.fillStyle = ready ? 'rgba(233,228,255,0.95)' : '#6d6680';
    ctx.fill();
    ctx.setLineDash([10, 8]);
    ctx.lineWidth = 5;
    ctx.strokeStyle = ready ? colorOf(s.color) : INK;
    ctx.stroke();
    ctx.setLineDash([]);
    if (!ready && s.hazardCdMax > 0) {
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.arc(bx, by, br, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, left / s.hazardCdMax));
      ctx.closePath();
      ctx.fillStyle = 'rgba(26,16,38,0.45)';
      ctx.fill();
    }
    this.label(ready ? `DROP ${info.icon}` : `${Math.ceil(left)}…`, bx, by + 10, Math.max(20, br * 0.32), '#fff8e7');
  }

  private label(text: string, x: number, y: number, size: number, color: string, stroke = 6) {
    const { ctx } = this;
    ctx.font = `900 ${size}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    ctx.lineWidth = stroke;
    ctx.strokeStyle = INK;
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }

  private drawTopInfo(s: PlayerStatus, color: string) {
    const { ctx, w } = this;
    // left: Big timer bar (lime, only while Big) + prank effect icons with mini timer bars
    const mw = Math.min(180, w * 0.34);
    if (s.bigLeft > 0) {
      const frac = Math.max(0, Math.min(1, s.bigLeft / Math.max(0.1, s.bigMax)));
      const low = s.bigLeft < 2 && Math.sin(performance.now() / 55) > 0;
      ctx.font = `bold 14px ${FONT}`;
      ctx.textAlign = 'left';
      ctx.fillStyle = '#fff8e7';
      ctx.fillText(`BIG! ${s.bigLeft.toFixed(1)}s`, 14, 22);
      ctx.fillStyle = INK;
      ctx.beginPath();
      ctx.roundRect(14, 30, mw, 14, 7);
      ctx.fill();
      ctx.fillStyle = low ? '#ff4d5e' : '#b8f03c';
      ctx.beginPath();
      ctx.roundRect(16, 32, Math.max(6, (mw - 4) * frac), 10, 5);
      ctx.fill();
    }
    let ey = s.bigLeft > 0 ? 52 : 14;
    for (const e of s.effects) {
      ctx.font = '18px sans-serif';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#fff';
      ctx.fillText(e.icon, 14, ey + 15);
      ctx.fillStyle = INK;
      ctx.beginPath();
      ctx.roundRect(40, ey + 6, mw - 26, 8, 4);
      ctx.fill();
      ctx.fillStyle = '#ff6fcf';
      ctx.beginPath();
      ctx.roundRect(41, ey + 7, Math.max(4, (mw - 28) * Math.max(0, Math.min(1, e.left / Math.max(0.1, e.max))), 4), 6, 3);
      ctx.fill();
      ey += 24;
    }
    // center: role
    const roleText =
      s.phase === 'roundOver' || s.phase === 'matchOver' ? '' : s.role === 'alive'
        ? s.phase === 'countdown' ? 'GET READY!' : 'ALIVE'
        : s.role === 'ghost' ? "👻 You're out, now sabotage!" : s.role === 'waiting' ? 'NEXT ROUND' : '';
    if (s.crown) this.label("👑 You have the crown! Everyone's coming for you.", w / 2, 51, 13, '#ffcf3f', 4);
    this.label(roleText, w / 2, 32, s.role === 'ghost' ? Math.min(22, w / 26) : 22, s.role === 'alive' ? color : '#fff8e7', 5);
    // right: wins
    ctx.font = `bold 14px ${FONT}`;
    ctx.textAlign = 'right';
    ctx.fillStyle = '#fff8e7';
    ctx.fillText(`ROUND ${s.round} · ${s.aliveCount} left`, w - 14, 22);
    for (let k = 0; k < s.winsToWin; k++) {
      ctx.beginPath();
      ctx.arc(w - 20 - (s.winsToWin - 1 - k) * 18, 37, 6.5, 0, Math.PI * 2);
      ctx.fillStyle = k < s.wins ? '#ffcf3f' : 'rgba(255,255,255,0.2)';
      ctx.fill();
    }
  }

  private drawOverlay(s: PlayerStatus) {
    const { ctx, w, h } = this;
    let big = '';
    let small = '';
    if (s.phase === 'roundOver') {
      big = s.winner ? (s.winner === s.name ? 'YOU WON THE ROUND!' : `${s.winner} wins the round`) : 'DRAW!';
      small = s.isHost ? 'Tap Next Round when everyone is ready' : 'Waiting for host…';
    } else if (s.phase === 'matchOver') {
      big = s.winner === s.name ? '🏆 YOU ARE THE CHAMPION! 🏆' : `${s.winner} is the champion!`;
      small = s.isHost ? 'Tap Back to Lobby to play again' : 'Waiting for host…';
    } else if (s.role === 'waiting') {
      big = 'You join next round!';
      small = 'Watch the big screen';
    }
    if (!big) return;
    ctx.fillStyle = 'rgba(23,13,43,0.72)';
    ctx.fillRect(0, h * 0.2, w, 110);
    this.label(big, w / 2, h * 0.2 + 52, Math.min(34, w / 18), '#ffcf3f', 7);
    if (small) this.label(small, w / 2, h * 0.2 + 88, 16, '#fff8e7', 4);
  }
}
