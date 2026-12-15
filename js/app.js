/* ─────────────────────────────────────────────────────────
   app.js — 단지 아틀라스 v2.3 메인 컨트롤러
   ───────────────────────────────────────────────────────── */
const App = (() => {
  const TABS = ['onepan', 'guide', 'roadmap'];

  function showTab(id) {
    if (id === 'bridge-import') id = 'onepan';
    if (!TABS.includes(id)) id = 'onepan';
    document.querySelectorAll('#v2Tabs button[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === id));
    TABS.forEach(t => {
      const el = document.getElementById('tab-' + t);
      if (el) el.hidden = t !== id;
    });
    history.replaceState(null, '', '#' + id);
    if (id === 'onepan') OnePan.open();
    if (id === 'guide') Guide.open();
  }

  function updateAuthButton(u) {
    const btn = document.getElementById('btnAuth');
    if (!btn) return;
    if (!FbSync.configured()) { btn.textContent = '☁️ 동기화 미설정'; return; }
    btn.textContent = u ? `🟢 ${u.email.split('@')[0]}` : '☁️ Google 로그인';
  }

  function openCmdK() {
    const m = document.getElementById('v2Modal');
    m.onclick = (e) => { if (e.target === m || e.target.closest('[data-close]')) m.hidden = true; };
    m.innerHTML = `<div class="modalbox small">
      <div class="v2-bar"><strong>🔍 전국 단지 빠른 검색</strong><span class="grow"></span><button data-close>닫기</button></div>
      <div class="fhost"><input type="search" id="cmdkInp" placeholder="단지명 또는 별칭 입력 (예: 헬리오, 평촌 래미안)" style="width:100%" autocomplete="off"></div>
      <p class="hint" style="margin-top:8px">단지를 선택하면 <b>한판정리</b>에 바로 추가할 수 있습니다.</p>
    </div>`;
    m.hidden = false;
    const inp = document.getElementById('cmdkInp');
    Finder.attach(inp, (x) => {
      m.hidden = true;
      showTab('onepan');
      setTimeout(() => {
        const opFind = document.getElementById('opFind');
        if (opFind) { opFind.value = x.nvName || x.name; opFind.dispatchEvent(new Event('input')); }
      }, 80);
    });
    setTimeout(() => inp.focus(), 30);
  }

  async function init() {
    await Store.ready();
    CK.init();
    Access.init();

    FbSync.listen((u) => {
      updateAuthButton(u);
      if (!document.getElementById('tab-guide').hidden) Guide.open();
    });

    document.getElementById('btnAuth').onclick = async () => {
      try {
        const cur = FbSync.current();
        if (cur) {
          if (confirm(`${cur.email} 계정에서 로그아웃할까요?`)) await FbSync.signOut();
        } else {
          await FbSync.signIn();
          U.toast('Google 로그인 완료! 수집 버튼 권한을 확인합니다.');
        }
      } catch (e) { U.toast(e.message); }
    };

    document.getElementById('v2Tabs').onclick = (e) => {
      const b = e.target.closest('button[data-tab]');
      if (b) showTab(b.dataset.tab);
    };

    document.addEventListener('click', (e) => {
      const a = e.target.closest('a[href="#atlas-collector"]');
      if (a) { e.preventDefault(); Guide.goCollector(); }
    });

    document.getElementById('btnCmdK').onclick = openCmdK;
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openCmdK();
      }
    });

    document.addEventListener('paste', (e) => {
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (document.getElementById('tab-onepan').hidden) return;
      const files = e.clipboardData && e.clipboardData.files;
      if (files && files.length) {
        e.preventDefault();
        return OnePan.uploadResults(files);
      }
      const txt = e.clipboardData && e.clipboardData.getData('text');
      if (txt && txt.trim()) {
        e.preventDefault();
        OnePan.handlePastedText(txt);
      }
    });

    window.addEventListener('hashchange', () => {
      if (location.hash === '#bridge-import') showTab('onepan');
    });

    const initial = location.hash.replace('#', '');
    showTab(initial === 'bridge-import' || TABS.includes(initial) ? initial : 'onepan');
  }

  return { init, showTab };
})();

document.addEventListener('DOMContentLoaded', () => App.init());
