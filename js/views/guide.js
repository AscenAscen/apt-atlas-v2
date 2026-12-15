/* ─────────────────────────────────────────────────────────
   guide.js — 가이드·설정 v2
   · 🧲 아틀라스 수집 버튼 (#atlas-collector) 설치 및 버전 관리
   · 📦 기존 v1 백업 JSON 이관 · 전체 백업 · Google 동기화 · 복구 지점
   · 🧰 정기 점검 & 🩺 apt-data 수집 상태 진단
   ───────────────────────────────────────────────────────── */
const Guide = (() => {
  const root = document.getElementById('tab-guide');
  const esc = U.esc;
  let inited = false, colP = null;

  function loadCollector() {
    if (window.ATLAS_COLLECTOR) return Promise.resolve(window.ATLAS_COLLECTOR);
    if (!colP) colP = (async () => {
      const c = await Access.collector();
      if (c) return (window.ATLAS_COLLECTOR = c);
      return new Promise((res, rej) => {
        const sc = document.createElement('script');
        sc.src = 'js/collector.js?t=' + Math.floor(Date.now() / 6e5);
        sc.onload = () => (window.ATLAS_COLLECTOR ? res(window.ATLAS_COLLECTOR) : rej(new Error('collector.js 내용이 비어 있습니다.')));
        sc.onerror = () => rej(new Error('수집 버튼을 불러오지 못했습니다. 상단 [☁️ 로그인]으로 허용된 Google 계정에 로그인해 주세요.'));
        document.head.appendChild(sc);
      });
    })().catch(e => { colP = null; throw e; });
    return colP;
  }

  function shell() {
    root.innerHTML = `
      <section class="v2-card" id="atlas-collector">
        <div class="v2-bar">
          <strong>🧲 아틀라스 수집 버튼</strong>
          <span class="hint" id="colVer"></span>
        </div>
        <div class="colwrap">
          <div class="colbtnbox">
            <a class="colbm off" id="colBm" href="#" draggable="true">아틀라스 수집</a>
            <div class="hint" id="colMsg" style="margin-top:6px">↑ 누르지 말고 <b>즐겨찾기 줄로 끌어다 놓으세요.</b></div>
            <button type="button" id="colCopy" class="ghost" style="margin-top:6px">📋 버튼 주소 복사 (수동 등록용)</button>
          </div>
          <div class="colsteps">
            <b>설치 및 다중 일괄 수집 사용 순서 (PC 크롬·엣지)</b>
            <ol>
              <li>즐겨찾기 모음이 안 보이면 <b>Ctrl+Shift+B</b>(맥은 ⌘+Shift+B)를 눌러 표시합니다.</li>
              <li>왼쪽 금색 <b>아틀라스 수집</b> 버튼을 마우스로 끌어 즐겨찾기 줄에 놓습니다.</li>
              <li><b>한판정리</b>의 <b>① 수집용 엑셀 받기</b>에서 원하는 지역들을 체크해 통합(또는 100건 분할) 엑셀을 내려받습니다.</li>
              <li>네이버페이 부동산(<a href="https://fin.land.naver.com" target="_blank" rel="noopener">fin.land.naver.com</a>)에서 수집을 완료한 뒤, 결과 파일 여러 개를 한판정리 <b>② 수집 결과 일괄 올리기</b>에 한꺼번에 드롭합니다.</li>
            </ol>
          </div>
        </div>
        <table class="v2-tbl">
          <thead><tr><th>수집 창 기능</th><th>용도</th><th>v2 반영 위치</th></tr></thead>
          <tbody>
            <tr><td><b>단지 목록</b></td><td>새 지역의 네이버 단지 목록 구축</td><td><code>apt-data</code> 저장소의 <code>data/naver/</code> 폴더</td></tr>
            <tr><td><b>내 단지 호가</b></td><td>한판정리 <b>통합·분할 수집용 엑셀</b> 호가 일괄 수집</td><td>한판정리 <b>② 수집 결과 일괄 올리기</b> (다중 파일 동시 병합)</td></tr>
            <tr><td><b>지역 호가</b></td><td>시군구 전체 단지 호가 일괄 조사</td><td>한판정리 드롭존(등록 단지 자동 매칭) 및 전수조사 탭</td></tr>
          </tbody>
        </table>
        <details style="margin-top:8px"><summary class="hint" style="cursor:pointer">수집기 업데이트 내역 보기</summary><ul id="colNotes" class="hint"></ul></details>
      </section>

      <section class="v2-card">
        <div class="v2-bar">
          <strong>📦 데이터 이관 · 백업 · 안전 복구 지점</strong>
          <span class="hint">기존 <code>apt-dashboard-pro</code> 백업 JSON을 그대로 불러올 수 있습니다</span>
        </div>
        <div class="v2-bar">
          <button type="button" id="btnImpBackup" class="primary">📂 백업 파일 불러오기 (v1 · v2 JSON)</button>
          <input type="file" id="impBackupFile" accept=".json" hidden>
          <button type="button" id="btnExpBackup">💾 현재 기록 백업 저장 (.json)</button>
          <button type="button" id="btnCloudPull">☁️ 클라우드에서 가져오기</button>
          <button type="button" id="btnCloudPush">☁️ 클라우드로 올리기</button>
        </div>
        <div id="safetyList" class="hint" style="margin-top:8px"></div>
      </section>

      <section class="v2-card">
        <div class="v2-bar">
          <strong>🩺 수집 상태 진단 (apt-data 연동)</strong>
          <span class="grow"></span>
          <button type="button" id="btnHealth">🔄 다시 확인</button>
        </div>
        <table class="v2-tbl" id="hcTable"><tbody><tr><td>확인 중…</td></tr></tbody></table>
      </section>

      <section class="v2-card">
        <div class="v2-bar"><strong>🎨 화면 테마 &amp; 글자 크기</strong></div>
        <div class="v2-bar">
          <label>배경 테마
            <select id="themeSel">
              <option value="">다크 (기본)</option>
              <option value="slate">짙은 회색</option>
              <option value="navy">딥 네이비</option>
              <option value="light">화이트</option>
              <option value="ivory">아이보리</option>
            </select>
          </label>
          <label>글자 크기
            <select id="fontSel">
              <option value="0.9">작게 (90%)</option>
              <option value="1">보통 (100%)</option>
              <option value="1.1">크게 (110%)</option>
              <option value="1.2">아주 크게 (120%)</option>
            </select>
          </label>
        </div>
      </section>
    `;

    const $ = (id) => document.getElementById(id);
    $('colBm').onclick = (e) => { e.preventDefault(); U.toast('클릭하지 말고 즐겨찾기 줄로 끌어다 놓으세요.'); };

    $('btnImpBackup').onclick = () => $('impBackupFile').click();
    $('impBackupFile').onchange = async (e) => {
      const f = e.target.files[0]; e.target.value = ''; if (!f) return;
      try {
        const obj = JSON.parse(await f.text());
        const merge = confirm('기존 기록과 [합치기] 할까요?\n\n[확인] 합치기 (기존 기록 유지 + 추가)\n[취소] 덮어쓰기 (기존 기록 교체)');
        const n = await Vault.importBackupObject(obj, merge);
        OnePan.reload(); renderSafety();
        U.toast(`백업 항목 ${n}종을 성공적으로 불러왔습니다!`);
      } catch (err) { U.toast('불러오기 실패: ' + err.message); }
    };

    $('btnExpBackup').onclick = () => { Vault.exportBackup(); U.toast('백업 파일을 저장했습니다.'); };
    $('btnCloudPull').onclick = async () => {
      try {
        const u = await FbSync.user(); if (!u) return U.toast('먼저 상단에서 Google 로그인을 해 주세요.');
        const doc = await FbSync.pull(u);
        if (!doc || !doc.data) return U.toast('클라우드에 저장된 데이터가 없습니다.');
        await Safety.point('클라우드 가져오기 직전');
        for (const [k, v] of Object.entries(doc.data)) Store.set(k, v);
        OnePan.reload(); renderSafety();
        U.toast('클라우드 동기화 데이터를 가져왔습니다.');
      } catch (e) { U.toast('가져오기 실패: ' + e.message); }
    };
    $('btnCloudPush').onclick = async () => {
      try {
        const u = await FbSync.user(); if (!u) return U.toast('먼저 상단에서 Google 로그인을 해 주세요.');
        const data = {};
        for (const k of Store.keys()) data[k] = Store.get(k, null);
        await FbSync.push(u, data);
        U.toast('현재 기록을 클라우드에 안전하게 저장했습니다.');
      } catch (e) { U.toast('올리기 실패: ' + e.message); }
    };

    $('btnHealth').onclick = () => health().then(() => U.toast('수집 상태를 갱신했습니다.'));
    $('themeSel').value = Store.get('apt.theme', '');
    $('themeSel').onchange = () => {
      const v = $('themeSel').value;
      Store.set('apt.theme', v);
      if (v) document.documentElement.setAttribute('data-theme', v);
      else document.documentElement.removeAttribute('data-theme');
    };
    $('fontSel').value = Store.get('apt.font', '1');
    $('fontSel').onchange = () => {
      Store.set('apt.font', $('fontSel').value);
      document.documentElement.style.setProperty('--zoom', $('fontSel').value);
    };
  }

  function renderCollector() {
    const bm = document.getElementById('colBm'); if (!bm) return;
    bm.classList.add('off');
    document.getElementById('colVer').textContent = '불러오는 중…';
    loadCollector().then(c => {
      const url = 'javascript:' + encodeURIComponent(c.src);
      bm.href = url;
      bm.textContent = `아틀라스 수집 v${c.ver}`;
      bm.classList.remove('off');
      document.getElementById('colVer').textContent = `최신 v${c.ver} · ${c.date}`;
      document.getElementById('colNotes').innerHTML = (c.notes || []).map(([v, t]) => `<li><b>${esc(v)}</b>: ${esc(t)}</li>`).join('');
      document.getElementById('colCopy').onclick = async () => {
        try { await navigator.clipboard.writeText(url); U.toast('수집 버튼 주소를 복사했습니다.'); }
        catch (e) { prompt('Ctrl+C로 복사하세요', url); }
      };
    }).catch(e => {
      document.getElementById('colVer').textContent = '';
      document.getElementById('colMsg').textContent = e.message;
    });
  }

  async function renderSafety() {
    const el = document.getElementById('safetyList'); if (!el) return;
    const pts = await Safety.list();
    if (!pts.length) { el.textContent = '자동 생성된 복구 지점이 아직 없습니다.'; return; }
    el.innerHTML = `<b>🛟 복구 지점 (최근 ${pts.length}개):</b> ` + pts.slice(0, 5).map(p =>
      `<button type="button" class="mini" data-rst="${p.id}" style="margin:2px 4px">${esc(p.at)} (${esc(p.label)}) 복원</button>`
    ).join('');
    el.onclick = async (e) => {
      const b = e.target.closest('button[data-rst]'); if (!b) return;
      if (!confirm('선택한 시점으로 기록을 되돌릴까요?')) return;
      if (await Safety.restore(+b.dataset.rst)) {
        OnePan.reload(); renderSafety();
        U.toast('선택한 시점으로 복원했습니다.');
      }
    };
  }

  async function health() {
    Data.refreshStatus();
    const [st, sig, ex, kf, nm, regs] = await Promise.all([
      Data.status(), Data.signals(), Data.extraStatus(), Data.kaptFile(), Data.names(), Data.regions()
    ]);
    const rows = [], add = (ok, name, text) => rows.push([ok, name, text]);
    if (!st) add('❌', '실거래 자동 수집', 'status.json을 불러오지 못했습니다.');
    else {
      const p = (k) => { const x = st.progress?.[k]; return x && x.total ? `${Math.floor(x.done / x.total * 100)}%` : '0%'; };
      add('✅', '실거래 자동 수집', `마지막 갱신 ${esc(st.updatedAt)} · 매매 ${p('sale')} / 전세 ${p('rent')}`);
    }
    add(sig ? '✅' : '⚠️', '시장 신호 (signals.json)', sig ? `기준 ${esc(sig.asOf)} · 신고가 ${sig.highs?.length ?? 0}건 / 급락 ${sig.drops?.length ?? 0}건` : '수집 대기 중');
    add(ex ? '✅' : '⚠️', '단지 기본정보 · R-ONE', ex ? `세대수 연결 ${(ex.kapt?.matched ?? 0).toLocaleString()}단지` : '수집 대기 중');
    add(kf ? '✅' : '⚠️', 'K-apt 세대수 엑셀', kf ? `${esc(kf.file)} (${esc(kf.updated)})` : '미등록');
    add(nm ? '✅' : '⚠️', '전국 단지 이름 검색', nm ? `기준 ${esc(nm.asOf || '-')} · ${(nm.n || 0).toLocaleString()}단지` : '미등록');
    const use = Store.usage();
    add('✅', '내 브라우저 저장소', `사용량 ${(use.bytes / 1048576).toFixed(2)}MB · ${use.big ? 'IndexedDB 대용량 모드' : '기본 모드'} · 시군구 ${regs.length}곳`);
    document.getElementById('hcTable').innerHTML = `<thead><tr><th style="width:52px">상태</th><th style="width:190px">항목</th><th>상세 내용</th></tr></thead><tbody>` +
      rows.map(([ok, n, t]) => `<tr><td>${ok}</td><td><b>${n}</b></td><td>${t}</td></tr>`).join('') + `</tbody>`;
  }

  function goCollector() {
    App.showTab('guide');
    setTimeout(() => {
      const el = document.getElementById('atlas-collector'); if (!el) return;
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      el.classList.add('flash');
      setTimeout(() => el.classList.remove('flash'), 1600);
    }, 100);
  }

  function open() {
    if (!inited) { inited = true; shell(); }
    renderCollector();
    renderSafety();
    health();
  }

  return { open, goCollector };
})();
