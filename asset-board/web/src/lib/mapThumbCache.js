// mapThumbCache.js — 地图真缩略图缓存（AB-PLAN-91 / BW-1）
// 策略：按 thumb-data 的 source_hash 内容寻址缓存已渲染的 Canvas 缩略图（data URL + 元数据）。
// 存储：优先 IndexedDB（object store `thumbs`，keyPath `source_hash`）；IndexedDB 不可用或运行中报错时
// 自动降级为进程内 Map（get/put/evictOld 语义保持一致），不抛出未处理异常。
// 纯逻辑可注入 indexedDB（测试用 mock），不依赖 Vue/DOM。

const DEFAULT_DB_NAME = 'assetboard-map-thumbs';
const DEFAULT_STORE_NAME = 'thumbs';
const DEFAULT_MAX_ENTRIES = 60;

function normalizeHash(hash) {
  return String(hash === undefined || hash === null ? '' : hash).trim();
}

function toEntry(hash, payload, savedAt, seq) {
  const p = typeof payload === 'string' ? { data_url: payload } : (payload || {});
  const dataUrl = String(p.data_url || p.dataUrl || '');
  return {
    source_hash: hash,
    data_url: dataUrl,
    width: Number(p.width) || 0,
    height: Number(p.height) || 0,
    downsampled: !!p.downsampled,
    total_cells: Number(p.total_cells) || 0,
    saved_at: savedAt,
    seq,
  };
}

function oldestFirst(a, b) {
  const da = Number(a && a.saved_at) || 0;
  const db = Number(b && b.saved_at) || 0;
  if (da !== db) return da - db;
  return (Number(a && a.seq) || 0) - (Number(b && b.seq) || 0);
}

function reqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject((req && req.error) || new Error('IndexedDB request failed'));
  });
}

function txToPromise(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject((tx && tx.error) || new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject((tx && tx.error) || new Error('IndexedDB transaction aborted'));
  });
}

/**
 * 创建缩略图缓存实例。
 * @param {object} [opts]
 * @param {IDBFactory|null} [opts.indexedDB] 显式注入（传 null 强制内存降级）
 * @param {string} [opts.dbName]
 * @param {string} [opts.storeName]
 * @param {number} [opts.maxEntries] evictOld 默认保留条数
 * @param {boolean} [opts.forceMemory] 强制不使用 IndexedDB
 */
