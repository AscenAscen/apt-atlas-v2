/* ─────────────────────────────────────────────────────────
   auth.js — Google 로그인(Firebase) + 권한 확인 + 순정 아틀라스 수집기 로드
   ───────────────────────────────────────────────────────── */
const FbSync = (() => {
  const VER = '10.14.1', BASE = `https://www.gstatic.com/firebasejs/${VER}/`, CHUNK = 250000;
  let loadP = null, app = null, auth = null, db = null, authReady = null;
  const subs = [];

  const cfg = () => window.FIREBASE_CONFIG || {};
  const configured = () => { const c = cfg(); return !!(c.apiKey && c.projectId); };

  function script(src) {
    return new Promise((res, rej) => {
      const s = document.createElement('script'); s.src = src; s.async = false;
      s.onload = res; s.onerror = () => rej(new Error('Firebase 도구를 내려받지 못했습니다.'));
      document.head.appendChild(s);
    });
  }

  function load() {
    if (!configured()) return Promise.reject(new Error('Firebase 설정이 비어 있습니다.'));
    if (loadP) return loadP;
    loadP = (async () => {
      await script(BASE + 'firebase-app-compat.js');
      await Promise.all([script(BASE + 'firebase-auth-compat.js'), script(BASE + 'firebase-firestore-compat.js')]);
      const c = cfg();
      app = firebase.apps.length ? firebase.app() : firebase.initializeApp({
        apiKey: c.apiKey,
        authDomain: c.authDomain || `${c.projectId}.firebaseapp.com`,
        projectId: c.projectId,
        appId: c.appId || undefined
      });
      auth = firebase.auth(app);
      db = firebase.firestore(app);
      authReady = new Promise((res) => {
        let first = true;
        auth.onAuthStateChanged((u) => {
          if (first) { first = false; res(u); }
          subs.forEach(fn => { try { fn(u); } catch (e) { console.error(e); } });
        });
      });
      await authReady;
    })().catch(e => { loadP = null; throw e; });
    return loadP;
  }

  const user = async () => { await load(); await authReady; return auth.currentUser; };
  const current = () => (auth ? auth.currentUser : null);

  async function signIn() {
    await load();
    const p = new firebase.auth.GoogleAuthProvider();
    p.setCustomParameters({ prompt: 'select_account' });
    const r = await auth.signInWithPopup(p);
    return r.user;
  }

  async function signOut() { if (auth) await auth.signOut(); }
  const listen = (fn) => { if (typeof fn === 'function') subs.push(fn); };

  const col = (u) => db.collection('users').doc(u.uid).collection('autosync');
  async function pull(u) {
    const base = col(u), m = await base.doc('meta').get();
    if (!m.exists) return null;
    const { ver, n } = m.data();
    const snaps = await Promise.all(Array.from({ length: n }, (_, i) => base.doc('c' + i).get()));
    if (snaps.some(s => !s.exists || s.data().v !== ver)) throw new Error('동기화 조각이 불완전합니다.');
    return JSON.parse(snaps.map(s => s.data().t).join(''));
  }

  async function push(u, dataObj) {
    const doc = { type: 'apt-autosync', v: 1, savedAt: new Date().toISOString(), device: 'Atlas-v2', data: dataObj };
    const text = JSON.stringify(doc), parts = [];
    for (let i = 0; i < text.length; i += CHUNK) parts.push(text.slice(i, i + CHUNK));
    const base = col(u), meta = base.doc('meta');
    await db.runTransaction(async (tx) => {
      const m = await tx.get(meta), cur = m.exists ? m.data().ver : 0, oldN = m.exists ? m.data().n : 0;
      const ver = (cur || 0) + 1;
      parts.forEach((t, i) => tx.set(base.doc('c' + i), { v: ver, t }));
      for (let i = parts.length; i < oldN; i++) tx.delete(base.doc('c' + i));
      tx.set(meta, { ver, n: parts.length, savedAt: doc.savedAt, device: 'Atlas-v2' });
    });
  }

  return { configured, load, user, current, signIn, signOut, listen, pull, push };
})();

const Access = (() => {
  const LK = 'atlas.role';
  const ownerUid = () => String((typeof window !== 'undefined' && window.ATLAS_OWNER) || '').trim();
  const read = () => { try { return JSON.parse(localStorage.getItem(LK) || 'null') || {}; } catch (e) { return {}; } };
  let st = read();
  const subs = [];

  const unset = () => !ownerUid();
  const isOwner = () => unset() || (!!st.uid && st.uid === ownerUid());
  const canCollect = () => isOwner() || !!st.col;

  function apply() {
    const h = document.documentElement;
    h.classList.toggle('is-owner', isOwner());
    h.classList.toggle('can-col', canCollect());
    h.classList.toggle('owner-unset', unset());
    subs.slice().forEach(f => { try { f(); } catch (e) { console.error(e); } });
  }

  function save(n) {
    st = n;
    try { localStorage.setItem(LK, JSON.stringify({ ...n, owner: isOwner(), can: canCollect() })); } catch (e) {}
    apply();
  }

  async function check(force = false) {
    if (!FbSync.configured()) return st;
    if (!force && !st.uid) return st;
    try {
      const u = await FbSync.user();
      if (!u) { save({ at: Date.now() }); return st; }
      const email = String(u.email || '').toLowerCase();
      let col = false;
      if (ownerUid() && u.uid === ownerUid()) col = true;
      else if (email) {
        try { const d = await firebase.firestore().collection('access').doc(email).get(); col = d.exists; } catch (e) {}
      }
      save({ uid: u.uid, email, col, at: Date.now() });
    } catch (e) { console.warn('권한 확인 보류', e); }
    return st;
  }

  async function collector() {
    if (!FbSync.configured()) return null;
    try {
      const u = await FbSync.user(); if (!u) return null;
      const d = await firebase.firestore().collection('shared').doc('collector').get();
      if (!d.exists) return null;
      const c = JSON.parse(d.data().json || 'null');
      return c && c.src ? c : null;
    } catch (e) { return null; }
  }

  const onChange = (fn) => subs.push(fn);
  function init() {
    apply();
    FbSync.listen(() => check(true));
    setTimeout(() => check(false), 1200);
  }
  return { init, isOwner, canCollect, unset, ownerUid, check, collector, onChange, me: () => ({ ...st }) };
})();
