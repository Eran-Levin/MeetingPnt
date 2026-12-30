import * as SecureStore from 'expo-secure-store';

/**
 * The faces a leader added, kept only on this phone, in its encrypted storage, as numbers and never
 * as a picture. They belong to one group: a trip's faces go when the trip closes. One entry per
 * person, because an entry should stay under 2 KB.
 */
const INDEX_KEY = 'meetingpnt.faces';
const faceKey = (groupId: string, userId: string) => `meetingpnt.face.${groupId}.${userId}`;

/** Whose faces are stored, by group. Visitors are told apart because the member list never has them. */
type Index = Record<string, Record<string, 'member' | 'visitor'>>;

async function readIndex(): Promise<Index> {
  const raw = await SecureStore.getItemAsync(INDEX_KEY);
  return raw ? (JSON.parse(raw) as Index) : {};
}

// One change at a time: two that both read the index first would lose one of them, and a face
// missing from the index is one that nothing would ever delete.
let last: Promise<unknown> = Promise.resolve();
function inTurn<T>(change: () => Promise<T>): Promise<T> {
  const result = last.then(change, change);
  last = result.catch(() => undefined);
  return result;
}

async function drop(
  shouldDrop: (groupId: string, userId: string, kind: 'member' | 'visitor') => boolean,
): Promise<void> {
  const index = await readIndex();
  const kept: Index = {};
  let dropped = false;
  for (const [groupId, people] of Object.entries(index)) {
    for (const [userId, kind] of Object.entries(people)) {
      if (shouldDrop(groupId, userId, kind)) {
        await SecureStore.deleteItemAsync(faceKey(groupId, userId));
        dropped = true;
      } else {
        (kept[groupId] ??= {})[userId] = kind;
      }
    }
  }
  if (dropped) await SecureStore.setItemAsync(INDEX_KEY, JSON.stringify(kept));
}

export const faceStore = {
  /** Signatures by user id. */
  async list(groupId: string): Promise<Record<string, number[]>> {
    const faces: Record<string, number[]> = {};
    await Promise.all(
      Object.keys((await readIndex())[groupId] ?? {}).map(async (userId) => {
        const raw = await SecureStore.getItemAsync(faceKey(groupId, userId));
        if (raw) faces[userId] = JSON.parse(raw) as number[];
      }),
    );
    return faces;
  },

  add: (groupId: string, userId: string, isVisitor: boolean, signature: number[]) =>
    inTurn(async () => {
      const index = await readIndex();
      const listed = { ...index[groupId], [userId]: isVisitor ? 'visitor' : 'member' };
      // Listed first, so a save that stops halfway leaves nothing that can't be found again.
      await SecureStore.setItemAsync(INDEX_KEY, JSON.stringify({ ...index, [groupId]: listed }));
      await SecureStore.setItemAsync(
        faceKey(groupId, userId),
        JSON.stringify(signature.map((v) => Number(v.toFixed(4)))),
      );
    }),

  remove: (groupId: string, userId: string) => inTurn(() => drop((g, u) => g === groupId && u === userId)),

  /** Drops members who are no longer in the group. A visitor's face stays until the group closes. */
  keepMembers: (groupId: string, memberIds: Set<string>) =>
    inTurn(() => drop((g, u, kind) => g === groupId && kind === 'member' && !memberIds.has(u))),

  /** Groups that closed, or that this leader no longer runs. */
  keepGroups: (groupIds: Set<string>) => inTurn(() => drop((g) => !groupIds.has(g))),

  clear: () => inTurn(() => drop(() => true)),
};
