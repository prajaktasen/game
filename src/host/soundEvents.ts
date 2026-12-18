import { AUDIO, impactIntensity, panFor, type SoundId, type SoundManager } from '../audio';
import { COMIC_JUICE, COMIC_TEXT_MIN_STRENGTH, PRANK_SHUFFLE_TIME } from '../sim/balance';
import { aliveBlobs, type SimEvent, type World } from '../sim/world';

/** Where comic words should be shown. */
export type ComicFn = (word: string, x: number, y: number, intensity: number) => void;

/**
 * Turns sim events into sounds (and matching comic words). Kept separate from hostApp so the mapping
 * "what happened → which sound id" is easy to read and change.
 */
export function playEvents(sm: SoundManager, events: SimEvent[], world: World | null, comic: ComicFn) {
  const extent = world?.plan.startRadius ?? 400;
  const pan = (x: number) => panFor(x, extent);
  const massOf = (id: string) => world?.blobs.find((b) => b.id === id)?.mass ?? 1;
  const word = (r: { word?: string } | null, x: number, y: number, k: number) => {
    if (COMIC_JUICE && r?.word) comic(r.word, x, y, k);
  };
  let anyFall = false;

  for (const e of events) {
    switch (e.type) {
      case 'bump': {
        const k = impactIntensity(e.strength);
        const mass = (massOf(e.a) + massOf(e.b)) / 2;
        const key = [e.a, e.b].sort().join('|');
        const base = sm.play('bump', { intensity: k, mass, pan: pan(e.x), comboKey: key });
        if (e.hard) {
          const bonk = sm.play('bonk', { intensity: k, mass, pan: pan(e.x), delay: 0.01 });
          sm.play('oof', { intensity: k, mass: massOf(e.a === e.by ? e.b : e.a), pan: pan(e.x), delay: 0.08 });
          word(bonk ?? base, e.x, e.y, k);
        } else if (e.strength >= COMIC_TEXT_MIN_STRENGTH) word(base, e.x, e.y, k);
        break;
      }
      case 'dash': {
        const mass = massOf(e.id);
        const r = sm.play('dashRelease', { intensity: e.charge, mass, pan: pan(e.x) });
        sm.play('wheee', { intensity: e.charge, mass, pan: pan(e.x), delay: 0.05 });
        if (e.charge > 0.6) word(r, e.x, e.y, e.charge * 0.6);
        break;
      }
      case 'eat': {
        const r = sm.play('slurp', { pan: pan(e.x), mass: massOf(e.id) });
        if (!e.refill) sm.play('inflate', { pan: pan(e.x), delay: 0.12 });
        word(r, e.x, e.y, 0.5);
        break;
      }
      case 'bigHit': word(sm.play('bigHit', { pan: pan(e.x) }), e.x, e.y, 0.4); break;
      case 'bigEnd': word(sm.play('deflate', { pan: pan(e.x) }), e.x, e.y, 0.6); break;
      case 'spawn': sm.play(e.kind === 'gift' ? 'spawnGift' : 'spawnGoo', { pan: pan(e.x) }); break;
      case 'slip': word(sm.play('slip', { pan: pan(e.x) }), e.x, e.y, 0.6); break;
      case 'hiccup': word(sm.play('hic', { pan: pan(e.x) }), e.x, e.y, 0.35); break;
      case 'prank': {
        // slot-machine ticks while the reel spins, then the ta-da and the prank's own sound
        const n = 12;
        for (let i = 0; i < n; i++) {
          setTimeout(() => sm.play('slotTick', { intensity: i / n }), (i / n) * PRANK_SHUFFLE_TIME * 1000 * (0.6 + 0.4 * (i / n)));
        }
        setTimeout(() => {
          sm.play('prankReveal');
          sm.play(`prank_${e.prank}` as SoundId, { pan: pan(e.x), delay: 0.25 });
        }, PRANK_SHUFFLE_TIME * 1000);
        break;
      }
      case 'fall': {
        anyFall = true;
        const mass = massOf(e.id);
        const r = sm.play('fall', { mass, pan: pan(e.x) });
        sm.play('aaah', { mass, pan: pan(e.x), delay: 0.05 });
        if (COMIC_JUICE && r?.word) {
          const w = r.word;
          setTimeout(() => comic(w, e.x, e.y + 150, 0.8), AUDIO.fallWordDelayMs);
        }
        break;
      }
      case 'ghost': sm.play('ghostAppear'); break;
      case 'hazardDrop': {
        if (e.kind === 'bomb') sm.play('bombFuse', { pan: pan(e.x) });
        else if (e.kind === 'ice') sm.play('iceSlide', { pan: pan(e.x) });
        sm.play('ghostDrop', { pan: pan(e.x), delay: 0.05 });
        break;
      }
      case 'boom': word(sm.play('boom', { pan: pan(e.x) }), e.x, e.y, 1); break;
      case 'bounce': word(sm.play('padBoing', { pan: pan(e.x) }), e.x, e.y, 0.9); break;
      case 'showdown': sm.play('showdown'); break;
      case 'power': sm.play(`power_${e.power}` as SoundId, { pan: pan(e.x) }); break;
      case 'decoyPop': word(sm.play('decoyPop', { pan: pan(e.x) }), e.x, e.y, 0.5); break;
    }
  }
  // the last elimination of a round gets an extra silly sting when the faller lands
  if (anyFall && world && aliveBlobs(world).length <= 1) sm.play('finalFall', { delay: 1.0 });
}
