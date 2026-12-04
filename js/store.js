// IndexedDB: projekt állapot + hangminták tárolása
const DB_NAME = 'minta';
const DB_VER = 1;
let dbp = null;

function db() {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
        if (!d.objectStoreNames.contains('buffers')) d.createObjectStore('buffers');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbp;
}

function tx(store, mode, fn) {
  return db().then(d => new Promise((resolve, reject) => {
    const t = d.transaction(store, mode);
    const s = t.objectStore(store);
    const r = fn(s);
    t.oncomplete = () => resolve(r && 'result' in r ? r.result : undefined);
    t.onerror = () => reject(t.error);
  }));
}

export const kvGet = key => tx('kv', 'readonly', s => s.get(key));
export const kvSet = (key, val) => tx('kv', 'readwrite', s => s.put(val, key));

export function bufPut(id, audioBuffer) {
  const channels = [];
  for (let c = 0; c < audioBuffer.numberOfChannels; c++) channels.push(audioBuffer.getChannelData(c).slice());
  return tx('buffers', 'readwrite', s => s.put({ sampleRate: audioBuffer.sampleRate, channels }, id));
}
export const bufGet = id => tx('buffers', 'readonly', s => s.get(id));
export const bufKeys = () => tx('buffers', 'readonly', s => s.getAllKeys());
export const bufDel = id => tx('buffers', 'readwrite', s => s.delete(id));