export function createThumbCache(opts = {}) {
  const idbFactory = opts.indexedDB !== undefined
    ? opts.indexedDB
    : (typeof globalThis !== 'undefined' ? (globalThis.indexedDB || null) : null);
  const dbName = String(opts.dbName || DEFAULT_DB_NAME);
  const storeName = String(opts.storeName || DEFAULT_STORE_NAME);
  const maxEntries = Number(opts.maxEntries) > 0 ? Math.floor(Number(opts.maxEntries)) : DEFAULT_MAX_ENTRIES;

  const mem = new Map(); // source_hash -> entry（始终镜像一份，IDB 故障时无缝降级）
  let degraded = !!opts.forceMemory || !idbFactory;
  let dbPromise = null;
  let dbRef = null;
  let seq = 0;
  let lastSavedAt = 0;

  function nextSavedAt() {
    const now = Date.now();
    lastSavedAt = now > lastSavedAt ? now : lastSavedAt + 1;
    return lastSavedAt;
  }

  function degrade() {
    degraded = true;
    dbPromise = null;
    if (dbRef) { try { dbRef.close(); } catch { /* noop */ } }
    dbRef = null;
  }

  function ensureDb() {
    if (degraded || !idbFactory) return Promise.reject(new Error('indexedDB unavailable'));
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      let req;
      try { req = idbFactory.open(dbName, 1); } catch (e) { reject(e); return; }
      if (!req) { reject(new Error('indexedDB open returned null')); return; }
      req.onupgradeneeded = () => {
        try {
          const db = req.result;
          if (db && db.objectStoreNames && !db.objectStoreNames.contains(storeName)) {
            db.createObjectStore(storeName, { keyPath: 'source_hash' });
          }
        } catch (e) { try { req.onerror && req.onerror(); } catch { /* noop */ } }
      };
      req.onsuccess = () => { dbRef = req.result; resolve(req.result); };
      req.onerror = () => reject((req && req.error) || new Error('indexedDB open failed'));
      req.onblocked = () => reject(new Error('indexedDB open blocked'));
    }).catch((e) => { degrade(); throw e; });
    return dbPromise;
  }

  async function idbGet(key) {
    const db = await ensureDb();
    const tx = db.transaction(storeName, 'readonly');
    const done = txToPromise(tx);
    const val = await reqToPromise(tx.objectStore(storeName).get(key));
    await done;
    return val || null;
  }

  async function idbPut(entry) {
    const db = await ensureDb();
    const tx = db.transaction(storeName, 'readwrite');
    const done = txToPromise(tx);
    tx.objectStore(storeName).put(entry);
    await done;
  }

  async function idbDelete(key) {
    const db = await ensureDb();
    const tx = db.transaction(storeName, 'readwrite');
    const done = txToPromise(tx);
    tx.objectStore(storeName).delete(key);
    await done;
  }

  async function idbGetAll() {
    const db = await ensureDb();
    const tx = db.transaction(storeName, 'readonly');
    const done = txToPromise(tx);
    const store = tx.objectStore(storeName);
    const rows = typeof store.getAll === 'function' ? await reqToPromise(store.getAll()) : [];
    await done;
    return Array.isArray(rows) ? rows : [];
  }

  async function get(hash) {
    const key = normalizeHash(hash);
    if (!key) return null;
    if (!degraded) {
      try {
        const val = await idbGet(key);
        if (val) return val;
      } catch { degrade(); }
    }
    return mem.get(key) || null;
  }

  async function put(hash, payload) {
    const key = normalizeHash(hash);
    if (!key) return false;
    const entry = toEntry(key, payload, nextSavedAt(), ++seq);
    if (!entry.data_url) return false;
    mem.set(key, entry);
    if (!degraded) {
      try { await idbPut(entry); } catch { degrade(); }
    }
    return true;
  }

  async function remove(hash) {
    const key = normalizeHash(hash);
    if (!key) return false;
    const had = mem.delete(key);
    let existed = had;
    if (!degraded) {
      try {
        const cur = await idbGet(key);
        if (cur) existed = true;
        await idbDelete(key);
      } catch { degrade(); }
    }
    return existed;
  }

  /**
   * 淘汰最旧条目，保留最新 limit 条（默认实例 maxEntries）。
   * @returns {Promise<number>} 被淘汰的不同 source_hash 数量
   */
  async function evictOld(limit = maxEntries) {
    const keep = Math.max(0, Math.floor(Number.isFinite(Number(limit)) ? Number(limit) : maxEntries));
    const removed = new Set();

    const memSorted = [...mem.values()].sort(oldestFirst);
    while (memSorted.length > keep) {
      const e = memSorted.shift();
      if (e && e.source_hash) { mem.delete(e.source_hash); removed.add(e.source_hash); }
    }

    if (!degraded) {
      try {
        const all = (await idbGetAll()).filter((e) => e && e.source_hash);
        const sorted = all.sort(oldestFirst);
        const excess = sorted.slice(0, Math.max(0, sorted.length - keep));
        if (excess.length) {
          const db = await ensureDb();
          const tx = db.transaction(storeName, 'readwrite');
          const done = txToPromise(tx);
          const store = tx.objectStore(storeName);
          for (const e of excess) {
            store.delete(e.source_hash);
            mem.delete(e.source_hash);
            removed.add(e.source_hash);
          }
          await done;
        }
      } catch { degrade(); }
    }
    return removed.size;
  }

  async function clear() {
    mem.clear();
    if (!degraded) {
      try {
        const db = await ensureDb();
        const tx = db.transaction(storeName, 'readwrite');
        const done = txToPromise(tx);
        tx.objectStore(storeName).clear();
        await done;
      } catch { degrade(); }
    }
  }

  return {
    get,
    put,
    evictOld,
    remove,
    clear,
    isDegraded: () => degraded,
    size: () => mem.size,
    maxEntries: () => maxEntries,
  };
}

// ─── 默认单例（模块级便捷 API，供 MapThumb.vue 使用）───
let defaultCache = null;
function getDefaultCache() {
  if (!defaultCache) defaultCache = createThumbCache();
  return defaultCache;
}

export function getCachedThumb(sourceHash) { return getDefaultCache().get(sourceHash); }
export function putCachedThumb(sourceHash, payload) { return getDefaultCache().put(sourceHash, payload); }
export function evictOld(limit) { return getDefaultCache().evictOld(limit); }
export function removeCachedThumb(sourceHash) { return getDefaultCache().remove(sourceHash); }
export function isThumbCacheDegraded() { return getDefaultCache().isDegraded(); }
export function resetDefaultThumbCacheForTest() { defaultCache = null; }

export default {
  createThumbCache,
  getCachedThumb,
  putCachedThumb,
  evictOld,
  removeCachedThumb,
  isThumbCacheDegraded,
};
