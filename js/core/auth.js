/* ─────────────────────────────────────────────────────────
   auth.js — Google 로그인(Firebase) + 권한 확인 + COOP 우회 window.name 브릿지 래퍼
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

  /* ── v2.3 브릿지 래퍼: Naver COOP 우회(window.name 채널) + MutationObserver 자동 파일 주입 + 동기 클립보드 복사 ── */
  function buildBridgeWrapper(innerSrc) {
    const bridgeCode = `
(function(){
  function b64ToFile(b64, filename, mime){
    var bin = atob(b64);
    var u8 = new Uint8Array(bin.length);
    for(var i=0;i<bin.length;i++) u8[i] = bin.charCodeAt(i);
    return new File([u8], filename, {type: mime});
  }
  function copySync(text){
    try{
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0;';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      var ok = document.execCommand('copy');
      ta.remove();
      if(navigator.clipboard && navigator.clipboard.writeText){
        navigator.clipboard.writeText(text).catch(function(){});
      }
      return ok;
    }catch(e){ return false; }
  }
  function showBadge(html, borderCol){
    var el = document.getElementById('__atlas_v2_badge');
    if(!el){
      el = document.createElement('div');
      el.id = '__atlas_v2_badge';
      el.style.cssText = 'position:fixed;bottom:16px;right:16px;z-index:2147483647;background:#0f172a;color:#f8fafc;border:2px solid #3b82f6;border-radius:14px;padding:12px 16px;font:13.5px/1.5 Pretendard,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.55);max-width:380px;';
      document.body.appendChild(el);
    }
    el.style.borderColor = borderCol || '#3b82f6';
    el.innerHTML = html;
    return el;
  }

  if(!window.__ATLAS_V2_BRIDGE_V3__){
    window.__ATLAS_V2_BRIDGE_V3__ = true;
    var job = null;
    var lastName = 'atlas-result.json';
    var capturedResult = null;
    var origCreate = URL.createObjectURL.bind(URL);
    var origClick = HTMLAnchorElement.prototype.click;

    if(window.name && window.name.indexOf('ATLAS_JOB:') === 0){
      try{
        job = JSON.parse(window.name.slice(10));
        window.__ATLAS_CURRENT_JOB__ = job;
      }catch(e){}
    } else if(window.__ATLAS_CURRENT_JOB__){
      job = window.__ATLAS_CURRENT_JOB__;
    }

    function tryInjectIntoInputs(){
      if(!job || !job.b64) return false;
      var inputs = [].slice.call(document.querySelectorAll('input[type="file"]'));
      var injected = false;
      for(var i=0;i<inputs.length;i++){
        var inp = inputs[i];
        if(inp.dataset.atlasInjected === job.filename) continue;
        try{
          var file = b64ToFile(job.b64, job.filename || 'atlas-target.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
          var dt = new DataTransfer();
          dt.items.add(file);
          inp.files = dt.files;
          inp.dataset.atlasInjected = job.filename;
          inp.dispatchEvent(new Event('change', {bubbles:true}));
          injected = true;
        }catch(err){}
      }
      return injected;
    }

    // 수집창 탭 전환 시 새로 생성되는 <input type="file"> 감시
    var obs = new MutationObserver(function(){
      if(tryInjectIntoInputs()){
        renderJobBadge(true);
      }
    });
    if(document.body) obs.observe(document.body, {childList:true, subtree:true});
    setInterval(function(){ if(tryInjectIntoInputs()) renderJobBadge(true); }, 700);

    function renderJobBadge(injected){
      if(!job) return;
      showBadge(
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;">' +
          '<b>📡 단지 아틀라스 v2 직통 연결됨</b>' +
          '<button id="__at_close" style="background:none;border:0;color:#94a3b8;cursor:pointer;font-size:15px;">✕</button>' +
        '</div>' +
        '<div>대상: <b>' + (job.count || 0) + '장</b> ' + (injected ? '<span style="color:#10b981;font-weight:700;">(수집창 자동 투입 완료!)</span>' : '<span style="color:#f59e0b;">([내 단지 호가] 탭을 누르면 자동 투입됩니다)</span>') + '</div>' +
        '<div style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap;">' +
          '<button id="__at_reinject" style="padding:5px 10px;border-radius:8px;background:#3b82f6;color:#fff;border:0;font-weight:700;cursor:pointer;">대상 다시 투입</button>' +
          '<button id="__at_dljob" style="padding:5px 10px;border-radius:8px;background:#1e293b;color:#e2e8f0;border:1px solid #475569;cursor:pointer;">대상 엑셀 저장</button>' +
        '</div>',
        '#3b82f6'
      );
      var bClose = document.getElementById('__at_close');
      if(bClose) bClose.onclick = function(){ var b=document.getElementById('__atlas_v2_badge'); if(b) b.remove(); };
      var bRe = document.getElementById('__at_reinject');
      if(bRe) bRe.onclick = function(){
        document.querySelectorAll('input[type="file"]').forEach(function(x){ delete x.dataset.atlasInjected; });
        var ok = tryInjectIntoInputs();
        alert(ok ? '수집창에 대상 목록을 다시 투입했습니다!' : '먼저 수집 창에서 [내 단지 호가] 탭을 열어 주세요.');
      };
      var bDl = document.getElementById('__at_dljob');
      if(bDl) bDl.onclick = function(){
        var f = b64ToFile(job.b64, job.filename || 'atlas-target.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        var u = origCreate(f);
        var a = document.createElement('a');
        a.href = u; a.download = f.name;
        origClick.call(a);
      };
    }

    if(job){
      setTimeout(function(){ renderJobBadge(tryInjectIntoInputs()); }, 300);
    }

    HTMLAnchorElement.prototype.click = function(){
      if(this.download && this.download.length > 2){
        lastName = this.download;
      }
      return origClick.apply(this, arguments);
    };

    URL.createObjectURL = function(blob){
      var u = origCreate(blob);
      if(blob instanceof Blob && blob.size > 40){
        setTimeout(function(){
          var fn = lastName || 'atlas-result.json';
          if(!/\.(json|xlsx)$/i.test(fn)) fn = blob.type.indexOf('json') >= 0 ? 'atlas-result.json' : 'atlas-result.xlsx';
          var reader = new FileReader();
          reader.onload = function(){
            var dataUrl = String(reader.result || '');
            var b64 = dataUrl.split(',')[1] || '';
            capturedResult = { filename: fn, mime: blob.type || '', b64: b64, size: blob.size };
            window.name = 'ATLAS_RESULT:' + JSON.stringify(capturedResult);

            var returnUrl = (job && job.returnUrl) || 'https://ascenascen.github.io/apt-atlas-v2/';
            showBadge(
              '<div style="margin-bottom:6px;"><b style="color:#10b981;font-size:14.5px;">✅ 호가 수집 완료! (' + fn + ')</b></div>' +
              '<div style="font-size:12.5px;color:#cbd5e1;margin-bottom:8px;">아래 버튼을 누르면 엑셀 업로드 없이 <b>단지 아틀라스 v2</b>로 결과가 즉시 전송됩니다.</div>' +
              '<div style="display:flex;gap:6px;flex-wrap:wrap;">' +
                '<button id="__at_send_v2" style="padding:7px 12px;border-radius:8px;background:#10b981;color:#052e16;border:0;font-weight:800;cursor:pointer;">🚀 아틀라스 v2로 즉시 전송</button>' +
                '<button id="__at_copy_clip" style="padding:7px 12px;border-radius:8px;background:#3b82f6;color:#fff;border:0;font-weight:700;cursor:pointer;">📋 클립보드 복사 (Ctrl+V용)</button>' +
              '</div>',
              '#10b981'
            );

            var bSend = document.getElementById('__at_send_v2');
            if(bSend) bSend.onclick = function(){
              window.name = 'ATLAS_RESULT:' + JSON.stringify(capturedResult);
              location.href = returnUrl.split('#')[0] + '#bridge-import';
            };
            var bCopy = document.getElementById('__at_copy_clip');
            if(bCopy) bCopy.onclick = function(){
              var clipPayload = 'ATLAS_CLIP:' + JSON.stringify(capturedResult);
              var ok = copySync(clipPayload);
              bCopy.textContent = ok ? '✅ 복사 완료! v2 탭에서 Ctrl+V' : '⚠️ 복사 실패';
            };
          };
          reader.readAsDataURL(blob);
        }, 120);
      }
      return u;
    };
  }
})();
`;
    return bridgeCode + '\n' + innerSrc;
  }

  async function collector() {
    if (!FbSync.configured()) return null;
    try {
      const u = await FbSync.user(); if (!u) return null;
      const d = await firebase.firestore().collection('shared').doc('collector').get();
      if (!d.exists) return null;
      const c = JSON.parse(d.data().json || 'null');
      if (!c || !c.src) return null;
      const cleanSrc = c.rawSrc || c.src;
      return {
        ...c,
        rawSrc: cleanSrc,
        src: buildBridgeWrapper(cleanSrc)
      };
    } catch (e) { return null; }
  }

  const onChange = (fn) => subs.push(fn);
  function init() {
    apply();
    FbSync.listen(() => check(true));
    setTimeout(() => check(false), 1200);
  }
  return { init, isOwner, canCollect, unset, ownerUid, check, collector, buildBridgeWrapper, onChange, me: () => ({ ...st }) };
})();
