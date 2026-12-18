import { colorOf, MAX_PLAYERS, PLAYER_COLORS } from '../shared/colors';
import { AUDIO, SoundManager } from '../audio';
import { GAME_NAME } from '../shared/config';
import { MAX_NAME_LEN, PROTOCOL_VERSION, type HostMsg, type PlayerStatus } from '../shared/protocol';
import { escapeHtml } from '../shared/util';
import { renderAvatar } from '../render/blobArt';
import { loadIdentity, saveIdentity, type Identity } from './identity';
import { HostLink, type LinkState } from './link';
import { PlayUI } from './playUI';

type Screen = 'connecting' | 'join' | 'play' | 'reject';

/** Send input at most this often while it is changing (~60 Hz). */
const INPUT_MIN_INTERVAL_MS = 16;
/** Re-send the current input at least this often (heartbeat). */
const HEARTBEAT_MS = 250;
/** Wait this long after the last keystroke before sending a name change. */
const NAME_DEBOUNCE_MS = 350;

export function startController(root: HTMLElement, room: string) {
  document.body.classList.add('controller');
  const id: Identity = loadIdentity(room);
  let status: PlayerStatus | null = null;
  let screen: Screen = 'connecting';
  let linkState: LinkState = 'connecting';
  /** Colors held by joined players (from the host, live). Includes our own once joined. */
  let taken = new Set<number>();

  root.innerHTML = `
    <div class="ctl">
      <div class="ctl-bar"><span class="ctl-game">${escapeHtml(GAME_NAME)}</span><span class="ctl-room">Room ${room}</span><span class="ctl-net"></span><button class="ctl-fs" title="Fullscreen">⛶</button></div>
      <section class="scr scr-connecting">
        <div class="spinner"></div>
        <div class="conn-text">Connecting to room <b>${room}</b>…</div>
        <div class="conn-help"></div>
      </section>
      <section class="scr scr-join">
        <div class="picker">
          <button class="arrow arrow-left" aria-label="Previous color">◀</button>
          <canvas class="avatar-big"></canvas>
          <button class="arrow arrow-right" aria-label="Next color">▶</button>
        </div>
        <div class="color-name"></div>
        <input class="name-input" maxlength="${MAX_NAME_LEN}" placeholder="Your name" autocomplete="off" autocapitalize="words" spellcheck="false" />
        <button class="btn btn-big btn-join">JOIN!</button>
        <div class="joined-msg">✅ You're in! You can change your name and color until the game starts.</div>
        <div class="host-you">You are the HOST</div>
        <button class="btn btn-big btn-start">Start Game</button>
        <div class="host-hint"></div>
      </section>
      <section class="scr scr-play">
        <canvas class="pad"></canvas>
        <div class="host-overlay"><button class="btn btn-big btn-host-action"></button></div>
      </section>
      <section class="scr scr-reject"><div class="reject-text"></div><button class="btn" onclick="location.reload()">Try again</button></section>
    </div>`;

  const $ = <T extends HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
  const nameInput = $<HTMLInputElement>('.name-input');
  const avatar = $<HTMLCanvasElement>('.scr-join .avatar-big');
  nameInput.value = id.name;

  const link = new HostLink(room);
  const pad = new PlayUI($<HTMLCanvasElement>('.pad'));

  function show(s: Screen) {
    if (s !== 'play' && screen === 'play') pad.reset();
    screen = s;
    document.body.classList.toggle('playing', s === 'play');
    root.querySelectorAll<HTMLElement>('.scr').forEach((el) => el.classList.toggle('active', el.classList.contains(`scr-${s}`)));
    if (s === 'join') refreshJoin();
  }

  // ---- color selector
  /** Colors we can't pick: everyone else's. */
  function blocked(c: number) {
    return taken.has(c) && !(id.joined && c === id.color);
  }
  function firstFree() {
    for (let c = 0; c < MAX_PLAYERS; c++) if (!taken.has(c)) return c;
    return 0;
  }
  /** Next free color in direction dir (+1 / -1), skipping taken ones. */
  function step(dir: 1 | -1): number {
    const from = id.color < 0 ? 0 : id.color;
    for (let k = 1; k <= MAX_PLAYERS; k++) {
      const c = (((from + dir * k) % MAX_PLAYERS) + MAX_PLAYERS) % MAX_PLAYERS;
      if (!blocked(c)) return c;
    }
    return from;
  }
  function pickColor(dir: 1 | -1) {
    const c = step(dir);
    if (c === id.color) return;
    id.color = c;
    saveIdentity(room, id);
    if (id.joined) link.send({ t: 'profile', color: c });
    navigator.vibrate?.(8);
    refreshJoin();
  }
  $('.arrow-left').addEventListener('click', () => pickColor(-1));
  $('.arrow-right').addEventListener('click', () => pickColor(1));

  function refreshJoin() {
    $('.color-name').textContent = id.color >= 0 ? PLAYER_COLORS[id.color % MAX_PLAYERS].name : '';
    const others = [...Array(MAX_PLAYERS).keys()].some((c) => c !== id.color && !blocked(c));
    $<HTMLButtonElement>('.arrow-left').disabled = !others;
    $<HTMLButtonElement>('.arrow-right').disabled = !others;
    $('.btn-join').style.display = id.joined ? 'none' : '';
    $('.joined-msg').style.display = id.joined ? '' : 'none';
    refreshHostUI();
  }

  /** Host-only buttons (Start Game / Next Round / Back to Lobby) and the "waiting for host" notes. */
  function refreshHostUI() {
    const s = status;
    const inLobby = !s || s.phase === 'lobby';
    const isHost = !!s?.isHost && id.joined;
    $('.host-you').style.display = id.joined && isHost ? '' : 'none';
    if (isHost && inLobby) $('.joined-msg').style.display = 'none'; // keep the landscape lobby compact for the host
    const start = $<HTMLButtonElement>('.btn-start');
    start.style.display = id.joined && isHost && inLobby ? '' : 'none';
    start.disabled = !s?.canStart;
    const hint = $('.host-hint');
    if (!id.joined || !s || !inLobby) hint.style.display = 'none';
    else {
      hint.style.display = '';
      hint.textContent = isHost
        ? s.canStart ? 'Everyone in? Tap Start Game!' : 'Waiting for at least 2 players to join…'
        : s.hostName ? `Waiting for ${s.hostName} (host) to start…` : 'Waiting for the game to start…';
    }
    // between rounds / after the match the host gets one big button
    const act = $<HTMLButtonElement>('.btn-host-action');
    const showAct = !!s && isHost && (s.phase === 'roundOver' || s.phase === 'matchOver');
    $('.host-overlay').style.display = showAct ? '' : 'none';
    if (!showAct) act.disabled = false; // ready again for the next time
    if (showAct) {
      const text = s!.phase === 'roundOver' ? 'Next Round' : 'Back to Lobby';
      if (act.textContent !== text) {
        act.textContent = text;
        act.disabled = false;
      }
    }
  }
  $('.btn-start').addEventListener('click', () => {
    navigator.vibrate?.(15);
    link.send({ t: 'hostStart' });
  });
  $('.btn-host-action').addEventListener('click', () => {
    if (!status) return;
    navigator.vibrate?.(15);
    (document.querySelector('.btn-host-action') as HTMLButtonElement).disabled = true; // until the phase changes
    link.send({ t: status.phase === 'roundOver' ? 'hostNextRound' : 'hostBackToLobby' });
  });

  function updateNet() {
    const net = $('.ctl-net');
    net.textContent = linkState === 'connected' ? '🟢' : '🟠 reconnecting…';
    if (screen === 'connecting') {
      $('.conn-text').innerHTML =
        linkState === 'not-found'
          ? `Can't find room <b>${room}</b> (yet). Retrying…`
          : `Connecting to room <b>${room}</b>…`;
      $('.conn-help').innerHTML =
        linkState === 'not-found'
          ? 'Check that the code matches the big screen and that the big screen is still open.'
          : linkState === 'reconnecting'
            ? 'Still trying… If this never connects, the Wi-Fi may block device-to-device traffic. Try putting everyone on a phone hotspot.'
            : '';
    }
  }

  function sendHello() {
    link.send({ t: 'hello', v: PROTOCOL_VERSION, pid: id.pid, name: id.name, color: id.color });
  }

  link.onState = (s) => {
    linkState = s;
    if (s !== 'connected' && !id.joined) show('connecting');
    updateNet();
  };
  link.onOpen = () => {
    if (id.joined) sendHello();
    else show('join');
  };
  link.onMessage = (m: HostMsg) => {
    switch (m.t) {
      case 'welcome':
        id.name = m.name;
        id.color = m.color;
        id.joined = true;
        saveIdentity(room, id);
        // Don't fight the player while they're typing.
        if (document.activeElement !== nameInput) nameInput.value = id.name;
        if (screen !== 'play') show('join');
        else refreshJoin();
        break;
      case 'colors':
        taken = new Set(m.taken);
        // Not joined yet: default to (or move off a now-taken color onto) the first free one.
        if (!id.joined && (id.color < 0 || taken.has(id.color))) id.color = firstFree();
        refreshJoin();
        break;
      case 'reject':
        $('.reject-text').textContent = m.reason;
        show('reject');
        link.stop();
        break;
      case 'status':
        status = m.s;
        onStatus();
        break;
      case 'buzz':
        if ('vibrate' in navigator) navigator.vibrate(m.ms);
        // optional: a short squeak/bonk too (off unless the player switched it on)
        if (phoneSounds && m.snd) {
          phoneSfx.unlock();
          phoneSfx.play(m.snd === 'fall' ? 'fall' : m.ms > 100 ? 'bonk' : 'bump', { intensity: Math.min(1, m.ms / 160) });
        }
        break;
    }
  };

  function onStatus() {
    if (!status) return;
    pad.setStatus(status);
    refreshHostUI();
    // Once the match starts, the controller takes over; back in the lobby, the profile editor returns.
    const wantPlay = status.phase !== 'lobby' && status.role !== 'lobby';
    if (wantPlay && screen !== 'reject') {
      nameInput.blur();
      if (screen !== 'play') show('play');
    } else if (!wantPlay && (screen === 'connecting' || screen === 'play')) {
      show('join');
    }
  }

  // ---- name: JOIN before joining, live (debounced) updates after
  let nameTimer = 0;
  nameInput.addEventListener('input', () => {
    if (!id.joined) return;
    clearTimeout(nameTimer);
    nameTimer = window.setTimeout(() => {
      id.name = nameInput.value.trim().slice(0, MAX_NAME_LEN) || 'Blob';
      saveIdentity(room, id);
      link.send({ t: 'profile', name: id.name });
    }, NAME_DEBOUNCE_MS);
  });
  nameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      if (id.joined) nameInput.blur();
      else submit();
    }
  });
  $('.btn-join').addEventListener('click', submit);
  function submit() {
    id.name = nameInput.value.trim().slice(0, MAX_NAME_LEN) || 'Blob';
    if (id.color < 0) id.color = firstFree();
    nameInput.blur();
    saveIdentity(room, id);
    sendHello();
  }

  // ---- input: send when it changes (max ~60 Hz) plus a heartbeat
  let sent = { x: 0, y: 0, b: false, h: pad.input.h };
  let lastSend = 0;
  function sendInput(force = false) {
    if (!id.joined || !link.connected) return;
    const now = performance.now();
    const inp = screen === 'play' ? pad.input : { x: 0, y: 0, b: false, h: pad.input.h };
    const changed = inp.x !== sent.x || inp.y !== sent.y || inp.b !== sent.b || inp.h !== sent.h;
    if (force || (changed && now - lastSend >= INPUT_MIN_INTERVAL_MS) || now - lastSend >= HEARTBEAT_MS) {
      link.send({ t: 'in', x: inp.x, y: inp.y, b: inp.b ? 1 : 0, h: inp.h });
      sent = { ...inp };
      lastSend = now;
    }
  }
  // Button presses go out immediately: dash timing matters.
  pad.onButton = () => sendInput(true);
  pad.onPower = () => link.send({ t: 'usePower' });
  setInterval(() => sendInput(), INPUT_MIN_INTERVAL_MS);

  // ---- phone housekeeping: no scrolling/zooming, keep the screen awake
  const blockIfNotInput = (e: Event) => {
    if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
  };
  document.addEventListener('touchmove', blockIfNotInput, { passive: false });
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  document.addEventListener('dblclick', (e) => e.preventDefault());
  document.addEventListener('contextmenu', (e) => e.preventDefault());

  let wakeLock: { release(): Promise<void> } | null = null;
  async function keepAwake() {
    try {
      const wl = (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock;
      if (wl && !wakeLock && document.visibilityState === 'visible') {
        wakeLock = await wl.request('screen');
        (wakeLock as unknown as EventTarget).addEventListener?.('release', () => (wakeLock = null));
      }
    } catch {
      /* not supported, or not a secure context (plain http on the LAN) */
    }
  }
  document.addEventListener('pointerdown', () => void keepAwake(), { capture: true });

  // Phone sounds toggle (default from soundConfig, remembered on this phone).
  const phoneSfx = new SoundManager();
  let phoneSounds = (() => {
    try {
      const v = localStorage.getItem('blobsmash:phoneSounds');
      return v === null ? AUDIO.phoneSoundsDefault : v === '1';
    } catch {
      return AUDIO.phoneSoundsDefault;
    }
  })();
  const sndBtn = document.createElement('button');
  sndBtn.className = 'mute-btn';
  sndBtn.style.cssText = 'position:fixed;top:8px;right:8px;bottom:auto;left:auto;z-index:50;opacity:.75';
  sndBtn.title = 'Play hit sounds on this phone';
  const refreshSnd = () => (sndBtn.textContent = phoneSounds ? '🔊' : '🔇');
  sndBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    phoneSounds = !phoneSounds;
    try {
      localStorage.setItem('blobsmash:phoneSounds', phoneSounds ? '1' : '0');
    } catch {
      /* ignore */
    }
    if (phoneSounds) {
      phoneSfx.unlock();
      phoneSfx.play('bonk', { intensity: 0.5 });
    }
    refreshSnd();
  });
  refreshSnd();
  document.body.appendChild(sndBtn);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void keepAwake();
    else pad.reset();
  });

  const fsBtn = $<HTMLButtonElement>('.ctl-fs');
  if (!document.fullscreenEnabled) fsBtn.style.display = 'none';
  fsBtn.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else {
        await document.documentElement.requestFullscreen();
        await (window.screen as unknown as { orientation?: { lock?(o: string): Promise<void> } }).orientation?.lock?.('landscape');
      }
    } catch {
      /* fullscreen/orientation lock not allowed here */
    }
  });

  // ---- animate avatars
  const tick = (t: number) => {
    if (screen === 'join') renderAvatar(avatar, colorOf(Math.max(0, id.color)), t / 1000);
    if (screen === 'play') pad.draw(t);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  show('connecting');
  updateNet();
  link.start();
  (window as unknown as { __ctl: unknown }).__ctl = { id, link, pad, get screen() { return screen; }, get status() { return status; } };
}
