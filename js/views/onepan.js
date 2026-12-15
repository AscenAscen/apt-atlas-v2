/* ─────────────────────────────────────────────────────────
   onepan.js — 한판정리 v2 (코어 계산 + 아틀라스 수집 왕복 + 가용현금 진입 필터)
   ───────────────────────────────────────────────────────── */
const OnePanCore = (() => {
  const KEY = 'apt.onepan.v1', OKEY = 'apt.onepanOpts.v1', FKEY = 'apt.onepanFill.v1';
  const DEF_FILL = { sr: { on: false, per: 12 }, rr: { on: false, per: 12 } };
  const FILL_PER = [6, 12, 24, 36], RFB_PER = { m3: 3, m6: 6, m12: 12 };

  const SEOUL = [
    '11680', '11650', '11170', '11710',
    '11200', '11440', '11215', '11470',
    '11740', '11590', '11560', '11110', '11140',
    '11410', '11230', '11500', '11290', '11380', '11620', '11350',
    '11530', '11545', '11260', '11305', '11320'
  ];
  const GG = [
    '41290', '41135', '41465', '41173', '41131', '41463', '41133',
    '41310', '41410', '41192', '41194', '41196', '41461'
  ];
  const DEF_ORDER = [...SEOUL, ...GG];
  const DEF_OPTS = {
    v: 1, order: DEF_ORDER, band: { w: 1, lo: 3, hi: 30, cuts: null },
    rent: true, ls: true, empty: false, rf: null, trk: false, trkF: '',
    cmp: false, cmpOnly: false,
    f: { hh: 300, hhNa: true, yr: 0, ps: [], gmin: 0, gmax: 0 },
    log: [], vm: 0, cm: 'auto', axis: 'sale',
    ib: { w: 1, lo: 1, hi: 10, cuts: null }, sort: 'sd',
    budgetMax: 0, budgetOnly: false,
    rfb: 'm3', keep: 24, fav: [], notes: {},
    tagList: ['관심', '학군', '역세권', '임장완료', '보류'],
    show: { star: true, tag: true, memo: true, surge: false, real: false, rateBar: false },
    f2: { star: false, tag: '', surge: false },
    colFold: [], colHide: [], remindOff: ''
  };

  const S = { items: {}, opts: { ...DEF_OPTS }, fill: { sr: { ...DEF_FILL.sr }, rr: { ...DEF_FILL.rr } }, regMap: new Map() };

  function load() {
    const v = Store.get(KEY, null);
    S.items = v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    const o = Store.get(OKEY, null) || {};
    S.opts = {
      ...DEF_OPTS, ...o,
      band: { ...DEF_OPTS.band, ...(o.band || {}) },
      ib: { ...DEF_OPTS.ib, ...(o.ib || {}) },
      show: { ...DEF_OPTS.show, ...(o.show || {}) },
      f2: { ...DEF_OPTS.f2, ...(o.f2 || {}) },
      f: { ...DEF_OPTS.f, ...(o.f || {}) }
    };
    if (!Array.isArray(S.opts.order) || !S.opts.order.length) S.opts.order = DEF_ORDER.slice();
    const fl = Store.get(FKEY, null) || {};
    S.fill = { sr: { ...DEF_FILL.sr, ...(fl.sr || {}) }, rr: { ...DEF_FILL.rr, ...(fl.rr || {}) } };
  }

  const save = () => Store.set(KEY, S.items);
  const saveOpts = () => Store.set(OKEY, S.opts);
  const saveFill = () => Store.set(FKEY, S.fill);

  const ymOfAt = (at) => { const m = String(at || '').match(/(\d{4})\D{1,3}(\d{1,2})/); return m && +m[2] >= 1 && +m[2] <= 12 ? +m[1] * 100 + +m[2] : 0; };
  const ymAdd = (ym, k) => { let y = Math.floor(ym / 100), mo = (ym % 100) + k; while (mo < 1) { mo += 12; y--; } while (mo > 12) { mo -= 12; y++; } return y * 100 + mo; };
  const ymLabel = (ym) => `${Math.floor(ym / 100)}년 ${ym % 100}월`;
  const nowYm = () => { const d = new Date(); return d.getFullYear() * 100 + d.getMonth() + 1; };
  const hist = (it, g) => (it.h && it.h[g]) || {};
  const ymsOf = (map) => Object.keys(map || {}).map(Number).filter(y => y && map[y]).sort((a, b) => b - a);
  const recOf = (q) => {
    const r = {};
    ['s', 'sn', 'r', 'rn', 'sk', 'ls', 'lsd', 'at'].forEach(k => { if (q[k] !== undefined && q[k] !== null && q[k] !== '') r[k] = q[k]; });
    if (!('s' in r)) r.s = null;
    return r;
  };
  function syncQ(it, g) {
    const H = hist(it, g), y = ymsOf(H)[0];
    it.q = it.q || {};
    if (y) it.q[g] = { ...H[y] }; else if (it.h && it.h[g]) delete it.q[g];
  }

  function pickView(map) { const ys = ymsOf(map); if (!ys.length) return 0; if (!S.opts.vm) return ys[0]; return map[S.opts.vm] ? S.opts.vm : 0; }
  function pickCmp(map, base) {
    const ys = ymsOf(map), cm = String(S.opts.cm || 'auto');
    if (!base) return 0;
    if (cm === 'auto') return ys.find(y => y < base) || 0;
    if (/^m\d+$/.test(cm)) { const t = ymAdd(base, -+cm.slice(1)); return ys.find(y => y <= t) || 0; }
    const y = +cm; return y && y < base && map[y] ? y : 0;
  }
  function rentAlt(map, base) {
    const n = RFB_PER[S.opts.rfb]; if (!n || !base) return null;
    const lo = ymAdd(base, -n), y = ymsOf(map).find(x => x < base && x >= lo && map[x].r != null);
    return y ? { r: map[y].r, ym: y } : null;
  }
  function viewQ(map) {
    const vy = pickView(map); if (!vy) return { q: {}, vy: 0 };
    const q = { ...map[vy], ym: vy }, py = pickCmp(map, vy);
    if (py) q.prev = { s: map[py].s ?? null, r: map[py].r ?? null, sn: map[py].sn ?? null, rn: map[py].rn ?? null, at: ymLabel(py), ym: py };
    if (q.r == null) { const a = rentAlt(map, vy); if (a) { q.rAlt = a.r; q.rAltYm = a.ym; } }
    return { q, vy };
  }

  const Real = (() => {
    const byCode = new Map(), busy = new Map();
    const ymOfD = (d) => Math.floor(d / 100);
    function needFrom() {
      const fl = S.fill || DEF_FILL, base = S.opts.vm || nowYm();
      let back = S.opts.show && S.opts.show.real ? 12 : 0;
      if (fl.sr.on) back = Math.max(back, +fl.sr.per || 12);
      if (fl.rr.on) back = Math.max(back, +fl.rr.per || 12);
      return back ? Math.floor(ymAdd(base, -back) / 100) : 0;
    }
    const on = () => needFrom() > 0;
    const fresh = (c, from) => byCode.has(c) && byCode.get(c).from <= from;
    async function load(codes, cb) {
      const from = needFrom(); if (!from) return;
      const y = new Date().getFullYear();
      const todo = [...new Set(codes)].filter(c => c && !busy.has(c) && !fresh(c, from));
      if (!todo.length) return;
      await Promise.all(todo.map(async (code) => {
        const job = Data.loadYears(code, from, y)
          .then(data => byCode.set(code, { from, data, memo: new Map() }))
          .catch(() => byCode.set(code, { from, data: { sale: {}, rent: {} }, memo: new Map() }));
        busy.set(code, job); await job; busy.delete(code);
      }));
      if (cb) cb();
    }
    const ready = (code) => byCode.has(code);
    function scan(box, kind, key, g) {
      const out = [], ym = box.data[kind] || {};
      for (const y in ym) {
        const ar = (ym[y] || {})[key]; if (!ar) continue;
        for (const ak in ar) {
          if (ak.endsWith('d') || Math.floor(parseFloat(ak)) !== g) continue;
          const f = ar[ak], yy = +y * 10000;
          for (let i = 0; i < f.length; i += 3) out.push({ d: yy + f[i], price: f[i + 2], floor: f[i + 1] });
        }
      }
      return out.length ? out.sort((x, z) => z.d - x.d) : null;
    }
    function listOf(it, g, kind) {
      const box = byCode.get(it.code); if (!box || !it.key) return null;
      const mk = `${kind}|${it.key}|${g}`;
      if (box.memo.has(mk)) return box.memo.get(mk);
      const a = scan(box, kind, it.key, g) || scan(box, kind, it.key, g - 1) || scan(box, kind, it.key, g + 1);
      box.memo.set(mk, a); return a;
    }
    function latest(it, g, kind, base, per) {
      const a = listOf(it, g, kind); if (!a) return null;
      const hi = base || nowYm(), lo = ymAdd(hi, -(+per || 12));
      return a.find(t => ymOfD(t.d) <= hi && ymOfD(t.d) >= lo) || null;
    }
    const of = (it, g) => { const a = listOf(it, g, 'sale'); return a && a[0] ? a[0] : null; };
    return { load, ready, latest, of, on };
  })();

  const dShort = (d) => `${String(d).slice(2, 4)}.${String(d).slice(4, 6)}`;
  const noteOf = (n) => (S.opts.notes || {})[String(n)] || null;
  function setNote(n, patch) {
    const k = String(n), cur = { ...(S.opts.notes[k] || {}), ...patch };
    if (!cur.star && !(cur.tags || []).length && !cur.memo) delete S.opts.notes[k]; else S.opts.notes[k] = cur;
    saveOpts();
  }

  function enrich(c) {
    const q = c.q || {}, fl = S.fill || DEF_FILL, base = q.ym || S.opts.vm || nowYm();
    c.sR = null; c.rR = null; c.sNo = false;
    if (c.s == null && fl.sr.on) {
      const t = Real.latest(c.it, c.g, 'sale', base, fl.sr.per);
      if (t) { c.s = t.price; c.sR = t; } else c.sNo = Real.ready(c.it.code);
    }
    let r = q.r ?? q.rAlt ?? null;
    if (r == null && fl.rr.on) { const t = Real.latest(c.it, c.g, 'rent', base, fl.rr.per); if (t) { r = t.price; c.rR = t; } }
    c.rr = r; c.rAlt = q.r == null && q.rAlt != null;
    c.inv = c.s != null && r != null ? c.s - r : null;
    c.rate = c.s && r != null ? Math.round(r / c.s * 1000) / 10 : null;
    c.v = S.opts.axis === 'inv' ? c.inv : c.s;
    c.affordable = S.opts.budgetMax > 0 && c.inv != null && c.inv <= S.opts.budgetMax * 10000;
    c.note = noteOf(c.it.n);
    return c;
  }

  const fmt = (x) => (Number.isInteger(x) ? String(x) : x.toFixed(1).replace(/\.0$/, ''));
  function bands() {
    const inv = S.opts.axis === 'inv', b = inv ? S.opts.ib : S.opts.band;
    let cuts = Array.isArray(b.cuts) && b.cuts.length >= 2 ? [...new Set(b.cuts.map(Number).filter(x => x > 0))].sort((x, y) => x - y) : null;
    if (!cuts) {
      const w = Math.max(0.5, +b.w || 1); cuts = [];
      for (let x = +b.lo || (inv ? 1 : 3); x <= (+b.hi || (inv ? 10 : 30)) + 1e-9; x = Math.round((x + w) * 100) / 100) cuts.push(x);
    }
    const out = [{ lo: cuts[cuts.length - 1], hi: Infinity, label: `${fmt(cuts[cuts.length - 1])}억 이상` }];
    for (let i = cuts.length - 1; i > 0; i--) {
      const lo = cuts[i - 1], hi = cuts[i];
      out.push({ lo, hi, label: hi - lo === 1 && Number.isInteger(lo) ? `${fmt(lo)}억대` : `${fmt(lo)}~${fmt(hi)}억` });
    }
    out.push({ lo: -Infinity, hi: cuts[0], label: `${fmt(cuts[0])}억 미만` });
    return out;
  }

  function columns() {
    const list = S.opts.order.filter(c => S.regMap.has(c));
    Object.values(S.items).forEach(it => { if (it && it.code && !list.includes(it.code) && S.regMap.has(it.code)) list.push(it.code); });
    return list;
  }

  const binOf = (a) => { a = +a; return a >= 58 && a < 61 ? 59 : a >= 72 && a < 77 ? 74 : a >= 83 && a < 86 ? 84 : Math.floor(a); };
  const eok = (man) => (man == null ? '' : (man / 10000).toFixed(man >= 100000 ? 1 : 2).replace(/\.0+$|(\.\d*?)0+$/, '$1') + '억');
  const KIND = { A04: '재건축', B01: '분양권' };
  const nvLink = (n) => `https://fin.land.naver.com/complexes/${n}`;

  function pyeongsOf(it) {
    const out = {};
    (it && it.p || []).forEach(p => {
      const g = Math.floor(+p[1]); if (!(g > 0)) return;
      const o = out[g] || (out[g] = { exc: +p[1], sup: +p[2] || null, hh: 0, types: [] });
      o.hh += +p[4] || 0; if (p[3]) o.types.push(String(p[3]));
    });
    return out;
  }

  function fromFinder(x) {
    const nv = Finder.naver(x.code, x.key);
    return {
      n: x.nv, code: x.code, key: x.key, nm: x.nvName || x.name,
      dn: x.dong || (nv && nv.dn) || '', yr: x.yr || (nv && +String(nv.ua || '').slice(0, 4)) || null,
      hh: x.hh || (nv && nv.hh) || null, kind: x.kind || (nv && nv.t) || '', ps: pyeongsOf(nv), sel: [], q: {}, t: Date.now()
    };
  }

  function fromNaver(code, x) {
    const link = (x.a || []).find(([c]) => c === code);
    return {
      n: x.n, code, key: link ? link[1] : `${x.dn || ''}|${x.j || ''}|${x.nm || x.n}`,
      nm: x.nm, dn: x.dn || '', yr: +String(x.ua || '').slice(0, 4) || null,
      hh: x.hh || null, kind: x.t || '', ps: pyeongsOf(x), sel: [], q: {}, t: Date.now()
    };
  }

  function passItem(it) {
    const f = S.opts.f;
    if (f.hh && it.hh && it.hh < f.hh) return false;
    if (f.hh && !it.hh && !f.hhNa) return false;
    if (f.yr && it.yr && it.yr < f.yr) return false;
    return true;
  }
  function passG(g) {
    const f = S.opts.f, ps = f.ps || [];
    if (ps.length && !ps.includes(binOf(g))) return false;
    if (f.gmin && g < f.gmin) return false;
    if (f.gmax && g > f.gmax) return false;
    return true;
  }

  function trkCards() {
    const out = []; let hid = 0;
    const f = S.opts.trkF || '';
    for (const t of TrackingLite.all()) {
      if (f && !(t.folders || []).includes(f)) continue;
      const qs0 = t.quotes || {}, qs = {};
      Object.keys(qs0).forEach(y => {
        const v = qs0[y];
        if (v && (v.s != null || v.r != null)) qs[y] = { s: v.s ?? null, sn: v.sn ?? null, r: v.r ?? null, rn: v.rn ?? null, sk: !!((t.qs || {})[y]) };
      });
      const it = { n: 'trk:' + t.id, id: t.id, code: t.code, key: t.key, nm: t.name, dn: t.dong || '', yr: +t.buildYear || null, hh: +String(t.households || '').replace(/[^\d]/g, '') || null, trk: true };
      const g = +t.g;
      if (!passItem(it) || !passG(g)) { hid++; continue; }
      const { q, vy } = viewQ(qs);
      if (S.opts.vm && !vy) { hid++; continue; }
      const c = enrich({ it, g, s: q.s ?? null, q });
      if (S.opts.budgetOnly && S.opts.budgetMax > 0 && !c.affordable) { hid++; continue; }
      if (S.opts.f2.star && !(c.note && c.note.star)) { hid++; continue; }
      out.push(c);
    }
    return { list: out, hid };
  }

  function cards() {
    if (S.opts.trk) return trkCards();
    const out = []; let hid = 0;
    for (const it of Object.values(S.items)) {
      if (!it || !Array.isArray(it.sel)) continue;
      for (const g of it.sel) {
        if (!passItem(it) || !passG(g)) { hid++; continue; }
        const H = hist(it, g);
        const q = Object.keys(H).length ? viewQ(H).q : (S.opts.vm ? {} : { ...((it.q || {})[g] || {}) });
        const c = enrich({ it, g, s: q.s ?? null, q });
        if (S.opts.budgetOnly && S.opts.budgetMax > 0 && !c.affordable) { hid++; continue; }
        if (S.opts.f2.star && !(c.note && c.note.star)) { hid++; continue; }
        out.push(c);
      }
    }
    return { list: out, hid };
  }

  const bandIdx = (bs, s) => (s == null ? -1 : bs.findIndex(b => s / 10000 >= b.lo && s / 10000 < b.hi));
  const rowOf = (bs, c) => (c.v != null ? (bandIdx(bs, c.v) < 0 ? 'none' : bandIdx(bs, c.v)) : S.opts.axis === 'inv' && c.s != null ? 'nor' : 'none');

  function monthsAll() {
    const set = new Set();
    if (S.opts.trk) TrackingLite.all().forEach(t => Object.keys(t.quotes || {}).forEach(y => set.add(+y)));
    else Object.values(S.items).forEach(it => Object.values(it.h || {}).forEach(H => Object.keys(H || {}).forEach(y => set.add(+y))));
    return [...set].filter(Boolean).sort((a, b) => b - a);
  }

  function cmpOf(c, bs) {
    const p = c.q && c.q.prev, inv = S.opts.axis === 'inv';
    const pv = !p ? null : inv ? (p.s != null && p.r != null ? p.s - p.r : null) : p.s;
    const cv = c.sR || (inv && c.rR) ? null : inv ? c.inv : c.s;
    if (!p || pv == null) return { kind: cv != null && p ? 'new' : 'none' };
    if (cv == null) return { kind: 'gone', prev: p, pv };
    const d = cv - pv, bi = bandIdx(bs, cv), pi = bandIdx(bs, pv);
    return { d, kind: d > 0 ? 'up' : d < 0 ? 'dn' : 'same', prev: p, pv, moved: bi !== pi ? (bi < pi ? 'up' : 'dn') : '' };
  }

  const SORTS = {
    sd: ['매매 높은 순', c => c.s, -1],
    sa: ['매매 낮은 순', c => c.s, 1],
    inv: ['투자금 적은 순', c => c.inv, 1],
    rate: ['전세가율 높은 순', c => c.rate, -1],
    hh: ['세대수 많은 순', c => +c.it.hh || null, -1],
    yr: ['신축 순', c => +c.it.yr || null, -1]
  };
  function sortCards(arr) {
    const [, f, dir] = SORTS[S.opts.sort] || SORTS.sd;
    return arr.sort((a, b) => {
      const x = f(a), y = f(b);
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      return dir * (x - y) || (b.s || 0) - (a.s || 0) || a.it.nm.localeCompare(b.it.nm, 'ko');
    });
  }

  const rowId = (it, g) => `${it.code}|${it.key || `${it.dn || ''}||${it.nm}`}#${g}`;
  const regName = (code) => (S.regMap.get(code) ? S.regMap.get(code)[2] : code);
  const numOr = (v) => (v === '' || v == null || isNaN(+v) ? null : Math.round(+v));

  async function readCollectorFile(f) {
    let raw;
    if (/\.json$/i.test(f.name)) {
      const j = JSON.parse(await f.text());
      if (!j || j.type !== 'atlas-naver-quotes' || !Array.isArray(j.rows)) {
        throw new Error('아틀라스 수집 버튼의 "내 단지 호가" 결과 JSON 파일이 아닙니다.');
      }
      raw = { ym: j.ym || ymOfAt(j.local || j.at) || nowYm(), at: j.local || j.at || new Date().toISOString().slice(0, 16), rows: j.rows };
    } else {
      await needXLSX();
      const wb = XLSX.read(await f.arrayBuffer(), { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
      const h = aoa.findIndex(r => r.includes('아틀라스ID'));
      if (h < 1) throw new Error('수집용 엑셀 양식이 아닙니다. ("아틀라스ID" 열 없음)');
      const head = aoa[h], top = aoa[h - 1], ci = (n) => head.indexOf(n);
      const idC = ci('아틀라스ID'), dC = ci('수집일'), kC = ci('세낀'), lsC = ci('세낀최저'), ldC = ci('세낀입주');
      const body = aoa.slice(h + 1).filter(r => r[idC]);
      const at = String((body.find(r => r[dC]) || [])[dC] || '');
      const ym = ymOfAt(at) || nowYm();
      let g = head.findIndex((x, i) => x === '매매' && String(top[i]).trim() === ymLabel(ym));
      if (g < 0) g = head.indexOf('매매');
      if (g < 0) throw new Error('엑셀에서 매매 호가 열을 찾지 못했습니다.');
      raw = {
        ym, at: at || new Date().toISOString().slice(0, 16),
        rows: body.map(r => ({
          id: String(r[idC]),
          s: numOr(r[g]), sn: numOr(r[g + 1]),
          r: numOr(r[g + 3]), rn: numOr(r[g + 4]),
          sk: String(r[kC]).trim() === '세낀',
          ls: lsC >= 0 ? numOr(r[lsC]) : null,
          lsd: ldC >= 0 ? String(r[ldC] || '') : ''
        }))
      };
    }

    const byId = new Map();
    for (const it of Object.values(S.items)) {
      for (const g of Object.keys(it.ps || {})) byId.set(rowId(it, +g), { n: it.n, g: +g });
    }
    const out = [], miss = [];
    for (const x of raw.rows) {
      let hit = byId.get(String(x.id));
      if (!hit && x.n && S.items[x.n]) {
        const g = +(x.g ?? String(x.id).split('#')[1]);
        if (g) hit = { n: x.n, g: Math.floor(g) };
      }
      if (!hit) { miss.push(x); continue; }
      out.push({ ...hit, s: x.s ?? null, sn: x.sn ?? null, r: x.r ?? null, rn: x.rn ?? null, sk: !!x.sk, ls: x.ls ?? null, lsd: x.lsd || '' });
    }
    return { ym: raw.ym, at: raw.at, rows: out, miss };
  }

  function plan(res) {
    const ym = ymOfAt(res.at) || (+res.ym > 190000 ? +res.ym : 0) || nowYm();
    const keepAxis = S.opts.axis; S.opts.axis = 'sale';
    const bs = bands(); S.opts.axis = keepAxis;
    const lab = (s) => { if (s == null) return '호가 없음'; const i = bandIdx(bs, s); return i < 0 ? '' : bs[i].label; };
    const before = (it, g) => { const H = hist(it, g); if (H[ym]) return H[ym]; const y = ymsOf(H).find(v => v < ym); return y ? H[y] : ((it.q || {})[g] || {}); };
    const pl = res.rows.map(x => {
      const it = S.items[x.n], old = it ? before(it, x.g) : {};
      const kind = old.s == null && x.s != null ? 'nw' : old.s != null && x.s != null && x.s !== old.s ? (x.s > old.s ? 'up' : 'dn') : (old.s != null && x.s == null ? 'gone' : 'same');
      return { x, it, old, kind, move: lab(old.s) !== lab(x.s) };
    }).filter(p => p.it);
    const cnt = (k) => pl.filter(p => p.kind === k).length;
    return { ym, bs, lab, pl, cnt, moves: pl.filter(p => p.move).length };
  }

  function applyRows(pl, ym, at, fname) {
    const cut = ymAdd(nowYm(), -Math.max(3, +S.opts.keep || 24));
    for (const p of pl) {
      const it = p.it, g = p.x.g;
      it.h = it.h || {};
      const H = it.h[g] = it.h[g] || {};
      H[ym] = recOf({
        s: p.x.s, sn: p.x.sn, r: p.x.r, rn: p.x.rn,
        sk: p.x.sk || undefined, ls: p.x.ls ?? undefined,
        lsd: p.x.ls != null && p.x.lsd ? p.x.lsd : undefined, at
      });
      Object.keys(H).forEach(y => { if (+y < cut) delete H[y]; });
      syncQ(it, g);
    }
    S.opts.log = [{ at, ym, file: fname, n: pl.length }, ...(S.opts.log || [])].slice(0, 30);
    save(); saveOpts();
  }

  return {
    S, KEY, OKEY, DEF_ORDER, DEF_OPTS, FILL_PER, load, save, saveOpts, saveFill,
    ymLabel, nowYm, hist, ymsOf, syncQ, enrich, noteOf, setNote, bands, columns,
    binOf, eok, KIND, nvLink, pyeongsOf, fromFinder, fromNaver, cards, bandIdx,
    rowOf, monthsAll, cmpOf, SORTS, sortCards, rowId, regName, readCollectorFile, plan, applyRows, Real, dShort
  };
})();

const OnePan = (() => {
  const root = document.getElementById('tab-onepan');
  const C = OnePanCore, S = C.S, esc = U.esc;
  let inited = false, nvIndex = null;
  const GROUP = ['매매', '매매 개수', '전월 대비', '전세', '전세 개수', '전월 대비', '매-전(투자금)', '전월 대비', '전세가율', '전월 대비'];

  function modal() {
    let m = document.getElementById('v2Modal');
    m.onclick = (e) => { if (e.target === m || e.target.closest('[data-close]')) m.hidden = true; };
    return m;
  }

  function shell() {
    root.innerHTML = `
      <div class="opcapbar"><button type="button" id="opCapEnd" class="primary">✕ 캡처 모드 끝내기</button></div>
      <div class="ophead">
        <h2>한판정리</h2>
        <span class="hint" id="opSum"></span>
        <span class="grow"></span>
        <span class="hint" id="opUpd"></span>
      </div>
      <div class="opremind" id="opRemind" hidden></div>

      <div class="opdropzone col-only" id="opDropZone">
        <strong>🧲 아틀라스 수집 연동</strong>
        <button type="button" id="opXls">⬇ ① 수집용 엑셀 받기</button>
        <button type="button" id="opUp" class="primary">⬆ ② 수집 결과 올리기 (.json / .xlsx)</button>
        <input type="file" id="opFile" accept=".xlsx,.json" hidden>
        <span class="hint">결과 파일을 이 영역에 바로 끌어다 놓아도 됩니다 · <a href="#atlas-collector">수집 버튼 설치 안내</a></span>
      </div>

      <div class="opbar">
        <span class="fhost"><input type="search" id="opFind" placeholder="🔎 단지 검색해서 한판에 넣기 (예: 헬리오시티, 평촌 래미안)" autocomplete="off"></span>
        <button type="button" id="opRegion">🗺 지역 전체 넣기</button>
        <button type="button" id="opBoardX">📥 한판 엑셀</button>
        <button type="button" id="opCap">📷 캡처 모드</button>
        <button type="button" id="opSet">⚙ 설정</button>
      </div>

      <div class="opbar" id="opFilters">
        <span class="presets" id="opPs">
          <button type="button" data-ps="">전체</button>
          <button type="button" data-ps="59">59</button>
          <button type="button" data-ps="74">74</button>
          <button type="button" data-ps="84">84</button>
        </span>
        <label>세대수 <input type="number" id="opHh" min="0" step="50" placeholder="전체"> 이상</label>
        <label>연식 <input type="number" id="opYr" min="1970" max="2035" placeholder="전체"> 년 이후</label>
        <label title="설정 금액 이하 투자금 단지를 초록 테두리로 강조합니다">💰 가용 현금 <input type="number" id="opBudget" min="0" step="0.5" placeholder="예: 4.5"> 억</label>
        <label><input type="checkbox" id="opBudgetOnly"> 진입 가능만</label>
        <label><input type="checkbox" id="opRent"> 전세 표시</label>
        <label><input type="checkbox" id="opCmp"> 📊 지난 호가 비교</label>
        <label><input type="checkbox" id="opFillSale"> 🔴 빈 매매 실거래 보간</label>
        <label><input type="checkbox" id="opStarOnly"> ★만</label>
        <label><input type="checkbox" id="opEmpty"> 빈 지역 표시</label>
        <label><input type="checkbox" id="opTrk"> 📈 시세트래킹 단지로 보기</label>
        <select id="opTrkF" hidden></select>
      </div>

      <div class="opbar">
        <label>🗓 기준 달 <select id="opVm"></select></label>
        <label>비교 달 <select id="opCm"></select></label>
        <span class="opseg" id="opAxis">세로 기준
          <button type="button" data-ax="sale">매매 호가</button>
          <button type="button" data-ax="inv">투자금(갭)</button>
        </span>
        <label>정렬 <select id="opSort">${Object.entries(C.SORTS).map(([k, v]) => `<option value="${k}">${v[0]}</option>`).join('')}</select></label>
      </div>

      <div class="opwrap" id="opWrap"></div>
    `;

    const $ = (id) => document.getElementById(id);
    Finder.attach($('opFind'), (x) => { $('opFind').value = ''; addFound(x); });

    const dz = $('opDropZone');
    ['dragenter', 'dragover'].forEach(ev => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('dragover'); }));
    ['dragleave', 'drop'].forEach(ev => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove('dragover'); }));
    dz.addEventListener('drop', (e) => {
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) uploadResult(f);
    });

    $('opXls').onclick = exportCollectorDlg;
    $('opUp').onclick = () => $('opFile').click();
    $('opFile').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) uploadResult(f); };
    $('opRegion').onclick = regionDlg;
    $('opBoardX').onclick = exportBoardXls;
    $('opCap').onclick = () => root.classList.add('capmode');
    $('opCapEnd').onclick = () => root.classList.remove('capmode');
    $('opSet').onclick = settingsDlg;

    $('opPs').onclick = (e) => {
      const b = e.target.closest('button[data-ps]'); if (!b) return;
      const v = b.dataset.ps, cur = new Set(S.opts.f.ps || []);
      if (!v) cur.clear(); else if (cur.has(+v)) cur.delete(+v); else cur.add(+v);
      S.opts.f.ps = [...cur].sort((a, c) => a - c); C.saveOpts(); syncUI(); render();
    };
    $('opHh').onchange = () => { S.opts.f.hh = +$('opHh').value || 0; C.saveOpts(); render(); };
    $('opYr').onchange = () => { S.opts.f.yr = +$('opYr').value || 0; C.saveOpts(); render(); };
    $('opBudget').onchange = () => { S.opts.budgetMax = +$('opBudget').value || 0; C.saveOpts(); render(); };
    $('opBudgetOnly').onchange = () => { S.opts.budgetOnly = $('opBudgetOnly').checked; C.saveOpts(); render(); };
    $('opRent').onchange = () => { S.opts.rent = $('opRent').checked; C.saveOpts(); render(); };
    $('opCmp').onchange = () => { S.opts.cmp = $('opCmp').checked; C.saveOpts(); render(); };
    $('opFillSale').onchange = () => { S.fill.sr.on = $('opFillSale').checked; S.fill.rr.on = $('opFillSale').checked; C.saveFill(); render(); };
    $('opStarOnly').onchange = () => { S.opts.f2.star = $('opStarOnly').checked; C.saveOpts(); render(); };
    $('opEmpty').onchange = () => { S.opts.empty = $('opEmpty').checked; C.saveOpts(); render(); };
    $('opTrk').onchange = () => { S.opts.trk = $('opTrk').checked; C.saveOpts(); syncUI(); render(); };
    $('opTrkF').onchange = () => { S.opts.trkF = $('opTrkF').value; C.saveOpts(); render(); };
    $('opVm').onchange = () => { S.opts.vm = +$('opVm').value || 0; C.saveOpts(); syncUI(); render(); };
    $('opCm').onchange = () => { S.opts.cm = $('opCm').value; S.opts.cmp = true; C.saveOpts(); syncUI(); render(); };
    $('opAxis').onclick = (e) => { const b = e.target.closest('button[data-ax]'); if (!b) return; S.opts.axis = b.dataset.ax; C.saveOpts(); syncUI(); render(); };
    $('opSort').onchange = () => { S.opts.sort = $('opSort').value; C.saveOpts(); render(); };

    $('opWrap').onclick = (e) => {
      const card = e.target.closest('.opcard');
      if (card) { cardMenu(card.dataset.n, +card.dataset.g); return; }
      const th = e.target.closest('thead th[data-code]');
      if (th) {
        const code = th.dataset.code;
        const fold = new Set(S.opts.colFold || []);
        if (fold.has(code)) fold.delete(code); else fold.add(code);
        S.opts.colFold = [...fold]; C.saveOpts(); render();
      }
    };
    syncUI();
  }

  function syncUI() {
    const $ = (id) => document.getElementById(id), f = S.opts.f, ps = f.ps || [];
    $('opPs').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.ps ? ps.includes(+b.dataset.ps) : !ps.length));
    $('opHh').value = f.hh || '';
    $('opYr').value = f.yr || '';
    $('opBudget').value = S.opts.budgetMax || '';
    $('opBudgetOnly').checked = !!S.opts.budgetOnly;
    $('opRent').checked = !!S.opts.rent;
    $('opCmp').checked = !!S.opts.cmp;
    $('opFillSale').checked = !!S.fill.sr.on;
    $('opStarOnly').checked = !!S.opts.f2.star;
    $('opEmpty').checked = !!S.opts.empty;
    $('opTrk').checked = !!S.opts.trk;
    $('opTrkF').hidden = !S.opts.trk;
    if (S.opts.trk) {
      const fs = TrackingLite.folderList();
      $('opTrkF').innerHTML = `<option value="">모든 폴더</option>${fs.map(x => `<option value="${esc(x)}">${esc(x)}</option>`).join('')}`;
      $('opTrkF').value = fs.includes(S.opts.trkF) ? S.opts.trkF : '';
    }
    const ms = C.monthsAll();
    $('opVm').innerHTML = `<option value="0">최신 (단지별 최근 기록)</option>${ms.map(y => `<option value="${y}">${C.ymLabel(y)}</option>`).join('')}`;
    $('opVm').value = String(S.opts.vm || 0);
    $('opCm').innerHTML = [['auto', '바로 전 기록'], ['m1', '1개월 전'], ['m3', '3개월 전'], ['m6', '6개월 전'], ['m12', '1년 전']].map(([v, t]) => `<option value="${v}">${t}</option>`).join('')
      + ms.map(y => `<option value="${y}">${C.ymLabel(y)}</option>`).join('');
    $('opCm').value = String(S.opts.cm || 'auto');
    $('opAxis').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.ax === (S.opts.axis || 'sale')));
    $('opSort').value = S.opts.sort || 'sd';
  }

  function cardHtml(c) {
    const it = c.it, q = c.q || {}, inv = S.opts.axis === 'inv';
    const yy = it.yr ? `’${String(it.yr).slice(2)}` : '', hh = it.hh ? `${(+it.hh).toLocaleString()}세대` : '';
    const rentV = q.r != null ? C.eok(q.r) : c.rAlt ? `<span class="fo">${C.eok(c.rAlt)}(${q.rAltYm % 100}월)</span>` : c.rR ? `<span class="fr">${C.eok(c.rR.price)}(${C.dShort(c.rR.d)})</span>` : '';
    const rent = S.opts.rent ? (rentV ? ` · 전세 ${rentV}` : c.s != null ? ' · 전세 없음' : '') : '';
    const saleV = c.sR ? `<span class="fr">매매 <em>${C.eok(c.s)}</em>(${C.dShort(c.sR.d)})</span>` : `매매 <em>${C.eok(c.s)}</em>`;
    let cmp = '';
    if (S.opts.cmp && c.cmp && (c.cmp.kind === 'up' || c.cmp.kind === 'dn')) {
      const diffEok = (Math.abs(c.cmp.d) / 10000).toFixed(2).replace(/\.?0+$/, '');
      cmp = ` <span class="dl ${c.cmp.kind}">${c.cmp.kind === 'up' ? '▲' : '▼'}${diffEok}억</span>`;
    }
    const line = !inv
      ? `<span class="p">${c.g}㎡ · ${c.s != null ? `${saleV}${q.sk ? '<span class="tg">세낀</span>' : ''}${rent}` : '호가 없음'}${cmp}</span>`
      : (c.inv != null ? `<span class="p">${c.g}㎡ · 투자금 <em>${C.eok(c.inv)}</em> (${c.rate}%)${cmp}</span><span class="p2">${saleV} · 전세 ${rentV}</span>` : `<span class="p">${c.g}㎡ · ${saleV} · 전세 없음</span>`);
    const nt = c.note || {};
    return `<button type="button" class="opcard${c.s == null ? ' noq' : ''}${c.affordable ? ' affordable' : ''}" data-n="${esc(String(it.n))}" data-g="${c.g}">
      ${nt.star ? '★ ' : ''}<b>${esc(it.nm)}</b>${C.KIND[it.kind] ? `<span class="tg">${C.KIND[it.kind]}</span>` : ''}${c.affordable ? '<span class="bdg-ok">💰 진입가능</span>' : ''}
      <span class="m">${[yy, hh].filter(Boolean).join(' · ')}</span>
      ${(nt.tags || []).map(t => `<span class="tgu">${esc(t)}</span>`).join('')}
      ${line}
      ${nt.memo ? `<span class="mm">📝 ${esc(nt.memo)}</span>` : ''}
    </button>`;
  }

  function render() {
    const wrap = document.getElementById('opWrap'); if (!wrap) return;
    if (C.Real.on()) {
      const codes = (S.opts.trk ? TrackingLite.all() : Object.values(S.items)).map(x => x.code);
      C.Real.load(codes, () => render());
    }
    const bs = C.bands(), got = C.cards(), list = got.list;
    list.forEach(c => { c.cmp = C.cmpOf(c, bs); });
    const cell = new Map(), used = new Set();
    for (const c of list) {
      const k = `${c.it.code}|${C.rowOf(bs, c)}`;
      if (!cell.has(k)) cell.set(k, []);
      cell.get(k).push(c);
      used.add(c.it.code);
    }
    for (const arr of cell.values()) C.sortCards(arr);
    const all = C.columns();
    const cols = (S.opts.empty || !used.size ? all : all.filter(c => used.has(c))).filter(c => !(S.opts.colHide || []).includes(c));
    const folded = new Set(S.opts.colFold || []);
    const inv = S.opts.axis === 'inv';

    const head = `<tr><th class="band">${inv ? '투자금' : '억대'}</th>${cols.map(c => {
      const r = S.regMap.get(c), sgg = r ? r[2] : c;
      return `<th data-code="${c}" class="${folded.has(c) ? 'fold' : ''}" title="클릭하여 열 접기/펴기">${folded.has(c) ? esc(sgg.slice(0, 2)) : esc(sgg)}</th>`;
    }).join('')}</tr>`;

    const idxs = list.map(c => C.bandIdx(bs, c.v)).filter(i => i >= 0);
    const top = idxs.length ? Math.min(...idxs) : 0;
    const bot = idxs.length ? Math.max(...idxs) : bs.length - 1;
    let rows = '';
    for (let i = top; i <= bot; i++) {
      rows += `<tr><th class="band">${esc(bs[i].label)}</th>${cols.map(c => {
        const arr = cell.get(`${c}|${i}`) || [];
        return folded.has(c) ? `<td class="fold">${arr.length || ''}</td>` : `<td>${arr.map(cardHtml).join('')}</td>`;
      }).join('')}</tr>`;
    }
    if (inv && list.some(c => C.rowOf(bs, c) === 'nor')) {
      rows += `<tr class="none"><th class="band">전세 없음</th>${cols.map(c => `<td>${(cell.get(`${c}|nor`) || []).map(cardHtml).join('')}</td>`).join('')}</tr>`;
    }
    if (list.some(c => C.rowOf(bs, c) === 'none')) {
      rows += `<tr class="none"><th class="band">호가 없음</th>${cols.map(c => `<td>${(cell.get(`${c}|none`) || []).map(cardHtml).join('')}</td>`).join('')}</tr>`;
    }

    wrap.innerHTML = `<table class="opboard"><thead>${head}</thead><tbody>${rows}</tbody></table>`;
    const last = (S.opts.log || [])[0];
    document.getElementById('opUpd').textContent = last ? `최근 수집: ${String(last.at).slice(0, 16)} (${last.n}장)` : '수집 이력 없음';
    const affCount = list.filter(c => c.affordable).length;
    document.getElementById('opSum').textContent = `카드 ${list.length}장 · 지역 ${cols.length}곳${S.opts.budgetMax > 0 ? ` · 💰 진입 가능 ${affCount}장` : ''}`;

    const rem = document.getElementById('opRemind');
    const days = last ? Math.floor((Date.now() - new Date(String(last.at).replace(' ', 'T')).getTime()) / 864e5) : null;
    if (!S.opts.trk && days != null && days >= 30 && Object.keys(S.items).length) {
      rem.hidden = false;
      rem.innerHTML = `🔔 마지막 호가 수집 후 <b>${days}일</b>이 지났습니다. <button type="button" id="opRemXls">⬇ ① 수집용 엑셀 받기</button>`;
      document.getElementById('opRemXls').onclick = exportCollectorDlg;
    } else rem.hidden = true;
  }

  function addFound(x) {
    if (!x || !x.nv) return U.toast('네이버 단지 정보가 연결되지 않은 단지입니다.');
    const it = S.items[x.nv] || C.fromFinder(x);
    const gs = Object.keys(it.ps || {}).map(Number).sort((a, b) => a - b);
    if (!gs.length) return U.toast('평형 정보가 없습니다.');
    const m = modal(), sel = new Set(it.sel || []);
    m.innerHTML = `<div class="modalbox small">
      <div class="v2-bar"><strong>${esc(it.nm)} — 평형 선택</strong><span class="grow"></span><button data-close>닫기</button></div>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:6px;margin:10px 0">
        ${gs.map(g => `<label style="border:1px solid var(--line);padding:6px;border-radius:7px"><input type="checkbox" data-g="${g}" ${sel.has(g) ? 'checked' : ''}> <b>${g}㎡</b></label>`).join('')}
      </div>
      <div class="v2-bar"><button class="primary" id="opAddOk">한판에 넣기</button><button data-close>취소</button></div>
    </div>`;
    m.hidden = false;
    document.getElementById('opAddOk').onclick = () => {
      const pick = [...m.querySelectorAll('input[data-g]:checked')].map(b => +b.dataset.g);
      if (!pick.length) return U.toast('평형을 하나 이상 선택해 주세요.');
      it.sel = pick; S.items[it.n] = it; C.save(); m.hidden = true; render();
      U.toast(`${it.nm} (${pick.map(g => g + '㎡').join(', ')}) 추가 완료`);
    };
  }

  function cardMenu(n, g) {
    if (String(n).startsWith('trk:')) return U.toast('시세트래킹 연동 보기 중입니다.');
    const it = S.items[n]; if (!it) return;
    const nt = C.noteOf(n) || {}, m = modal();
    m.innerHTML = `<div class="modalbox small">
      <div class="v2-bar"><strong>${esc(it.nm)} ${g}㎡</strong><span class="grow"></span><button data-close>닫기</button></div>
      <p class="hint">${esc(C.regName(it.code))} ${esc(it.dn || '')}${it.yr ? ` · ${it.yr}년` : ''}${it.hh ? ` · ${(+it.hh).toLocaleString()}세대` : ''}</p>
      <div style="margin:10px 0">
        <button type="button" id="opStarBtn">${nt.star ? '★ 별표 해제' : '☆ 별표 표시'}</button>
        <a class="button" href="${C.nvLink(it.n)}" target="_blank" rel="noopener" style="display:inline-block;padding:6px 11px;border:1px solid var(--line);border-radius:8px;text-decoration:none;color:var(--text)">네이버 부동산 열기 ↗</a>
      </div>
      <textarea id="opMemoInp" rows="2" style="width:100%" placeholder="단지 메모 입력...">${esc(nt.memo || '')}</textarea>
      <div class="v2-bar" style="margin-top:10px">
        <button id="opDelCard">이 평형(${g}㎡) 빼기</button>
        <button id="opDelAll" style="color:var(--danger)">단지 전체 빼기</button>
      </div>
    </div>`;
    m.hidden = false;
    document.getElementById('opStarBtn').onclick = () => { C.setNote(n, { star: !nt.star }); m.hidden = true; render(); };
    document.getElementById('opMemoInp').onchange = (e) => { C.setNote(n, { memo: e.target.value.trim() }); render(); };
    document.getElementById('opDelCard').onclick = () => {
      it.sel = (it.sel || []).filter(x => x !== g);
      if (!it.sel.length) delete S.items[n];
      C.save(); m.hidden = true; render(); U.toast('카드를 뺐습니다.');
    };
    document.getElementById('opDelAll').onclick = () => {
      if (!confirm(`${it.nm} 단지를 한판정리에서 삭제할까요?`)) return;
      delete S.items[n]; C.save(); m.hidden = true; render();
    };
  }

  function exportCollectorDlg() {
    const all = [];
    for (const it of Object.values(S.items)) for (const g of (it.sel || [])) all.push({ it, g });
    if (!all.length) return U.toast('먼저 한판에 단지를 넣어 주세요.');
    const vis = C.cards().list;
    const m = modal();
    m.innerHTML = `<div class="modalbox small">
      <div class="v2-bar"><strong>⬇ ① 수집용 엑셀 받기</strong><span class="grow"></span><button data-close>닫기</button></div>
      <p class="hint">다운로드한 엑셀을 네이버페이 부동산에서 <b>아틀라스 수집 버튼 → [내 단지 호가]</b>에 넣으세요.</p>
      <div class="v2-bar">
        <button class="primary" id="opExAll">전체 카드 받기 (${all.length}장)</button>
        <button id="opExVis" ${vis.length ? '' : 'disabled'}>현재 화면 카드만 (${vis.length}장)</button>
      </div>
    </div>`;
    m.hidden = false;
    const build = (list, tag) => {
      const ym = C.nowYm();
      const fixed = ['지역', '단지명', '동', '연식', '세대수', '종류'];
      const tail = ['아틀라스ID', '네이버번호', '전용㎡', '수집일', '세낀'];
      const top = ['한판정리 수집용 엑셀 — 아틀라스 수집 버튼 [내 단지 호가]에 넣으세요', '', '', '', '', '', C.ymLabel(ym), ...Array(GROUP.length - 1).fill(''), ...tail.map(() => '')];
      const head = [...fixed, ...GROUP, ...tail];
      const rows = list.map(({ it, g }) => [
        C.regName(it.code), it.nm, it.dn || '', it.yr || '', it.hh || '', C.KIND[it.kind] || '아파트',
        ...GROUP.map(() => ''), C.rowId(it, g), it.n, g, '', ''
      ]);
      const d = new Date(), ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
      U.xlsx(`네이버수집용_한판정리_${tag}_${ymd}.xlsx`, [{ name: '시세트래킹', rows: [top, head, ...rows] }]);
      m.hidden = true;
      U.toast(`${list.length}장 수집용 엑셀을 생성했습니다.`);
    };
    document.getElementById('opExAll').onclick = () => build(all, '전체');
    document.getElementById('opExVis').onclick = () => build(vis.map(c => ({ it: c.it, g: c.g })), '필터');
  }

  async function uploadResult(f) {
    let res;
    try { res = await C.readCollectorFile(f); } catch (e) { return U.toast('파일 읽기 실패: ' + e.message); }
    if (!res.rows.length) return U.toast('한판정리에 등록된 단지와 일치하는 데이터가 없습니다.');
    const { ym, lab, pl, cnt, moves } = C.plan(res);
    const m = modal();
    const previewRows = pl.filter(p => p.kind !== 'same').slice(0, 200).map(p => `
      <tr>
        <td>${esc(C.regName(p.it.code))} <b>${esc(p.it.nm)}</b> ${p.x.g}㎡</td>
        <td class="${p.kind}">${p.old.s != null ? C.eok(p.old.s) : '-'} → <b>${p.x.s != null ? C.eok(p.x.s) : '-'}</b></td>
        <td>${p.move ? `${esc(lab(p.old.s))} → <b>${esc(lab(p.x.s))}</b>` : '-'}</td>
      </tr>`).join('');
    m.innerHTML = `<div class="modalbox">
      <div class="v2-bar"><strong>⬆ ② 수집 결과 미리보기</strong><span class="grow"></span><button data-close>닫기</button></div>
      <p>기준월: <b>${C.ymLabel(ym)}</b> · 총 ${pl.length}장 (신규 <b class="nw">${cnt('nw')}</b> · 상승 <b class="up">${cnt('up')}</b> · 하락 <b class="dn">${cnt('dn')}</b> · 억대 칸 이동 <b>${moves}</b>장)</p>
      <div style="max-height:45vh;overflow:auto">
        <table class="v2-tbl"><thead><tr><th>단지 · 평형</th><th>매매 호가 변동</th><th>억대 구간</th></tr></thead>
        <tbody>${previewRows || '<tr><td colspan="3">가격 변동 내역이 없습니다. (수집일만 갱신됩니다)</td></tr>'}</tbody></table>
      </div>
      <div class="v2-bar" style="margin-top:12px">
        <button class="primary" id="opApplyBtn">한판에 반영하기 (복구 지점 자동 저장)</button>
        <button data-close>취소</button>
      </div>
    </div>`;
    m.hidden = false;
    document.getElementById('opApplyBtn').onclick = async () => {
      await Safety.point('한판정리 수집 결과 반영 직전', `${f.name} · ${pl.length}장`);
      C.applyRows(pl, ym, res.at, f.name);
      m.hidden = true; syncUI(); render();
      U.toast(`${C.ymLabel(ym)} 호가 ${pl.length}장을 반영했습니다.`);
    };
  }

  async function regionDlg() {
    if (!nvIndex) nvIndex = await fetch(`${CONFIG.DATA_URL}/naver/index.json`).then(r => (r.ok ? r.json() : null)).catch(() => null);
    const regs = Object.entries((nvIndex && nvIndex.r) || {});
    if (!regs.length) return U.toast('네이버 단지 목록 인덱스를 불러오지 못했습니다.');
    const m = modal();
    m.innerHTML = `<div class="modalbox small">
      <div class="v2-bar"><strong>🗺 지역 전체 단지 일괄 넣기</strong><span class="grow"></span><button data-close>닫기</button></div>
      <p class="hint">선택한 지역의 네이버 단지(59·74·84㎡, 300세대 이상)를 한판에 일괄 등록합니다.</p>
      <div class="v2-bar">
        <select id="opRgSel">${regs.map(([c, r]) => `<option value="${c}">${esc(r.label)} (${r.n}단지)</option>`).join('')}</select>
        <input type="number" id="opRgHh" value="300" step="50" style="width:85px"> 세대 이상
      </div>
      <div class="v2-bar"><button class="primary" id="opRgGo">일괄 넣기</button><button data-close>취소</button></div>
    </div>`;
    m.hidden = false;
    document.getElementById('opRgGo').onclick = async () => {
      const code = document.getElementById('opRgSel').value;
      const minHh = +document.getElementById('opRgHh').value || 0;
      const j = await fetch(`${CONFIG.DATA_URL}/naver/${code}.json`).then(r => (r.ok ? r.json() : null)).catch(() => null);
      let added = 0;
      for (const x of (j && j.items) || []) {
        if (minHh && (+x.hh || 0) < minHh) continue;
        const gs = Object.keys(C.pyeongsOf(x)).map(Number).filter(g => [59, 74, 84].includes(C.binOf(g)));
        if (!gs.length) continue;
        const it = S.items[x.n] || C.fromNaver(code, x);
        it.sel = [...new Set([...(it.sel || []), ...gs])].sort((a, b) => a - b);
        S.items[x.n] = it; added++;
      }
      C.save(); m.hidden = true; render();
      U.toast(`${C.regName(code)} ${added}개 단지를 한판에 반영했습니다.`);
    };
  }

  async function exportBoardXls() {
    const list = C.cards().list;
    if (!list.length) return U.toast('내보낼 카드가 없습니다.');
    const head = ['지역', '단지명', '동', '연식', '세대수', '전용㎡', '매매(만원)', '전세(만원)', '투자금(만원)', '전세가율(%)', '진입가능'];
    const rows = [head, ...list.map(c => [
      C.regName(c.it.code), c.it.nm, c.it.dn || '', c.it.yr || '', c.it.hh || '', c.g,
      c.s ?? '', c.rr ?? '', c.inv ?? '', c.rate ?? '', c.affordable ? 'O' : ''
    ])];
    const d = new Date(), ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    await U.xlsx(`한판정리_v2_${ymd}.xlsx`, [{ name: '한판목록', rows }]);
    U.toast(`한판 엑셀(${list.length}장)을 다운로드했습니다.`);
  }

  function settingsDlg() {
    const m = modal(), b = S.opts.band;
    m.innerHTML = `<div class="modalbox small">
      <div class="v2-bar"><strong>⚙ 한판정리 구간 설정</strong><span class="grow"></span><button data-close>닫기</button></div>
      <div class="v2-bar">
        <label>매매 억대 폭 <input type="number" id="opSetW" value="${b.w || 1}" step="0.5" min="0.5"> 억</label>
        <label>범위 <input type="number" id="opSetLo" value="${b.lo || 3}"> ~ <input type="number" id="opSetHi" value="${b.hi || 30}"> 억</label>
      </div>
      <div class="v2-bar">
        <button type="button" id="opUnhideAll">숨김·접힘 지역 모두 펴기</button>
        <span class="grow"></span>
        <button class="primary" id="opSetSave">저장</button>
      </div>
    </div>`;
    m.hidden = false;
    document.getElementById('opUnhideAll').onclick = () => { S.opts.colFold = []; S.opts.colHide = []; C.saveOpts(); m.hidden = true; render(); };
    document.getElementById('opSetSave').onclick = () => {
      S.opts.band.w = Math.max(0.5, +document.getElementById('opSetW').value || 1);
      S.opts.band.lo = Math.max(1, +document.getElementById('opSetLo').value || 3);
      S.opts.band.hi = Math.max(2, +document.getElementById('opSetHi').value || 30);
      C.saveOpts(); m.hidden = true; render();
    };
  }

  async function open() {
    if (!inited) {
      inited = true;
      C.load();
      try { S.regMap = await Kit.regions(); } catch (e) {}
      shell();
    }
    render();
  }

  function reload() { C.load(); if (inited) { syncUI(); render(); } }
  return { open, reload };
})();
