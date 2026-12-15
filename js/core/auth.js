/* ─────────────────────────────────────────────────────────
   auth.js — Google 로그인(Firebase) + 권한 확인 + 아틀라스 수집기(v2 브릿지 래핑)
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

  /* ── v2 무파일 브릿지 래퍼: 기존 수집기 코드에 postMessage 송수신 + 클립보드 백업을 자동 주입 ── */
  function buildBridgeWrapper(innerSrc) {
    const bridgeCode = `
(function(){
  if(!window.__ATLAS_V2_BRIDGE__){
    window.__ATLAS_V2_BRIDGE__=true;
    var lastName='atlas-result.json', lastBlob=null, jobData=null;
    var origCreate=URL.createObjectURL.bind(URL);
    var origClick=HTMLAnchorElement.prototype.click;
    function showBadge(txt, bg){
      var el=document.getElementById('__atlas_v2_badge');
      if(!el){
        el=document.createElement('div');
        el.id='__atlas_v2_badge';
        el.style.cssText='position:fixed;top:12px;right:12px;z-index:2147483647;background:#0f172a;color:#f8fafc;border:1.5px solid #10b981;border-radius:12px;padding:10px 14px;font:13px/1.45 Pretendard,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.45);max-width:340px;';
        document.body.appendChild(el);
      }
      el.style.borderColor=bg||'#10b981';
      el.innerHTML=txt;
    }
    function injectFile(file){
      var inputs=[].slice.call(document.querySelectorAll('input[type="file"]'));
      if(!inputs.length) return false;
      var target=inputs[inputs.length-1];
      try{
        var dt=new DataTransfer();
        dt.items.add(file);
        target.files=dt.files;
        target.dispatchEvent(new Event('change',{bubbles:true}));
        return true;
      }catch(e){ return false; }
    }
    window.addEventListener('message',function(e){
      var d=e.data;
      if(!d||typeof d!=='object') return;
      if(d.type==='ATLAS_BRIDGE_JOB'){
        jobData=d;
        var f=new File([d.xlsxBuffer], d.filename||'atlas-target.xlsx', {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
        var ok=injectFile(f);
        if(!ok) setTimeout(function(){ injectFile(f); }, 600);
        showBadge('<b>📡 단지 아틀라스 v2 직통 연결됨</b><br>수집 대상 <b>'+(d.count||0)+'건</b> 자동 전달 완료'+(ok?' (수집창 투입됨)':'<br><button id="__atlas_dl_job" style="margin-top:5px;padding:3px 8px;border-radius:6px;background:#3b82f6;color:#fff;border:0;cursor:pointer">대상 엑셀 수동 저장</button>'), '#3b82f6');
        var b=document.getElementById('__atlas_dl_job');
        if(b) b.onclick=function(){ var u=origCreate(f); var a=document.createElement('a'); a.href=u; a.download=f.name; origClick.call(a); };
      }
    });
    HTMLAnchorElement.prototype.click=function(){
      if(this.download && /atlas|naver|시세|호가/i.test(this.download)){ lastName=this.download; }
      return origClick.apply(this, arguments);
    };
    URL.createObjectURL=function(blob){
      var u=origCreate(blob);
      if(blob instanceof Blob && blob.size>30){
        lastBlob=blob;
        setTimeout(function(){
          var fn=lastName||'atlas-result.json';
          if(!/\\.(json|xlsx)$/i.test(fn)) fn=blob.type.indexOf('json')>=0?'atlas-result.json':'atlas-result.xlsx';
          blob.arrayBuffer().then(function(buf){
            var sent=false;
            if(window.opener && !window.opener.closed){
              try{
                window.opener.postMessage({type:'ATLAS_BRIDGE_RESULT',filename:fn,mime:blob.type,buffer:buf},'*');
                sent=true;
              }catch(err){}
            }
            if(blob.type.indexOf('json')>=0 || fn.endsWith('.json')){
              blob.text().then(function(txt){ try{ navigator.clipboard.writeText(txt); }catch(e){} });
            }
            showBadge(sent
              ? '<b>✅ 단지 아틀라스 v2로 결과 직통 전송 완료!</b><br>대시보드 탭에서 미리보기를 확인하세요.'
              : '<b>📋 수집 결과 클립보드 복사됨</b><br>대시보드에서 <b>Ctrl+V</b>로 바로 붙여넣으세요.', sent?'#10b981':'#f59e0b');
          });
        }, 120);
      }
      return u;
    };
    if(window.opener && !window.opener.closed){
      try{ window.opener.postMessage({type:'ATLAS_BRIDGE_HELLO'},'*'); }catch(e){}
    }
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
      return {
        ...c,
        rawSrc: c.src,
        src: buildBridgeWrapper(c.src)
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
