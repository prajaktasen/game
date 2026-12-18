/**
 * Optional recordings: if `public/sounds/<id>.mp3|ogg|wav` exists it replaces the synthesized sound.
 * `<id>_1`, `<id>_2`, ... are variants. Missing files are fine: the synth is used.
 */
import { AUDIO, SOUND_IDS } from './soundConfig';

const EXTS = ['mp3', 'ogg', 'wav'];

const urlFor = (name: string, ext: string) =>
  new URL(`${(import.meta as unknown as { env: { BASE_URL: string } }).env.BASE_URL}sounds/${name}.${ext}`, document.baseURI).href;

async function tryLoad(ctx: AudioContext, name: string): Promise<AudioBuffer | null> {
  for (const ext of EXTS) {
    try {
      const res = await fetch(urlFor(name, ext));
      const type = res.headers.get('content-type') ?? '';
      if (!res.ok || type.includes('text/html')) continue; // dev servers may answer unknown files with the page itself
      return await ctx.decodeAudioData(await res.arrayBuffer());
    } catch {
      /* not there, or not decodable: try the next format */
    }
  }
  return null;
}

/** Load every override that exists. Resolves to id -> buffers (variants in order). */
export async function loadOverrides(ctx: AudioContext, ids: readonly string[] = SOUND_IDS): Promise<Map<string, AudioBuffer[]>> {
  const found = new Map<string, AudioBuffer[]>();
  await Promise.all(
    ids.map(async (id) => {
      const list: AudioBuffer[] = [];
      const single = await tryLoad(ctx, id);
      if (single) list.push(single);
      for (let i = 1; i <= AUDIO.maxFileVariants; i++) {
        const b = await tryLoad(ctx, `${id}_${i}`);
        if (!b) break;
        list.push(b);
      }
      if (list.length) found.set(id, list);
    }),
  );
  return found;
}
