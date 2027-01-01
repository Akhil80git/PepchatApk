// Powerful IndexedDB offline-first storage engine for PingMesh (handles 100,000+ messages, images & voice notes)
import type { ChatMessage, ChatRoom, PublicUser } from '../types';

const DB_NAME = 'pingmesh_engine_v2';
const DB_VERSION = 1;

const STORES = {
  users: 'users',
  rooms: 'rooms',
  messages: 'messages',
  outbox: 'outbox',
  drafts: 'drafts',
} as const;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORES.users)) {
        db.createObjectStore(STORES.users, { keyPath: 'username' });
      }
      if (!db.objectStoreNames.contains(STORES.rooms)) {
        db.createObjectStore(STORES.rooms, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.messages)) {
        const msgStore = db.createObjectStore(STORES.messages, { keyPath: 'id' });
        msgStore.createIndex('by_room', 'roomId', { unique: false });
        msgStore.createIndex('by_time', 'timestamp', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORES.outbox)) {
        db.createObjectStore(STORES.outbox, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.drafts)) {
        db.createObjectStore(STORES.drafts, { keyPath: 'roomId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function runTx<T>(
  storeName: string,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T> | void
): Promise<T | undefined> {
  try {
    const db = await openDb();
    return await new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      const req = fn(store);
      if (req) {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      } else {
        tx.oncomplete = () => resolve(undefined);
        tx.onerror = () => reject(tx.error);
      }
    });
  } catch {
    return undefined;
  }
}

export async function dbPutMessage(msg: ChatMessage): Promise<void> {
  await runTx(STORES.messages, 'readwrite', (store) => {
    store.put(msg);
  });
}

export async function dbDeleteMessage(messageId: string): Promise<void> {
  await runTx(STORES.messages, 'readwrite', (store) => {
    store.delete(messageId);
  });
}

export async function dbGetAllMessages(): Promise<Record<string, ChatMessage[]>> {
  const rows = (await runTx<ChatMessage[]>(STORES.messages, 'readonly', (store) => store.getAll())) || [];
  rows.sort((a, b) => a.timestamp - b.timestamp);
  const grouped: Record<string, ChatMessage[]> = {};
  for (const m of rows) {
    if (!grouped[m.roomId]) grouped[m.roomId] = [];
    grouped[m.roomId].push(m);
  }
  return grouped;
}

export async function dbPutRoom(room: ChatRoom): Promise<void> {
  await runTx(STORES.rooms, 'readwrite', (store) => {
    store.put(room);
  });
}

export async function dbSaveAllRooms(rooms: ChatRoom[]): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORES.rooms, 'readwrite');
      const store = tx.objectStore(STORES.rooms);
      for (const room of rooms) store.put(room);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export async function dbGetAllRooms(): Promise<ChatRoom[]> {
  return (await runTx<ChatRoom[]>(STORES.rooms, 'readonly', (store) => store.getAll())) || [];
}

export async function dbPutUser(user: PublicUser): Promise<void> {
  await runTx(STORES.users, 'readwrite', (store) => {
    store.put(user);
  });
}

export async function dbGetAllUsers(): Promise<PublicUser[]> {
  return (await runTx<PublicUser[]>(STORES.users, 'readonly', (store) => store.getAll())) || [];
}

export async function dbEnqueueOutbox(msg: ChatMessage): Promise<void> {
  await runTx(STORES.outbox, 'readwrite', (store) => {
    store.put(msg);
  });
}

export async function dbDequeueOutbox(id: string): Promise<void> {
  await runTx(STORES.outbox, 'readwrite', (store) => {
    store.delete(id);
  });
}

export async function dbGetOutbox(): Promise<ChatMessage[]> {
  return (await runTx<ChatMessage[]>(STORES.outbox, 'readonly', (store) => store.getAll())) || [];
}

export async function dbSaveDraft(roomId: string, text: string): Promise<void> {
  if (!text.trim()) {
    await runTx(STORES.drafts, 'readwrite', (store) => {
      store.delete(roomId);
    });
    return;
  }
  await runTx(STORES.drafts, 'readwrite', (store) => {
    store.put({ roomId, text });
  });
}

export async function dbGetAllDrafts(): Promise<Record<string, string>> {
  const rows =
    (await runTx<Array<{ roomId: string; text: string }>>(STORES.drafts, 'readonly', (store) =>
      store.getAll()
    )) || [];
  const map: Record<string, string> = {};
  for (const r of rows) {
    if (r.roomId && r.text) map[r.roomId] = r.text;
  }
  return map;
}

export async function dbExportSnapshot(): Promise<{
  exportedAt: number;
  users: PublicUser[];
  rooms: ChatRoom[];
  messages: ChatMessage[];
}> {
  const [users, rooms, msgMap] = await Promise.all([
    dbGetAllUsers(),
    dbGetAllRooms(),
    dbGetAllMessages(),
  ]);
  const messages = Object.values(msgMap).flat();
  return {
    exportedAt: Date.now(),
    users,
    rooms,
    messages,
  };
}

export async function dbImportSnapshot(snapshot: {
  users?: PublicUser[];
  rooms?: ChatRoom[];
  messages?: ChatMessage[];
}): Promise<number> {
  let count = 0;
  if (Array.isArray(snapshot.users)) {
    for (const u of snapshot.users) {
      if (u && u.username) await dbPutUser(u);
    }
  }
  if (Array.isArray(snapshot.rooms)) {
    await dbSaveAllRooms(snapshot.rooms.filter((r) => r && r.id));
  }
  if (Array.isArray(snapshot.messages)) {
    for (const m of snapshot.messages) {
      if (m && m.id && m.roomId) {
        await dbPutMessage(m);
        count += 1;
      }
    }
  }
  return count;
}
