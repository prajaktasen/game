import { BOMB_FUSE, PRANK_SHUFFLE_TIME } from '../sim/balance';
import { PRANKS } from '../sim/pranks';
import { Music, SoundManager } from '../audio';
import { panFor } from '../audio';
import { playEvents } from './soundEvents';
import { newlyCrowned } from '../shared/crown';
import { isValidHostAction } from './hostFlow';
import { PeerHostTransport } from '../net/peerjsTransport';
import type { HostTransport } from '../net/transport';
import { Renderer, type PlayerView, type Scene } from '../render/renderer';
import { colorOf } from '../shared/colors';
import type { Phase } from '../shared/protocol';
import { GAME_NAME } from '../shared/config';
import { KeyboardInput } from './keyboard';
import { LobbyUI } from './lobbyUI';
import { Match } from './match';
import { Roster, type Player } from './roster';

const HOST_ROOM_KEY = 'blobbump:hostRoom';
const STATUS_HZ = 10;

export async function startHost(root: HTMLElement, debug: boolean) {
  document.body.classList.add('host');
  const roster = new Roster();
  const keyboard = new KeyboardInput();
  const match = new Match(roster, keyboard);
  const transport: HostTransport = new PeerHostTransport();
  let winsToWin = 3;
  const sfx = new SoundManager();
  // Audio may only start after a user gesture.
  window.addEventListener('pointerdown', () => sfx.unlock(), { capture: true });
  window.addEventListener('keydown', () => sfx.unlock(), { capture: true });

  // Mute icon (also key M) and the "click to enable sound" prompt: DOM, so they work in the lobby too.
  const muteBtn = document.createElement('button');
  muteBtn.className = 'mute-btn';
  muteBtn.title = 'Mute / unmute (M)';
  const refreshMute = () => (muteBtn.textContent = sfx.muted ? '🔇' : '🔊');
  muteBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    sfx.unlock();
    sfx.toggleMute();
    refreshMute();
    muteBtn.blur();
  });
  refreshMute();
  const soundPrompt = document.createElement('div');
  soundPrompt.className = 'sound-prompt';
  soundPrompt.textContent = '🔈 Click to enable sound';
  const toast = document.createElement('div');
  toast.className = 'host-toast';
  let toastTimer = 0;
  root.append(muteBtn, soundPrompt, toast);
  /** A short message that works in the lobby (DOM toast) and in-game (canvas banner). */
  const announce = (text: string, color = '#ffcf3f') => {
    if (match.phase === 'lobby') {
      toast.textContent = text;
      toast.classList.add('show');
      clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => toast.classList.remove('show'), 2600);
    } else renderer.announce(text, color);
  };

  const canvas = document.createElement('canvas');
  canvas.className = 'game-canvas';
  root.appendChild(canvas);
  const renderer = new Renderer(canvas);

  const lobby = new LobbyUI(
    root,
    roster,
    {
      onStart: () => {
        lobby.show(false);
        match.start(winsToWin);
      },
      onWinsChange: (n) => (winsToWin = n),
      onAddBot: () => roster.addLocal('bot'),
      onAddKeyboard: (s) => roster.addLocal('keyboard', s),
      onRemove: (id) => roster.remove(id),
    },
    debug,
    winsToWin,
  );
  let knownPlayers = 0;
  roster.onChange(() => {
    lobby.refresh();
    const n = roster.list().length;
    if (n > knownPlayers && match.phase === 'lobby') sfx.play('join', { pitch: 1 + Math.min(n, 8) * 0.04 });
    knownPlayers = n;
  });
  roster.onHostChange((p, hadHost) => {
    if (!hadHost) return; // the very first host needs no announcement
    sfx.play('hostChange');
    announce(`${p.name} is now the host!`, '#8fd4ff');
  });
  // Host actions come from the host player's phone; the big screen validates every one.
  roster.onPlayerMessage((p, m) => {
    if (m.t === 'usePower') {
      match.usePowerFor(p.id); // the sim checks the player is alive and really holds one
      return;
    }
    if (m.t !== 'hostStart' && m.t !== 'hostNextRound' && m.t !== 'hostBackToLobby') return;
    const ok = isValidHostAction(m.t, {
      senderIsHost: roster.isHost(p.id),
      phase: match.phase,
      connectedPlayers: roster.list().filter((q) => q.connected).length,
    });
    if (!ok) return;
    if (m.t === 'hostStart') lobby.tryStart();
    else if (m.t === 'hostNextRound') match.nextRoundNow();
    else toLobby();
  });
  // In debug mode, start with one keyboard player so you can play right away.
  if (debug) roster.addLocal('keyboard', 'wasd');
  keyboard.capture = () => match.inMatch;
  roster.profileLocked = () => match.inMatch;

  const toLobby = () => {
    match.backToLobby();
    lobby.show(true);
    lobby.refresh();
  };

  transport.onConnection((c) => roster.handleConnection(c));
  transport.onStatus((s, d) => {
    if (s === 'ready') lobby.setNetStatus('🟢 Online: phones can join');
    else if (s === 'connecting') lobby.setNetStatus('Connecting to the signaling server…');
    else if (s === 'reconnecting') lobby.setNetStatus('🟠 Lost the signaling server, reconnecting… (joined phones keep working)', true);
    else lobby.setNetStatus(`🔴 Network error: ${d ?? ''}. Check your internet connection and reload.`, true);
  });

  let debugPrankIdx = 0;
  let debugOpen = false;
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      // Don't also "click" whatever lobby button has focus.
      e.preventDefault();
      (document.activeElement as HTMLElement | null)?.blur?.();
      if (match.phase === 'lobby') lobby.tryStart();
      else if (match.phase === 'matchOver') toLobby();
      else if (match.phase === 'roundOver') match.nextRoundNow();
    } else if (e.code === 'KeyM') {
      sfx.toggleMute();
      refreshMute();
    } else if (debug && match.inMatch && !e.repeat && e.altKey && /^(Digit|Numpad)\d$/.test(e.code)) {
      // Debug: Alt+1..9,0 gives player N a round win (test the crown without playing rounds).
      const d = Number(e.code.slice(-1));
      match.debugAddWin(d === 0 ? 10 : d);
    } else if (debug && e.code === 'Backquote') {
      debugOpen = !debugOpen;
    } else if (debug && match.phase === 'playing' && !e.repeat && ['KeyZ', 'KeyX', 'KeyC'].includes(e.code)) {
      // Debug: hand the keyboard player a power-up (Z decoy, X freeze, C gravity), then press R (or ' for the arrows player) to use it.
      match.debugGrantPower(e.code === 'KeyZ' ? 'decoy' : e.code === 'KeyX' ? 'freeze' : 'gravity');
    } else if (debug && match.phase === 'playing' && e.code === 'KeyF') {
      match.debugShowdown();
    } else if (debug && match.phase === 'playing' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && /^(Digit|Numpad)\d$/.test(e.code)) {
      // Debug: instantly knock out the Nth player in the scoreboard order (0 = 10th).
      const d = Number(e.code.slice(-1));
      match.debugKnockOut(d === 0 ? 10 : d);
    } else if (debug && match.phase === 'playing' && e.code === 'KeyG') {
      match.debugSpawn('goo');
    } else if (debug && match.phase === 'playing' && e.code === 'KeyH') {
      match.debugSpawn('gift');
    } else if (debug && match.phase === 'playing' && e.code === 'KeyP') {
      match.debugPrank(PRANKS[debugPrankIdx++ % PRANKS.length].id);
    } else if (e.key === 'Escape' && match.inMatch) {
      // Abort the match (handy while testing).
      toLobby();
    }
  });
  canvas.addEventListener('click', () => {
    if (match.phase === 'matchOver') toLobby();
    else if (match.phase === 'roundOver') match.nextRoundNow();
  });

  try {
    const code = await transport.start(sessionStorage.getItem(HOST_ROOM_KEY) ?? undefined);
    sessionStorage.setItem(HOST_ROOM_KEY, code);
    const joinUrl = `${location.origin}${location.pathname}?room=${code}`;
    lobby.setRoom(code, joinUrl);
    document.title = `${GAME_NAME} · ${code}`;
  } catch (e) {
    console.error(e);
  }
  // Exposed for debugging from the console and for automated browser tests.
  (window as unknown as { __blobbump: unknown }).__blobbump = {
    roster,
    match,
    get code() {
      return sessionStorage.getItem(HOST_ROOM_KEY);
    },
  };

  // Networking runs on a timer, not rAF, so it keeps going if the tab is hidden.
  setInterval(() => {
    roster.tick(performance.now(), match.phase === 'lobby');
    for (const p of roster.list()) if (p.kind === 'phone') roster.send(p, { t: 'status', s: match.statusFor(p) });
  }, 1000 / STATUS_HZ);

  const KEY_HINTS = {
    wasd: 'WASD move · hold Space to charge, release to dash · ghost: Space drops, E switches hazard · R uses your power-up',
    arrows: 'Arrows move · hold / to charge, release to dash · ghost: / drops, . switches hazard · \' uses your power-up',
  };
  const view = (p: Player): PlayerView => ({
    id: p.id, name: p.name, color: p.color, wins: p.wins, connected: p.connected,
    localKeys: p.kind === 'keyboard' ? KEY_HINTS[p.keyScheme ?? 'wasd'] : undefined,
    hazard: p.kind === 'keyboard' ? keyboard.hazard[p.keyScheme ?? 'wasd'] : p.kind === 'phone' ? p.input.h : match.botHazard(p.id),
  });

  // ---- music + crown tracking
  let music: Music | null = null;
  let crowns: string[] = [];
  const updateMusic = () => {
    if (!music) {
      if (sfx.ctx && sfx.musicBus) music = new Music(sfx.ctx, sfx.musicBus);
    }
    if (!music) return;
    const w = match.world;
    if (match.phase === 'lobby') music.set('lobby');
    else if (match.phase === 'playing') music.set('round', !!w?.showdown);
    else music.set('off'); // round over / match over: the win jingle takes over; countdown is quiet
  };
  const updateCrowns = () => {
    const next = match.crownIds();
    const fresh = newlyCrowned(crowns, next);
    if (fresh.length) {
      const names = fresh.map((id) => roster.players.get(id)?.name ?? '?');
      sfx.play('crown');
      announce(`👑 ${names.join(' & ')} took the crown!`);
    }
    crowns = next;
  };

  let last = performance.now();
  let fps = 60;
  // Sound + celebration triggers on phase changes.
  let prevPhase: Phase = 'lobby';
  let prevCount = -1;
  let prevRound = 0;
  const fullCharge = new Set<string>();
  const onPhase = () => {
    if (match.phase === 'countdown') {
      if (match.round !== prevRound) renderer.resetEffects();
      const c = Math.ceil(match.phaseT);
      if (c !== prevCount && c <= 3 && c >= 1) sfx.play('countdown', { pitch: 1 + (3 - c) * 0.12 });
      prevCount = c;
    } else prevCount = -1;
    prevRound = match.round;
    if (match.phase === prevPhase) return;
    if (prevPhase === 'countdown' && match.phase === 'playing') sfx.play('countdownGo');
    if (match.phase === 'roundOver') {
      const w = match.lastResult?.winnerId ? roster.players.get(match.lastResult.winnerId) : undefined;
      if (w) {
        sfx.play('roundWin');
        renderer.celebrate([colorOf(w.color), '#ffcf3f', '#fff8e7']);
      } else sfx.play('roundDraw');
    }
    if (match.phase === 'matchOver') {
      sfx.play('matchWin');
      renderer.celebrate(roster.list().map((p) => colorOf(p.color)).concat('#ffcf3f'));
    }
    prevPhase = match.phase;
  };

  const frame = (tMs: number) => {
    const dt = Math.min(0.1, (tMs - last) / 1000);
    last = tMs;
    fps += (1 / Math.max(dt, 1e-3) - fps) * 0.05;

    soundPrompt.classList.toggle('show', sfx.blocked);
    updateMusic();
    updateCrowns();
    if (match.phase === 'lobby') {
      lobby.animate(tMs / 1000);
      prevPhase = 'lobby';
    } else {
      match.update(dt);
      const events = match.drainEvents();
      onPhase();
      playEvents(sfx, events, match.world, (w, x, y, k) => renderer.comic(w, x, y, k));
      // little "ding" when a blob hits full charge
      for (const b of match.world?.blobs ?? []) {
        const full = b.charging && b.charge >= 1 - 1e-6;
        if (full && !fullCharge.has(b.id)) sfx.play('chargeFull', { pan: panFor(b.x, match.world?.plan.startRadius ?? 400) });
        if (full) fullCharge.add(b.id);
        else fullCharge.delete(b.id);
      }
      // continuous charging squeaks
      sfx.chargeFrame((match.world?.blobs ?? []).filter((b) => b.charging && b.status === 'alive').map((b) => ({
        key: b.id, charge: b.charge, mass: b.mass, pan: panFor(b.x, match.world?.plan.startRadius ?? 400),
      })));
      // Phone feedback: buzz on hard hits and falls.
      for (const e of events) {
        if (e.type === 'bump' && e.hard) {
          for (const id of [e.a, e.b]) {
            const p = roster.players.get(id);
            if (p?.kind === 'phone') roster.send(p, { t: 'buzz', ms: 40 + Math.min(120, e.strength / 8), snd: 'hit' });
          }
        } else if (e.type === 'fall') {
          const p = roster.players.get(e.id);
          if (p?.kind === 'phone') roster.send(p, { t: 'buzz', ms: 300, snd: 'fall' });
        } else if (e.type === 'prank') {
          // The collector and everyone pranked get a silly buzz pattern (after the reel lands).
          for (const id of new Set([e.collector, ...e.targets])) {
            const p = roster.players.get(id);
            if (p?.kind === 'phone') setTimeout(() => roster.send(p, { t: 'buzz', ms: id === e.collector ? 120 : 260 }), PRANK_SHUFFLE_TIME * 1000);
          }
        } else if (e.type === 'slip' || e.type === 'bigHit') {
          const p = roster.players.get(e.type === 'slip' ? e.id : e.id);
          if (p?.kind === 'phone') roster.send(p, { t: 'buzz', ms: 90 });
        }
      }
      // bomb: tick sound that speeds up as the fuse burns down
      for (const h of match.world?.hazards ?? []) {
        if (h.kind !== 'bomb') continue;
        const k = 1 - h.timer / BOMB_FUSE;
        const period = 0.5 - 0.38 * k;
        if (h.timer > 0 && Math.floor(h.age / period) !== Math.floor((h.age - dt) / period)) sfx.play('bombTick', { intensity: k, pan: panFor(h.x, match.world?.plan.startRadius ?? 400) });
      }
      const players = new Map<string, PlayerView>();
      for (const p of roster.list()) players.set(p.id, view(p));
      const scene: Scene = {
        phase: match.phase,
        phaseT: match.phaseT,
        round: match.round,
        winsToWin: match.winsToWin,
        world: match.world,
        players,
        scoreboard: match.scoreboard().map(view),
        roundWinnerId: match.lastResult?.winnerId ?? null,
        championId: match.championId,
        awards: match.phase === 'matchOver' ? match.awards() : undefined,
        crowns,
        hostName: roster.host()?.name ?? null,
        debug: debug
          ? {
              open: debugOpen,
              title: `Debug keys  ·  ${fps.toFixed(0)} fps  ·  t=${match.world?.t.toFixed(1) ?? '0'}s`,
              lines: [
                ['1–9, 0', 'knock out player #N (becomes a ghost)'],
                ['F', 'force the SHOWDOWN'],
                ['Alt + 1–9, 0', 'give player #N a round win (crown)'],
                ['G / H', 'spawn goo / a gift box'],
                ['P', 'force the next prank on you'],
                ['Z / X / C', 'give you decoy / freeze / gravity, then R to use (\' for arrows)'],
                ['Enter', 'next round / back to lobby'],
                ['Esc', 'abort match'],
                ['M', 'mute'],
              ],
              players: match.scoreboard().slice(0, 10).map((p, i) => ({
                n: i + 1, name: `${p.name}${p.wins ? ' ' + '★'.repeat(p.wins) : ''}`, color: p.color, out: match.world?.blobs.find((b) => b.id === p.id)?.status !== 'alive' && match.world?.ghosts.some((g) => g.id === p.id) === true,
              })),
            }
          : undefined,
      };
      renderer.onEvents(events, match.world, players);
      renderer.render(scene, dt * match.timeScale);
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
