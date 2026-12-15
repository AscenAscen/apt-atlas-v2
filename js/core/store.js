/* ─────────────────────────────────────────────────────────
   store.js — IndexedDB 통합 저장소 + 안전 복구 지점 + v1 백업 호환(Vault)
   ───────────────────────────────────────────────────────── */
const Store = (() => {
  const cache = new Map();
  let db = null, started = null;
  const MIRROR_MAX = 200000;
  const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

  function openDb(name, ver, upgrade) {
    return new Promise((res, rej) => {
      const r = indexedDB.open(name, ver);
      r.onupgradeneeded = () => upgrade(r.result);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
      r.onblocked = () => rej(new Error('blocked'));
    });
  }

  const put = (k, v) => {
    if (!db) return;
    try { db.transaction('kv', 'readwrite').objectStore('kv').put(v, k); } catch (e) { console.error(e); }
  };

  function ready() {
    if (started) return started;
    started = (async () => {
      try {
        db = await Promise.race([
          openDb('apt-atlas-v2', 1, (d) => {
            if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
          }),
          new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 3500))
        ]);
        const os = db.transaction('kv').objectStore('kv');
        const [keys, vals] = await Promise.all([req(os.getAllKeys()), req(os.getAll())]);
        keys.forEach((k, i) => cache.set(k, vals[i]));
      } catch (e) {
        console.warn('IndexedDB를 쓸 수 없어 localStorage를 사용합니다.', e);
        db = null;
      }
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.startsWith('apt.') && !cache.has(k)) {
            const v = localStorage.getItem(k);
            cache.set(k, v);
            put(k, v);
          }
        }
      } catch (e) {}
    })();
    return started;
  }

  function get(key, fallback) {
    try {
      const v = cache.has(key) ? cache.get(key) : null;
      return v ? JSON.parse(v) : fallback;
    } catch (e) { return fallback; }
  }

  function set(key, value) {
    let v;
    try { v = JSON.stringify(value); } catch (e) { return false; }
    cache.set(key, v);
    try {
      if (v.length <= MIRROR_MAX) localStorage.setItem(key, v);
      else localStorage.removeItem(key);
    } catch (e) {}
    if (db) put(key, v);
    return true;
  }

  function remove(key) {
    cache.delete(key);
    try { localStorage.removeItem(key); } catch (e) {}
    if (db) try { db.transaction('kv', 'readwrite').objectStore('kv').delete(key); } catch (e) {}
  }

  function usage() {
    let n = 0;
    for (const [k, v] of cache) if (k.startsWith('apt.')) n += (k.length + v.length) * 2;
    return { bytes: n, big: !!db };
  }

  const keys = () => [...cache.keys()].filter(k => String(k).startsWith('apt.'));
  return { ready, get, set, remove, usage, keys, openDb, req };
})();

/* ── 안전 복구 지점 (최대 20개 자동 보관) ── */
const Safety = (() => {
  const MAX = 20;
  let sdb = null;
  async function getDb() {
    if (sdb) return sdb;
    sdb = await Store.openDb('apt-atlas-v2-safety', 1, (d) => {
      if (!d.objectStoreNames.contains('points')) d.createObjectStore('points', { keyPath: 'id' });
    });
    return sdb;
  }
  function dumpStore() {
    const out = {};
    for (const k of Store.keys()) out[k] = Store.get(k, null);
    return out;
  }
  async function point(label, detail = '') {
    try {
      const d = await getDb();
      const rec = {
        id: Date.now(),
        at: new Date().toISOString().slice(0, 16).replace('T', ' '),
        label,
        detail,
        store: dumpStore()
      };
      await Store.req(d.transaction('points', 'readwrite').objectStore('points').put(rec));
      const all = await list();
      if (all.length > MAX) {
        const tx = d.transaction('points', 'readwrite').objectStore('points');
        for (const old of all.slice(MAX)) tx.delete(old.id);
      }
      return true;
    } catch (e) { console.error(e); return false; }
  }
  async function list() {
    try {
      const d = await getDb();
      const all = await Store.req(d.transaction('points').objectStore('points').getAll());
      return all.sort((a, b) => b.id - a.id);
    } catch (e) { return []; }
  }
  async function restore(id) {
    const all = await list();
    const target = all.find(x => x.id === id);
    if (!target) return false;
    await point('복구 지점 되돌리기 직전', `${target.at} 시점으로 복원 전`);
    for (const k of Store.keys()) Store.remove(k);
    for (const [k, v] of Object.entries(target.store || {})) Store.set(k, v);
    return true;
  }
  return { point, list, restore };
})();

