/* ─────────────────────────────────────────────────────────
   data.js — apt-data 실시간 통신 + 전고/전저 계산 + 전국/네이버 단지 검색 + XLSX/ZIP 빌더
   ───────────────────────────────────────────────────────── */
let _xlsxP = null;
function needXLSX() {
  if (typeof XLSX !== 'undefined') return Promise.resolve();
  if (!_xlsxP) _xlsxP = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'lib/xlsx.full.min.js';
    s.onload = () => res();
    s.onerror = () => { _xlsxP = null; rej(new Error('엑셀 도구(lib/xlsx.full.min.js)를 불러오지 못했습니다.')); };
    document.head.appendChild(s);
  });
  return _xlsxP;
}

const Data = (() => {
  const cache = new Map();
  let verP = null, mapP = null;

  function dataVer() {
    if (!verP) verP = getJson('status.json', null)
      .then(j => (j && (j.updatedAt || j.lastUpdate) ? encodeURIComponent(String(j.updatedAt || j.lastUpdate)) : String(Math.floor(Date.now() / 600000))))
      .catch(() => String(Math.floor(Date.now() / 600000)));
    return verP;
  }

  function verMap() {
    if (!mapP) mapP = fetch(`${CONFIG.DATA_URL}/ver.json?t=${Math.floor(Date.now() / 60000)}`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null)).catch(() => null);
    return mapP;
  }

  async function withVer(path) {
    const m = await verMap();
    if (m && m.f) {
      let v = m.f[path];
      if (!v) {
        const t = /^(sale|rent)\/(\d{5})\/(\d{4})\.json$/.exec(path);
        if (t && +t[3] < (m.y0 || 0)) v = m.f[`${t[1]}/${t[2]}/old`];
      }
      if (v) return `${CONFIG.DATA_URL}/${path}?v=${v}`;
    }
    return `${CONFIG.DATA_URL}/${path}?v=${await dataVer()}`;
  }

  function getJson(path, fallback) {
    if (!cache.has(path)) {
      const p = path === 'status.json'
        ? fetch(`${CONFIG.DATA_URL}/${path}`, { cache: 'no-cache' })
        : withVer(path).then(u => fetch(u));
      cache.set(path, p.then(r => (r.ok ? r.json() : fallback)).catch(() => fallback));
    }
    return cache.get(path);
  }

  const regions = () => getJson('regions.json', []);
  const status = () => getJson('status.json', null);
  const index = (code) => getJson(`index/${code}.json`, { c: {}, y: { sale: [], rent: [] } });

  async function loadYears(code, fromYear, toYear) {
    const idx = await index(code);
    const out = { sale: {}, rent: {} }, jobs = [];
    for (const kind of ['sale', 'rent']) {
      for (const y of idx.y[kind] || []) {
        if (y >= fromYear && y <= toYear) {
          jobs.push(getJson(`${kind}/${code}/${y}.json`, {}).then(d => { out[kind][y] = d; }));
        }
      }
    }
    await Promise.all(jobs);
    return out;
  }

  function parseKey(key) {
    const p = String(key || '').split('|');
    return { dong: p[0] || '', jibun: p[1] || '', name: p.slice(2).join('|') };
  }

  function eachTrade(yearMap, keyFilter, fn) {
    for (const y of Object.keys(yearMap)) {
      const ydata = yearMap[y];
      for (const key in ydata) {
        if (keyFilter && !keyFilter(key)) continue;
        const areas = ydata[key];
        for (const akey in areas) {
          const direct = akey.endsWith('d');
          const area = parseFloat(akey);
          const g = Math.floor(area);
          const flat = areas[akey];
          for (let i = 0; i < flat.length; i += 3) {
            fn(key, { d: y * 10000 + flat[i], area, g, direct, floor: flat[i + 1], price: flat[i + 2] });
          }
        }
      }
    }
  }

  const ymAdd = (ym, k) => {
    const t = Math.floor(ym / 100) * 12 + (ym % 100) - 1 + k;
    return Math.floor(t / 12) * 100 + (t % 12) + 1;
  };

  function peakTrough(trades) {
    const PR = CONFIG.PEAK_RANGE || [202101, 202212], TT = CONFIG.TROUGH_TO || 202412, SCAN = Math.floor((CONFIG.PEAK_FROM || 20200101) / 100);
    const mp = new Map();
    for (const t of trades || []) {
      if (!t || !(t.price > 0) || !t.d) continue;
      const ym = Math.floor(t.d / 100), o = mp.get(ym);
      if (o) { o.s += t.price; o.n++; } else mp.set(ym, { s: t.price, n: 1 });
    }
    const yms = [...mp.keys()].sort((a, b) => a - b);
    const avg = (ym) => { const o = mp.get(ym); return o ? o.s / o.n : null; };
    const win = (ym, lo, hi) => {
      let s = 0, n = 0;
      for (let k = -1; k <= 1; k++) { const x = ymAdd(ym, k); if (x < lo || x > hi) continue; const o = mp.get(x); if (o) { s += o.s; n += o.n; } }
      return n ? s / n : null;
    };
    const snap = (ym, lo, hi, low) => {
      let best = null;
      for (let k = -1; k <= 1; k++) {
        const x = ymAdd(ym, k); if (x < lo || x > hi || !mp.has(x)) continue;
        const p = avg(x); if (best == null || (low ? p < avg(best) : p > avg(best))) best = x;
      }
      return best;
    };
    const mk = (ym) => { const o = mp.get(ym); return { d: ym * 100 + 1, ym, price: Math.round(o.s / o.n), n: o.n, m: 1 }; };

    let pk = null;
    for (const ym of yms) if (ym >= PR[0] && ym <= PR[1] && (pk == null || avg(ym) >= avg(pk))) pk = ym;
    let tr = null;
    if (pk != null) {
      const lo = ymAdd(pk, 1), hi = TT;
      let c = null, cw = null;
      for (const ym of yms) if (ym >= lo && ym <= hi) { const w = win(ym, lo, hi); if (cw == null || w < cw) { c = ym; cw = w; } }
      if (c != null) tr = snap(c, lo, hi, true);
    }
    const last = yms.length ? yms[yms.length - 1] : null;
    let out = null, outW = null;
    const pkP = pk != null ? avg(pk) : null;
    for (const ym of yms) {
      if (ym < SCAN || (ym >= PR[0] && ym <= PR[1])) continue;
      const before = ym < PR[0], lo = before ? SCAN : ymAdd(PR[1], 1), hi = before ? ymAdd(PR[0], -1) : 999912;
      const w = win(ym, lo, hi);
      if (w != null && (pkP == null || w > pkP) && (outW == null || w > outW)) { out = ym; outW = w; }
    }
    if (out != null) { const before = out < PR[0]; out = snap(out, before ? SCAN : ymAdd(PR[1], 1), before ? ymAdd(PR[0], -1) : 999912, false); }

    const peak = pk != null ? mk(pk) : null, trough = tr != null ? mk(tr) : null, recent = last != null ? mk(last) : null, outside = out != null ? mk(out) : null;
    return { peak, trough, recent, outside, warn: !!outside, hot: !!(peak && recent && recent.price > peak.price) };
  }

  async function complexTrades(code, key, g, fromYear, toYear) {
    const data = await loadYears(code, fromYear, toYear);
    const out = { sale: [], rent: [] };
    for (const kind of ['sale', 'rent']) {
      eachTrade(data[kind], k => k === key, (k, t) => { if (g == null || t.g === g) out[kind].push(t); });
      out[kind].sort((a, b) => a.d - b.d);
    }
    return out;
  }

  const STATUS_FILES = ['status.json', 'extra_status.json', 'kapt_file_status.json', 'population_status.json', 'supply_status.json', 'migration_status.json', 'bldg_status.json'];
  function refreshStatus() { STATUS_FILES.forEach(f => cache.delete(f)); mapP = null; verP = null; }

  let EX = {}, namesP = null;
  const names = () => namesP || (namesP = Promise.all([getJson('names.json', null), getJson('names_extra.json', null)]).then(([a, x]) => {
    if (!a || !a.r) return a;
    EX = (x && x.r) || {};
    const r = {}; let n = a.n || 0;
    for (const c of Object.keys(a.r)) r[c] = a.r[c];
    for (const c of Object.keys(EX)) {
      const have = new Set(r[c] || []), add = Object.keys(EX[c]).filter(k => !have.has(k));
      if (add.length) { r[c] = (r[c] || []).concat(add); n += add.length; }
    }
    return { ...a, n, r };
  }));

  const signals = () => getJson('signals.json', null);
  const kbWeekly = () => getJson('kb_weekly.json', null);
  const extraStatus = () => getJson('extra_status.json', null);
  const kaptFile = () => getJson('kapt_file_status.json', null);

  return { json: getJson, verUrl: withVer, refreshStatus, regions, status, index, loadYears, parseKey, eachTrade, peakTrough, ymAdd, complexTrades, signals, kbWeekly, extraStatus, kaptFile, names };
})();

