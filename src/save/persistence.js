// 存档持久化：IndexedDB 多槽 + 自动存档 + 导入导出
import { World, SAVE_VERSION } from '../world/world.js';

const DB_NAME = 'civilbox_db';
const DB_VERSION = 1;
const STORE = 'saves';

let dbPromise = null;

function openDB() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function memFallback() {
  if (!globalThis.__civilboxMemSaves) globalThis.__civilboxMemSaves = new Map();
  return globalThis.__civilboxMemSaves;
}

function tx(mode, fn) {
  return openDB().then((db) => {
    if (!db) {
      const mem = memFallback();
      const out = fn({
        get: (id) => ({ result: mem.get(id) }),
        put: (val) => { mem.set(val.id, val); return {}; },
        delete: (id) => { mem.delete(id); return {}; },
        getAll: () => ({ result: [...mem.values()] }),
      });
      return out && out.result !== undefined ? out.result : undefined;
    }
    return new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const store = t.objectStore(STORE);
      let out = {};
      const req = fn(store);
      if (req && req.onsuccess !== undefined) req.onsuccess = () => { out.result = req.result; };
      t.oncomplete = () => resolve(out.result);
      t.onerror = () => reject(t.error);
    });
  });
}

export function makeMeta(world, name, type = 'manual') {
  const alive = world.kingdoms.filter((k) => k.alive);
  let pop = 0;
  for (const c of world.cities) if (c.alive) pop += c.pop || 0;
  return {
    name: name || `${world.name} · ${world.year}年`,
    type,
    timestamp: Date.now(),
    year: world.year,
    month: world.month,
    seed: world.seed,
    templateId: world.templateId,
    width: world.width,
    height: world.height,
    kingdoms: alive.length,
    cities: world.cities.filter((c) => c.alive).length,
    pop,
    version: SAVE_VERSION,
  };
}

export async function saveGame(slotId, world, opts = {}) {
  const payload = {
    id: slotId,
    meta: { ...(opts.meta || {}), ...makeMeta(world, opts.name, opts.type || 'manual') },
    data: world.toJSON(),
  };
  // 用 JSON 字符串存，避免 structured clone 大型嵌套对象的问题
  payload.json = JSON.stringify(payload.data);
  delete payload.data;
  await tx('readwrite', (store) => store.put(payload));
  return payload.meta;
}

export async function loadGame(slotId) {
  const rec = await tx('readonly', (store) => store.get(slotId));
  if (!rec) return null;
  const data = rec.json ? JSON.parse(rec.json) : rec.data;
  const world = World.fromJSON(data);
  return { world, meta: rec.meta || {} };
}

export async function deleteSave(slotId) {
  await tx('readwrite', (store) => store.delete(slotId));
}

export async function listSaves() {
  const all = await tx('readonly', (store) => store.getAll());
  const list = (all || []).map((r) => ({ id: r.id, ...r.meta }));
  list.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
  return list;
}

export async function saveAutosave(world) {
  // 轮转两个自动存档槽，避免坏档覆盖
  try {
    const cur = await tx('readonly', (store) => store.get('auto_1'));
    if (cur) {
      await tx('readwrite', (store) => store.put({ ...cur, id: 'auto_2' }));
    }
    await saveGame('auto_1', world, { type: 'auto', name: `自动存档 · ${world.year}年` });
    return true;
  } catch (e) {
    console.warn('[autosave]', e);
    return false;
  }
}

export function exportWorld(world) {
  const payload = {
    format: 'civilbox-save',
    version: SAVE_VERSION,
    exportedAt: new Date().toISOString(),
    meta: makeMeta(world, world.name, 'export'),
    data: world.toJSON(),
  };
  return JSON.stringify(payload);
}

export function importWorld(jsonText) {
  const payload = typeof jsonText === 'string' ? JSON.parse(jsonText) : jsonText;
  if (!payload || payload.format !== 'civilbox-save' || !payload.data) {
    throw new Error('不是有效的 Civilbox 存档文件');
  }
  const world = World.fromJSON(payload.data);
  return { world, meta: payload.meta || {} };
}
