// Minimal promise wrapper around IndexedDB. Every function resolves to a
// fallback value instead of rejecting, so storage problems never crash boot.

export function openDb(name, version, upgrade) {
  return new Promise((resolve) => {
    try {
      if (!globalThis.indexedDB) return resolve(null);
      const req = indexedDB.open(name, version);
      if (upgrade) req.onupgradeneeded = () => upgrade(req.result, req.transaction);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** Open an existing database without creating it. Resolves null if absent. */
export async function openExisting(name) {
  try {
    if (indexedDB.databases) {
      const list = await indexedDB.databases();
      if (!list.some((d) => d.name === name)) return null;
    }
  } catch { /* fall through and try to open */ }
  return new Promise((resolve) => {
    try {
      let created = false;
      const req = indexedDB.open(name);
      req.onupgradeneeded = () => { created = true; };
      req.onsuccess = () => {
        const db = req.result;
        if (created) {
          db.close();
          indexedDB.deleteDatabase(name);
          resolve(null);
        } else {
          resolve(db);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function run(db, storeName, mode, fn, fallback) {
  return new Promise((resolve) => {
    if (!db || !db.objectStoreNames.contains(storeName)) return resolve(fallback);
    try {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      let result = fallback;
      // Reads return their request; writes return nothing and resolve true
      // once the transaction commits.
      const req = fn(store);
      if (req) req.onsuccess = () => { result = req.result; };
      tx.oncomplete = () => resolve(req ? (result ?? fallback) : true);
      tx.onerror = () => resolve(fallback);
      tx.onabort = () => resolve(fallback);
    } catch {
      resolve(fallback);
    }
  });
}

export const idbGet = (db, store, key) => run(db, store, 'readonly', (s) => s.get(key), null);
export const idbPut = (db, store, key, value) => run(db, store, 'readwrite', (s) => { s.put(value, key); }, false);
export const idbDelete = (db, store, key) => run(db, store, 'readwrite', (s) => { s.delete(key); }, false);
export const idbKeys = (db, store) => run(db, store, 'readonly', (s) => s.getAllKeys(), []);
export const idbClear = (db, store) => run(db, store, 'readwrite', (s) => { s.clear(); }, false);