const U = {
  esc: (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
  price(v) {
    if (v == null) return '-';
    const neg = v < 0; v = Math.abs(Math.round(v));
    const eok = Math.floor(v / 10000), rest = v % 10000;
    const txt = eok ? `${eok}억${rest ? ' ' + rest.toLocaleString() : ''}` : rest.toLocaleString();
    return (neg ? '-' : '') + txt;
  },
  date: (d) => (d ? `${String(d).slice(2, 4)}.${String(d).slice(4, 6)}.${String(d).slice(6, 8)}` : ''),
  ptd: (t) => (!t ? '' : t.m ? `${String(t.ym).slice(0, 4)}.${String(t.ym).slice(4, 6)}${t.n === 1 ? ' · 1건' : ''}` : U.date(t.d)),
  toast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg; el.hidden = false;
    clearTimeout(U._t); U._t = setTimeout(() => { el.hidden = true; }, 3400);
  },
  async buildXlsxBytes(sheets) {
    await needXLSX();
    const wb = XLSX.utils.book_new();
    for (const s of sheets) {
      const ws = XLSX.utils.aoa_to_sheet(s.rows);
      const head = s.rows[0] || [];
      ws['!cols'] = head.map((h, i) => ({
        wch: Math.min(40, Math.max(String(h).length * 2, ...s.rows.slice(1, 200).map(r => String(r[i] ?? '').length * 1.3)) + 2),
      }));
      XLSX.utils.book_append_sheet(wb, ws, s.name.slice(0, 31));
    }
    const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
    return new Uint8Array(out);
  },
  async xlsx(filename, sheets) {
    await needXLSX();
    const wb = XLSX.utils.book_new();
    for (const s of sheets) {
      const ws = XLSX.utils.aoa_to_sheet(s.rows);
      const head = s.rows[0] || [];
      ws['!cols'] = head.map((h, i) => ({
        wch: Math.min(40, Math.max(String(h).length * 2, ...s.rows.slice(1, 200).map(r => String(r[i] ?? '').length * 1.3)) + 2),
      }));
      XLSX.utils.book_append_sheet(wb, ws, s.name.slice(0, 31));
    }
    XLSX.writeFile(wb, filename);
  },
  /* 무의존성 순수 JS UTF-8 ZIP 아카이브 생성기 (브라우저 다중 다운로드 차단 우회용) */
  zip(zipFilename, files) {
    const enc = new TextEncoder();
    const crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      crcTable[i] = c >>> 0;
    }
    const crc32 = (u8) => {
      let crc = 0xFFFFFFFF;
      for (let i = 0; i < u8.length; i++) crc = crcTable[(crc ^ u8[i]) & 0xFF] ^ (crc >>> 8);
      return (crc ^ 0xFFFFFFFF) >>> 0;
    };
    const dt = new Date();
    const dosTime = ((dt.getHours() & 0x1F) << 11) | ((dt.getMinutes() & 0x3F) << 5) | ((Math.floor(dt.getSeconds() / 2)) & 0x1F);
    const dosDate = (((Math.max(1980, dt.getFullYear()) - 1980) & 0x7F) << 9) | (((dt.getMonth() + 1) & 0x0F) << 5) | (dt.getDate() & 0x1F);

    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const f of files) {
      const nameBytes = enc.encode(f.name);
      const dataBytes = f.data instanceof Uint8Array ? f.data : new Uint8Array(f.data);
      const crc = crc32(dataBytes);
      const size = dataBytes.length;

      const lfh = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(lfh.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
      lv.setUint16(8, 0, true);      // STORE (no compression needed for .xlsx)
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, size, true);
      lv.setUint32(22, size, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      lfh.set(nameBytes, 30);

      localParts.push(lfh, dataBytes);

      const cdh = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(cdh.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, size, true);
      cv.setUint32(24, size, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      cdh.set(nameBytes, 46);

      centralParts.push(cdh);
      offset += lfh.length + size;
    }

    const cdSize = centralParts.reduce((s, p) => s + p.length, 0);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    const blob = new Blob([...localParts, ...centralParts, eocd], { type: 'application/zip' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = zipFilename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2500);
  },
  ymd: (dt) => dt.getFullYear() * 10000 + (dt.getMonth() + 1) * 100 + dt.getDate()
};

const Kit = (() => {
  let regMap = null;
  async function regions() {
    if (!regMap) regMap = new Map((await Data.regions()).map(r => [r[0], r]));
    return regMap;
  }
  return { regions };
})();

const Alias = (() => {
  const KEY = 'apt.alias.v1';
  let map = Store.get(KEY, {});
  const id = (code, key) => `${code}|${key}`;
  const of = (code, key) => map[id(code, key)]?.a || '';
  function set(code, key, text) {
    const v = (text || '').split(',').map(x => x.trim()).filter(Boolean).join(', ');
    if (v) map[id(code, key)] = { a: v }; else delete map[id(code, key)];
    Store.set(KEY, map);
  }
  function ask(code, key, name) {
    const v = prompt(`"${name}" 의 별칭 (쉼표로 구분, 비우면 삭제)`, of(code, key));
    if (v == null) return false;
    set(code, key, v);
    U.toast(v.trim() ? '별칭을 저장했습니다.' : '별칭을 삭제했습니다.');
    return true;
  }
  const all = () => Object.keys(map).map(k => ({ k, code: k.slice(0, 5), key: k.slice(6), a: map[k].a }));
  const reload = () => { map = Store.get(KEY, {}); };
  return { of, set, ask, all, reload };
})();

const Finder = (() => {
  let list = null, state = '', loading = null;
  let nvMap = new Map();
  const KIND = { A04: '재건축', B01: '분양권' };

  async function nvAll() {
    const t = Math.floor(Date.now() / 600000);
    const get = (f) => fetch(`${CONFIG.DATA_URL}/naver/${f}?t=${t}`).then(r => (r.ok ? r.json() : null)).catch(() => null);
    const idx = await get('index.json');
    const codes = Object.keys((idx && idx.r) || {});
    const files = await Promise.all(codes.map(c => get(`${c}.json`)));
    return files.map((f, i) => ({ code: (f && f.code) || codes[i], items: (f && f.items) || [] }));
  }

  const BRAND = [
    [/e-?편한/g, '이편한'], [/이-편한/g, '이편한'],
    [/i-?park/g, '아이파크'], [/아이-파크/g, '아이파크'],
    [/sk-?view/g, 'sk뷰'], [/에스케이/g, 'sk'], [/sk-뷰/g, 'sk뷰'],
    [/the-?sharp|더#/g, '더샵'], [/hill-?state/g, '힐스테이트'],
    [/raemian/g, '래미안'], [/prugio/g, '푸르지오'], [/lotte-?castle/g, '롯데캐슬'],
    [/we'?ve/g, '위브'], [/(^|[^a-z])xi(?![a-z])/g, '$1자이'],
    [/맨숀/g, '맨션'], [/ⅰ/g, '1'], [/ⅱ/g, '2'], [/ⅲ/g, '3'],
  ];
  const norm = (t) => {
    let s = String(t || '').toLowerCase().replace(/\s+/g, '');
    for (const [re, to] of BRAND) s = s.replace(re, to);
    return s.replace(/아파트|apt|[·.,()\[\]_]/g, '');
  };

  function load() { return loading || (loading = load0()); }
  async function load0() {
    state = 'loading';
    const [names, regs, nv] = await Promise.all([Data.names(), Kit.regions(), nvAll().catch(() => [])]);
    list = [];
    const byKey = new Map();
    const make = (code, key, reg) => {
      const p = Data.parseKey(key);
      const x = { code, sido: reg[1], sgg: reg[2], key, dong: p.dong, jibun: p.jibun, name: p.name, n: norm(p.name), w: norm(reg[1] + reg[2] + p.dong + p.name) };
      list.push(x); byKey.set(code + '|' + key, x); return x;
    };
    if (names && names.r) {
      for (const code of Object.keys(names.r)) {
        const reg = regs.get(code); if (!reg) continue;
        for (const key of names.r[code]) make(code, key, reg);
      }
    }
    const jn = (j) => String(j || '').replace(/\s+/g, '').replace(/(외\d+필지|일원|일대|번지)$/g, '');
    const byJ = new Map();
    list.forEach(x => { if (x.jibun) { const k = `${x.code}|${x.dong}|${jn(x.jibun)}`; if (!byJ.has(k)) byJ.set(k, x); } });
    nvMap = new Map();
    const ordered = [];
    for (const { code, items } of nv) for (const it of items) ordered.push({ code, it });
    ordered.sort((a, b) => ((b.it.a || []).length ? 1 : 0) - ((a.it.a || []).length ? 1 : 0));
    for (const { code, it } of ordered) {
      let links = (it.a || []).filter(([c]) => regs.get(c));
      if (!links.length) { const y = byJ.get(`${code}|${it.dn}|${jn(it.j)}`); if (y && !y.nv) links = [[y.code, y.key]]; }
      const tg = links.length ? links : [[code, `${it.dn || ''}|${it.j || ''}|${it.nm || it.n}`]];
      for (const [c, k] of tg) {
        const reg = regs.get(c); if (!reg) continue;
        const x = byKey.get(c + '|' + k) || make(c, k, reg);
        x.nv = it.n; x.nvName = it.nm || x.name; x.kind = it.t || ''; x.hh = it.hh || null;
        x.yr = +String(it.ua || '').slice(0, 4) || null;
        x.nvOnly = !links.length;
        const nn = norm(it.nm); if (nn && nn !== x.n) { x.n2 = nn; x.w += nn; }
        nvMap.set(c + '|' + k, it);
      }
    }
    state = list.length ? 'ok' : 'none';
  }

  function find(q, max = 40) {
    const words = q.trim().split(/\s+/).map(norm).filter(Boolean);
    if (!list || !words.length) return [];
    const whole = norm(q), out = [], seen = new Set();
    const push = (x, score) => { const id = x.code + '|' + x.key; if (!seen.has(id)) { seen.add(id); out.push({ x, score }); } };
    for (const a of Alias.all()) if (norm(a.a).includes(whole)) { const x = list.find(v => v.code === a.code && v.key === a.key); if (x) push(x, 0); }
    for (const x of list) {
      if (out.length > 600) break;
      const n2 = x.n2 || '';
      if (x.n.startsWith(whole) || (n2 && n2.startsWith(whole))) push(x, 1);
      else if (x.n.includes(whole) || (n2 && n2.includes(whole))) push(x, 2);
      else if (words.every(w => x.w.includes(w))) push(x, 3);
    }
    return out.sort((a, b) => a.score - b.score || a.x.name.length - b.x.name.length || a.x.name.localeCompare(b.x.name, 'ko')).slice(0, max).map(v => v.x);
  }

  function attach(input, onPick) {
    if (!input) return;
    const host = input.parentElement; host.classList.add('fhost');
    const box = document.createElement('div'); box.className = 'fdrop'; box.hidden = true; host.appendChild(box);
    let hits = [], timer;
    const show = async () => {
      const q = input.value.trim();
      if (q.length < 2) { box.hidden = true; return; }
      if (state !== 'ok' && state !== 'none') { box.innerHTML = '<p>단지 목록을 불러오는 중…</p>'; box.hidden = false; await load(); if (input.value.trim() !== q) return; }
      if (state === 'none') { box.innerHTML = '<p>전국 단지 목록을 아직 불러오지 못했습니다.</p>'; box.hidden = false; return; }
      hits = find(q);
      box.innerHTML = hits.length ? hits.map((x, i) => `<button type="button" data-i="${i}">
        <b>${U.esc(x.nvName || x.name)}</b>${KIND[x.kind] ? ` <span class="ftag">${KIND[x.kind]}</span>` : ''}
        <small>${U.esc(x.sido)} ${U.esc(x.sgg)} ${U.esc(x.dong)}${x.hh ? ` · ${(+x.hh).toLocaleString()}세대` : ''}${Alias.of(x.code, x.key) ? ' · 별칭 ' + U.esc(Alias.of(x.code, x.key)) : ''}</small>
      </button>`).join('') : '<p>검색 결과가 없습니다.</p>';
      box.hidden = false;
    };
    input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(show, 180); });
    input.addEventListener('focus', () => { if (input.value.trim().length >= 2) show(); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') box.hidden = true;
      if (e.key === 'Enter' && !box.hidden && hits.length) { e.preventDefault(); pick(0); }
    });
    const pick = (i) => { const x = hits[i]; if (!x) return; box.hidden = true; input.value = x.nvName || x.name; onPick(x); };
    box.addEventListener('mousedown', (e) => e.preventDefault());
    box.addEventListener('click', (e) => { const b = e.target.closest('button[data-i]'); if (b) pick(+b.dataset.i); });
    input.addEventListener('blur', () => setTimeout(() => { box.hidden = true; }, 150));
  }

  const naver = (code, key) => nvMap.get(code + '|' + key) || null;
  return { attach, find, load, naver };
})();

const CK = (() => {
  const v = (n, d) => (getComputedStyle(document.documentElement).getPropertyValue(n).trim() || d);
  const C = { sale: () => v('--c-sale', '#f97316'), rent: () => v('--c-rent', '#10b981'), quote: () => v('--c-quote', '#3b82f6') };
  function init() {
    if (typeof Chart === 'undefined') return;
    Chart.defaults.font.family = "'Pretendard', sans-serif";
    Chart.defaults.color = '#94a3b8';
    Chart.defaults.animation = false;
  }
  return { C, init };
})();
