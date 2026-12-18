import { randomId } from '../shared/util';

/** What a phone remembers about itself so a reload/drop can rejoin the same blob. */
export interface Identity {
  pid: string;
  name: string;
  /** Palette index, or -1 until the first free color is known. */
  color: number;
  /** Has this phone completed the join form for this room? */
  joined: boolean;
}

const key = (room: string) => `blobbump:id:${room}`;

export function loadIdentity(room: string): Identity {
  try {
    const raw = sessionStorage.getItem(key(room));
    if (raw) {
      const v = JSON.parse(raw) as Partial<Identity>;
      if (typeof v.pid === 'string' && v.pid) {
        return {
          pid: v.pid,
          name: typeof v.name === 'string' ? v.name : '',
          color: typeof v.color === 'number' ? v.color : -1,
          joined: !!v.joined,
        };
      }
    }
  } catch {
    /* corrupted or blocked storage: start fresh */
  }
  return { pid: randomId(16), name: '', color: -1, joined: false };
}

export function saveIdentity(room: string, id: Identity) {
  try {
    sessionStorage.setItem(key(room), JSON.stringify(id));
  } catch {
    /* storage disabled: rejoin just won't be automatic */
  }
}
