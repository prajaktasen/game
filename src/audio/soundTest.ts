/** `?soundtest`: a page to listen to every sound, one variant at a time, with sliders. */
import { GAME_NAME } from '../shared/config';
import { Music } from './music';
import { SoundManager } from './SoundManager';
import { SOUNDS, SOUND_IDS, type SoundId } from './soundConfig';

export function startSoundTest(app: HTMLElement) {
  const sm = new SoundManager();
  let intensity = 0.6;
  let mass = 1;
  let music: Music | null = null;

  app.innerHTML = '';
  const style = document.createElement('style');
  style.textContent = `
    .st{font:15px system-ui,sans-serif;color:#222;background:#fff8e7;min-height:100vh;padding:16px 20px 60px;overflow:auto;position:absolute;inset:0}
    .st h1{margin:0 0 4px}.st .bar{position:sticky;top:0;background:#fff8e7ee;padding:8px 0;border-bottom:2px solid #222;display:flex;flex-wrap:wrap;gap:14px 24px;align-items:center;z-index:2}
    .st label{display:flex;gap:6px;align-items:center;font-weight:600}.st input[type=range]{width:130px}
    .st .row{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:6px 0;border-bottom:1px solid #0002}
    .st .id{width:150px;font-weight:700;font-family:ui-monospace,monospace}
    .st button{font:inherit;font-weight:700;border:2px solid #222;border-radius:8px;background:#ffd84d;padding:3px 10px;cursor:pointer}
    .st button.v{background:#fff}.st .tag{font-size:12px;background:#222;color:#fff;border-radius:6px;padding:1px 6px}
    .st .file{background:#2a9d4a}.st .note{opacity:.7;font-size:13px}`;
  document.head.appendChild(style);
  const root = document.createElement('div');
  root.className = 'st';
  app.appendChild(root);

  const slider = (label: string, min: number, max: number, step: number, val: number, on: (v: number) => void) => {
    const l = document.createElement('label');
    const out = document.createElement('span');
    out.textContent = String(val);
    const i = document.createElement('input');
    i.type = 'range';
    i.min = String(min);
    i.max = String(max);
    i.step = String(step);
    i.value = String(val);
    i.oninput = () => {
      out.textContent = i.value;
      on(Number(i.value));
    };
    l.append(label + ' ', i, out);
    return l;
  };

  const bar = document.createElement('div');
  bar.className = 'bar';
  const title = document.createElement('div');
  title.innerHTML = `<h1>${GAME_NAME} sound test</h1><div class="note">Click anything to enable sound. Green “file” = a recording from public/sounds is replacing the synth.</div>`;
  bar.append(
    title,
    slider('Master', 0, 1, 0.05, sm.volumes.master, (v) => sm.setVolume('master', v)),
    slider('Music', 0, 1, 0.05, sm.volumes.music, (v) => sm.setVolume('music', v)),
    slider('SFX', 0, 1, 0.05, sm.volumes.sfx, (v) => sm.setVolume('sfx', v)),
    slider('Intensity', 0, 1, 0.05, intensity, (v) => (intensity = v)),
    slider('Blob mass (size)', 0.3, 3, 0.1, mass, (v) => (mass = v)),
  );
  const musicBtn = document.createElement('button');
  musicBtn.textContent = '♪ Music: lobby';
  let mode = 0;
  musicBtn.onclick = () => {
    sm.unlock();
    if (!music && sm.ctx && sm.musicBus) music = new Music(sm.ctx, sm.musicBus);
    mode = (mode + 1) % 4;
    const names = ['off', 'lobby', 'round', 'showdown'];
    music?.set(mode === 0 ? 'off' : mode === 1 ? 'lobby' : 'round', mode === 3);
    musicBtn.textContent = `♪ Music: ${names[mode]}`;
  };
  musicBtn.textContent = '♪ Music: off (click to cycle)';
  const rand = document.createElement('button');
  rand.textContent = '🎲 Play 8 random variants';
  rand.onclick = () => {
    sm.unlock();
    for (let i = 0; i < 8; i++) {
      const id = SOUND_IDS[Math.floor(Math.random() * SOUND_IDS.length)];
      setTimeout(() => sm.play(id, { intensity: Math.random(), mass: 0.5 + Math.random() * 1.8, force: true }), i * 600);
    }
  };
  bar.append(musicBtn, rand);
  root.appendChild(bar);

  const play = (id: SoundId, variant?: number) => {
    sm.unlock();
    // test page ignores cooldown/chance by waiting a moment on repeated clicks
    sm.play(id, { intensity, mass, variant, force: true });
  };
  const fileBadges: [SoundId, HTMLElement][] = [];
  for (const id of SOUND_IDS) {
    const def = SOUNDS[id];
    const row = document.createElement('div');
    row.className = 'row';
    const name = document.createElement('span');
    name.className = 'id';
    name.textContent = id;
    const all = document.createElement('button');
    all.textContent = '▶ random';
    all.onclick = () => play(id);
    row.append(name, all);
    def.variants.forEach((v, i) => {
      const b = document.createElement('button');
      b.className = 'v';
      b.textContent = v.word ?? `#${i + 1}`;
      b.title = `variant ${i + 1}`;
      b.onclick = () => play(id, i);
      row.appendChild(b);
    });
    const tag = document.createElement('span');
    tag.className = 'tag file';
    tag.style.display = 'none';
    tag.textContent = 'file';
    row.appendChild(tag);
    fileBadges.push([id, tag]);
    const meta = document.createElement('span');
    meta.className = 'note';
    meta.textContent = `cooldown ${def.cooldownMs}ms${'chance' in def ? ` · chance ${(def as { chance: number }).chance}` : ''}`;
    row.appendChild(meta);
    root.appendChild(row);
  }
  // show which sounds are replaced by files, once audio exists and files have loaded
  const check = setInterval(() => {
    if (!sm.ctx) return;
    for (const [id, tag] of fileBadges) tag.style.display = sm.hasFile(id) ? '' : 'none';
  }, 1000);
  window.addEventListener('pagehide', () => clearInterval(check));
  window.addEventListener('pointerdown', () => sm.unlock(), { capture: true });
}
