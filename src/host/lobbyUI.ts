import QRCode from 'qrcode';
import { colorOf } from '../shared/colors';
import { GAME_NAME } from '../shared/config';
import { escapeHtml } from '../shared/util';
import { renderAvatar } from '../render/blobArt';
import type { Roster } from './roster';

export const MIN_PLAYERS = 2;

export interface LobbyCallbacks {
  onStart(): void;
  onWinsChange(n: number): void;
  onAddBot(): void;
  onAddKeyboard(scheme: 'wasd' | 'arrows'): void;
  onRemove(id: string): void;
}

export class LobbyUI {
  readonly el: HTMLDivElement;
  private listEl: HTMLDivElement;
  private startBtn: HTMLButtonElement;
  private startHint: HTMLDivElement;
  private winsEl: HTMLSpanElement;
  private statusEl: HTMLDivElement;
  private avatars = new Map<string, HTMLCanvasElement>();

  constructor(
    parent: HTMLElement,
    private roster: Roster,
    private cb: LobbyCallbacks,
    private debug: boolean,
    private winsToWin: number,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'lobby';
    const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
    this.el.innerHTML = `
      <div class="lobby-left">
        <h1 class="logo">${escapeHtml(GAME_NAME)}</h1>
        <div class="tagline">Bump your friends off the blob platform!</div>
        <div class="join-card">
          <div class="qr-wrap"><canvas class="qr"></canvas></div>
          <div class="join-text">
            <div class="small">Scan to join, or open</div>
            <div class="join-url"></div>
            <div class="small">room code</div>
            <div class="room-code">····</div>
          </div>
        </div>
        ${isLocal ? `<div class="warn">⚠️ This page is open on <b>localhost</b>, so phones can't use the QR code. Open it using your computer's network address instead (Vite prints it as <b>Network:</b>).</div>` : ''}
        <div class="net-status"></div>
      </div>
      <div class="lobby-right">
        <div class="players-head"><span>Players</span><span class="count"></span></div>
        <div class="players"></div>
        <div class="settings">
          <span>First to</span>
          <button class="round-btn" data-d="-1">−</button>
          <span class="wins">${winsToWin}</span>
          <button class="round-btn" data-d="1">+</button>
          <span>wins</span>
        </div>
        <button class="start-btn">START!</button>
        <div class="start-hint"></div>
        ${
          debug
            ? `<div class="debug-panel"><b>Debug</b>
                <button data-dbg="bot">+ Bot</button>
                <button data-dbg="wasd">+ Keyboard (WASD + Space)</button>
                <button data-dbg="arrows">+ Keyboard (Arrows + /)</button>
                <div class="debug-hint">🤖 Bots play by themselves. ⌨️ Keyboard players are you: WASD to move, hold Space to charge, release to dash.</div>
              </div>`
            : ''
        }
      </div>`;
    parent.appendChild(this.el);
    this.listEl = this.el.querySelector('.players')!;
    this.startBtn = this.el.querySelector('.start-btn')!;
    this.startHint = this.el.querySelector('.start-hint')!;
    this.winsEl = this.el.querySelector('.wins')!;
    this.statusEl = this.el.querySelector('.net-status')!;

    this.startBtn.addEventListener('click', () => this.tryStart());
    this.el.querySelectorAll<HTMLButtonElement>('.round-btn').forEach((b) =>
      b.addEventListener('click', () => {
        this.winsToWin = Math.max(1, Math.min(10, this.winsToWin + Number(b.dataset.d)));
        this.winsEl.textContent = String(this.winsToWin);
        cb.onWinsChange(this.winsToWin);
      }),
    );
    this.el.querySelectorAll<HTMLButtonElement>('[data-dbg]').forEach((b) =>
      b.addEventListener('click', () => {
        const k = b.dataset.dbg!;
        if (k === 'bot') cb.onAddBot();
        else cb.onAddKeyboard(k as 'wasd' | 'arrows');
        b.blur();
      }),
    );
    this.listEl.addEventListener('click', (e) => {
      const id = (e.target as HTMLElement).closest<HTMLElement>('[data-remove]')?.dataset.remove;
      if (id) cb.onRemove(id);
    });
    this.refresh();
  }

  tryStart() {
    if (this.canStart()) this.cb.onStart();
  }

  canStart() {
    return this.roster.list().filter((p) => p.connected).length >= MIN_PLAYERS;
  }

  setRoom(code: string, joinUrl: string) {
    this.el.querySelector('.room-code')!.textContent = code;
    this.el.querySelector('.join-url')!.textContent = joinUrl.replace(/^https?:\/\//, '');
    const canvas = this.el.querySelector<HTMLCanvasElement>('.qr')!;
    void QRCode.toCanvas(canvas, joinUrl, {
      margin: 1,
      width: 240,
      color: { dark: '#1a1026', light: '#fff8e7' },
      errorCorrectionLevel: 'M',
    });
  }

  setNetStatus(text: string, bad = false) {
    this.statusEl.textContent = text;
    this.statusEl.classList.toggle('bad', bad);
  }

  show(v: boolean) {
    this.el.style.display = v ? '' : 'none';
  }

  /** Re-render the player list (call when the roster changes). */
  refresh() {
    const players = this.roster.list();
    this.el.querySelector('.count')!.textContent = `${players.length} / 12`;
    this.listEl.innerHTML = '';
    const keep = new Map<string, HTMLCanvasElement>();
    if (players.length === 0) {
      this.listEl.innerHTML = `<div class="empty">Waiting for blobs to join…</div>`;
    }
    for (const p of players) {
      const card = document.createElement('div');
      card.className = 'player-card' + (p.connected ? '' : ' offline');
      card.style.setProperty('--pc', colorOf(p.color));
      const canvas = this.avatars.get(p.id) ?? document.createElement('canvas');
      canvas.className = 'avatar';
      keep.set(p.id, canvas);
      card.appendChild(canvas);
      const info = document.createElement('div');
      info.className = 'pinfo';
      const tag = p.kind === 'bot' ? '🤖 bot' : p.kind === 'keyboard' ? '⌨️ keyboard' : p.connected ? '📱' : '📵 reconnecting…';
      info.innerHTML = `<div class="pname">${escapeHtml(p.name)}${this.roster.isHost(p.id) ? ' <span class="host-badge">HOST</span>' : ''}</div><div class="ptag">${tag}${p.waiting ? ' · next round' : ''}</div>`;
      card.appendChild(info);
      if (p.kind !== 'phone' || this.debug) {
        const x = document.createElement('button');
        x.className = 'remove';
        x.dataset.remove = p.id;
        x.textContent = '×';
        x.title = 'Remove';
        card.appendChild(x);
      }
      this.listEl.appendChild(card);
    }
    this.avatars = keep;
    const ok = this.canStart();
    this.startBtn.disabled = !ok;
    const host = this.roster.host();
    this.startHint.textContent = !ok
      ? `Need at least ${MIN_PLAYERS} players to start`
      : host
        ? `${host.name} (host) taps “Start Game” on their phone · or click START / press Enter here · M mutes sound`
        : 'Click START or press Enter · M mutes sound';
  }

  /** Animate the avatars (googly eyes wobble). */
  animate(time: number) {
    if (this.el.style.display === 'none') return;
    for (const [id, canvas] of this.avatars) {
      const p = this.roster.players.get(id);
      if (p) renderAvatar(canvas, colorOf(p.color), time + id.length);
    }
  }
}
