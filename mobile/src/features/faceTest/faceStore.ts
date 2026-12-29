import * as SecureStore from 'expo-secure-store';
import type { KnownFace } from './matching';

/**
 * Faces added on the test screen. They stay on this phone, in its encrypted storage, as numbers
 * and never as a picture. One entry per person, because an entry should stay under 2 KB.
 */
const INDEX_KEY = 'meetingpnt.faceTest.index';
const personKey = (id: string) => `meetingpnt.faceTest.${id}`;

async function readIndex(): Promise<string[]> {
  const raw = await SecureStore.getItemAsync(INDEX_KEY);
  return raw ? (JSON.parse(raw) as string[]) : [];
}

export const faceStore = {
  async list(): Promise<KnownFace[]> {
    const entries = await Promise.all((await readIndex()).map((id) => SecureStore.getItemAsync(personKey(id))));
    return entries.filter((e): e is string => e !== null).map((e) => JSON.parse(e) as KnownFace);
  },

  async add(name: string, signature: number[]): Promise<KnownFace> {
    const id = `${Date.now()}`;
    const person = { id, name, signature: signature.map((v) => Number(v.toFixed(4))) };
    // Listed first: if saving stops halfway, a listed id with nothing behind it is skipped, while
    // an unlisted face would stay on the phone where "Delete all" can't find it.
    await SecureStore.setItemAsync(INDEX_KEY, JSON.stringify([...(await readIndex()), id]));
    await SecureStore.setItemAsync(personKey(id), JSON.stringify(person));
    return person;
  },

  async remove(id: string): Promise<void> {
    await SecureStore.deleteItemAsync(personKey(id));
    await SecureStore.setItemAsync(INDEX_KEY, JSON.stringify((await readIndex()).filter((i) => i !== id)));
  },

  async clear(): Promise<void> {
    for (const id of await readIndex()) await SecureStore.deleteItemAsync(personKey(id));
    await SecureStore.deleteItemAsync(INDEX_KEY);
  },
};