/* ── v1 백업 이관 및 전체 백업 관리 (Vault) ── */
const Vault = (() => {
  const SKIP = new Set(['apt.lastBackup', 'apt.lock', 'apt.saves.fallback', 'apt.sync.v1']);

  function exportBackup() {
    const store = {};
    for (const k of Store.keys()) {
      if (!SKIP.has(k)) store[k] = Store.get(k, null);
    }
    const obj = {
      type: 'apt-full',
      v: 2,
      app: 'apt-atlas-v2',
      savedAt: new Date().toISOString(),
      store
    };
    const d = new Date(), ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `단지아틀라스v2_백업_${ymd}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    Store.set('apt.lastBackup', Date.now());
  }

  async function importBackupObject(obj, merge = true) {
    if (!obj || typeof obj !== 'object') throw new Error('올바른 백업 파일 형식이 아닙니다.');
    await Safety.point('백업 불러오기 직전', obj.savedAt || '수동 업로드');

    let incoming = {};
    if (obj.type === 'apt-full' && obj.store) {
      incoming = obj.store;
    } else if (obj.type === 'apt-tracking') {
      if (obj.items) incoming['apt.tracking.v1'] = obj.items;
      if (obj.folders) incoming['apt.folders.v1'] = obj.folders;
      if (obj.months) incoming['apt.trkMonths.v1'] = obj.months;
      if (obj.survey) incoming['apt.survey.v1'] = obj.survey;
      Object.assign(incoming, obj.extra || (obj.grouping ? { 'apt.grouping.v1': obj.grouping } : {}));
    } else {
      throw new Error('단지 아틀라스(v1 또는 v2) 백업 JSON 파일이 아닙니다.');
    }

    if (!merge) {
      for (const k of Store.keys()) if (!SKIP.has(k)) Store.remove(k);
    }

    let count = 0;
    for (const [k, val] of Object.entries(incoming)) {
      if (SKIP.has(k) || val === undefined) continue;
      const cur = Store.get(k, null);
      if (!merge || !cur) {
        Store.set(k, val);
      } else if (k === 'apt.onepan.v1' && typeof val === 'object' && !Array.isArray(val)) {
        const merged = { ...cur };
        for (const [nv, it] of Object.entries(val)) {
          if (!merged[nv]) { merged[nv] = it; continue; }
          const sel = [...new Set([...(merged[nv].sel || []), ...(it.sel || [])])];
          const h = { ...(merged[nv].h || {}) };
          for (const [g, ymMap] of Object.entries(it.h || {})) h[g] = { ...(h[g] || {}), ...ymMap };
          merged[nv] = { ...merged[nv], ...it, sel, h };
        }
        Store.set(k, merged);
      } else if (k === 'apt.tracking.v1' && Array.isArray(val)) {
        const byId = new Map((Array.isArray(cur) ? cur : []).map(x => [x.id, x]));
        for (const it of val) {
          const old = byId.get(it.id);
          byId.set(it.id, old ? { ...old, ...it, quotes: { ...(old.quotes || {}), ...(it.quotes || {}) } } : it);
        }
        Store.set(k, [...byId.values()]);
      } else if (typeof val === 'object' && !Array.isArray(val) && typeof cur === 'object' && !Array.isArray(cur)) {
        Store.set(k, { ...cur, ...val });
      } else {
        Store.set(k, val);
      }
      count++;
    }
    return count;
  }

  return { exportBackup, importBackupObject };
})();

/* ── 시세트래킹 읽기 전용 조회기 (한판정리 '시세트래킹 단지로 보기' 지원) ── */
const TrackingLite = (() => {
  const all = () => Store.get('apt.tracking.v1', []) || [];
  const folderList = () => {
    const base = Store.get('apt.folders.v1', ['기본']) || ['기본'];
    const set = new Set(base);
    all().forEach(it => (it.folders || []).forEach(f => set.add(f)));
    return [...set];
  };
  return { all, folderList };
})();
