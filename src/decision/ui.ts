/**
 * Self-contained zero-CDN HTML/CSS/JS UI for the local Decision Support Workbench.
 * Visual grammar follows DESIGN.md ("Broadsheet & Ledger" — warm newsprint canvas
 * paired with midnight-navy dark mode via light-dark(), 3px top rule KPIs, tabular-nums,
 * Korean word-break: keep-all, non-color-only category labels).
 */

export function renderDecisionWorkbenchHtml(): string {
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>집행부 의사결정 상황실 — union-portal (로컬 전용)</title>
<style>
  :root {
    color-scheme: light dark;
    --canvas: light-dark(#F6F3EC, #0C0E17);
    --sheet: light-dark(#FDFCF9, #141826);
    --well: light-dark(#EDE8DE, #1D2233);
    --ink: light-dark(#0B051A, #F3F0EA);
    --muted: light-dark(#524C44, #A9B1C2);
    --rule: light-dark(#CFC8BA, #2B3247);
    --rule-strong: light-dark(#0B051A, #E2DCE8);
    --cobalt: light-dark(#0F3899, #7FA3FF);
    --logistics: light-dark(#516DB2, #8CA6E5);
    --crimson: light-dark(#B42318, #FF7B72);
    --green: light-dark(#1D6B39, #5AD18A);
    --ochre: light-dark(#94530A, #E8B15A);
    --font-sans: "Pretendard Variable","Pretendard","SUIT","Apple SD Gothic Neo","Malgun Gothic",system-ui,sans-serif;
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: var(--canvas); color: var(--ink); font-family: var(--font-sans); line-height: 1.5; word-break: keep-all; overflow-wrap: anywhere; font-variant-numeric: tabular-nums lining-nums; }
  a { color: var(--cobalt); }
  button, input, select, textarea { font: inherit; color: inherit; }
  header.topbar {
    background: var(--sheet);
    border-top: 4px solid var(--rule-strong);
    border-bottom: 1px solid var(--rule);
    padding: 14px clamp(1rem, 3vw, 2rem);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .brand { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; }
  .brand h1 { font-size: 1.25rem; font-weight: 800; margin: 0; letter-spacing: -0.02em; }
  .brand .scope-tag { font-size: 0.78rem; font-weight: 700; padding: 2px 7px; border: 1px solid var(--green); color: var(--green); border-radius: 2px; }
  .header-actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  .btn {
    border: 1px solid var(--rule-strong);
    background: var(--sheet);
    color: var(--ink);
    padding: 6px 12px;
    border-radius: 4px;
    font-size: 0.875rem;
    font-weight: 600;
    cursor: pointer;
    min-height: 34px;
  }
  .btn:hover { background: var(--well); }
  .btn.primary { background: var(--cobalt); border-color: var(--cobalt); color: #fff; }
  .btn.primary:hover { opacity: 0.92; }
  .btn.danger { border-color: var(--crimson); color: var(--crimson); }
  nav.tabs {
    background: var(--sheet);
    border-bottom: 2px solid var(--rule-strong);
    padding: 0 clamp(1rem, 3vw, 2rem);
    display: flex;
    gap: 4px;
    overflow-x: auto;
  }
  nav.tabs button {
    border: none;
    background: transparent;
    padding: 11px 14px;
    font-size: 0.9rem;
    font-weight: 700;
    color: var(--muted);
    cursor: pointer;
    border-bottom: 3px solid transparent;
    white-space: nowrap;
    min-height: 44px;
  }
  nav.tabs button.active { color: var(--cobalt); border-bottom-color: var(--cobalt); }
  .container { max-width: 1220px; margin: 0 auto; padding: 18px clamp(1rem, 3vw, 2rem) 48px; }
  .search-bar {
    display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 16px;
    padding: 12px; background: var(--sheet); border: 1px solid var(--rule); border-top: 2px solid var(--rule-strong);
  }
  .search-bar input { flex: 1 1 260px; padding: 8px 10px; border: 1px solid var(--rule); background: var(--canvas); border-radius: 4px; font-size: 0.95rem; }
  .search-bar select { padding: 8px 10px; border: 1px solid var(--rule); background: var(--canvas); border-radius: 4px; font-size: 0.875rem; }
  .kpi-strip { display: grid; grid-template-columns: repeat(auto-fit, minmax(175px, 1fr)); gap: 10px; margin-bottom: 20px; }
  .kpi { background: var(--sheet); border: 1px solid var(--rule); border-top: 3px solid var(--cobalt); padding: 12px 14px; }
  .kpi.crimson { border-top-color: var(--crimson); }
  .kpi.green { border-top-color: var(--green); }
  .kpi.ochre { border-top-color: var(--ochre); }
  .kpi .lbl { font-size: 0.82rem; color: var(--muted); font-weight: 600; }
  .kpi .val { font-size: 1.45rem; font-weight: 800; margin-top: 4px; }
  .kpi .sub { font-size: 0.78rem; color: var(--muted); margin-top: 2px; }
  section.sheet { background: var(--sheet); border: 1px solid var(--rule); border-top: 2px solid var(--rule-strong); padding: 16px 18px; margin-bottom: 18px; }
  section.sheet h2 { font-size: 1.05rem; margin: 0 0 12px; font-weight: 800; display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
  .grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 14px; }
  .case-card { border: 1px solid var(--rule); border-top: 3px solid var(--logistics); background: var(--canvas); padding: 14px; cursor: pointer; }
  .case-card:hover { border-top-color: var(--cobalt); }
  .case-card h3 { margin: 0 0 6px; font-size: 1rem; font-weight: 800; }
  .case-card p { margin: 0 0 10px; font-size: 0.875rem; color: var(--muted); }
  .meta-row { display: flex; flex-wrap: wrap; gap: 6px; font-size: 0.8rem; }
  .tag { display: inline-block; padding: 2px 6px; border: 1px solid var(--rule); background: var(--sheet); font-size: 0.76rem; font-weight: 700; border-radius: 2px; }
  .tag.crimson { border-color: var(--crimson); color: var(--crimson); }
  .tag.green { border-color: var(--green); color: var(--green); }
  .tag.cobalt { border-color: var(--cobalt); color: var(--cobalt); }
  .tag.ochre { border-color: var(--ochre); color: var(--ochre); }
  .table-wrap { overflow-x: auto; border: 1px solid var(--rule); }
  table { width: 100%; border-collapse: collapse; font-size: 0.85rem; }
  th, td { border-bottom: 1px solid var(--rule); border-right: 1px solid var(--rule); padding: 8px 10px; text-align: left; vertical-align: top; }
  th { background: var(--well); font-weight: 800; white-space: nowrap; }
  td.num { text-align: right; white-space: nowrap; }
  .filter-bar { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-bottom: 12px; }
  .filter-bar input, .filter-bar select { padding: 6px 8px; border: 1px solid var(--rule); background: var(--canvas); border-radius: 4px; font-size: 0.875rem; }
  .graph-stage { border: 1px solid var(--rule); background: var(--canvas); overflow: auto; }
  .graph-stage svg { display: block; width: 100%; min-width: 720px; height: 520px; }
  .sub-tabs { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 12px; }
  .sub-tabs button { padding: 6px 12px; border: 1px solid var(--rule); background: var(--canvas); cursor: pointer; font-size: 0.84rem; font-weight: 700; border-radius: 4px; }
  .sub-tabs button.active { background: var(--cobalt); color: #fff; border-color: var(--cobalt); }
  .drawer {
    position: fixed; top: 0; right: 0; width: min(560px, 100vw); height: 100vh;
    background: var(--sheet); border-left: 3px solid var(--rule-strong);
    z-index: 40; display: flex; flex-direction: column; box-shadow: -8px 0 24px rgba(0,0,0,0.18);
  }
  .drawer.hidden { display: none; }
  .drawer-head { padding: 14px 16px; border-bottom: 1px solid var(--rule); display: flex; justify-content: space-between; align-items: center; gap: 10px; }
  .drawer-body { padding: 16px; overflow-y: auto; flex: 1; font-size: 0.88rem; white-space: pre-wrap; }
  .brief-out { border: 1px solid var(--rule); background: var(--canvas); padding: 14px; white-space: pre-wrap; font-size: 0.88rem; max-height: 540px; overflow: auto; }
  .toast { position: fixed; bottom: 18px; right: 18px; background: var(--rule-strong); color: var(--canvas); padding: 10px 16px; font-size: 0.86rem; font-weight: 700; border-radius: 4px; z-index: 60; }
  .toast.hidden { display: none; }
  .muted { color: var(--muted); }
  .action-item { display: flex; gap: 10px; justify-content: space-between; align-items: flex-start; padding: 10px 0; border-bottom: 1px solid var(--rule); flex-wrap: wrap; }
  .form-row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-top: 10px; }
  .form-row input, .form-row select { padding: 6px 8px; border: 1px solid var(--rule); background: var(--canvas); border-radius: 4px; font-size: 0.85rem; }
</style>
</head>
<body>
<header class="topbar">
  <div class="brand">
    <h1>물류노조 집행부 의사결정 상황실</h1>
    <span class="scope-tag">로컬 전용 · 127.0.0.1</span>
    <span class="muted" id="syncInfo" style="font-size:0.8rem;">불러오는 중...</span>
  </div>
  <div class="header-actions">
    <button class="btn" id="btnDistill" title="G:\\내 드라이브\\Work 원본에서 메타데이터 MD 볼트를 비파괴 갱신">원본→MD 갱신</button>
    <button class="btn primary" id="btnSync" title="work-md 볼트 및 포털 정본에서 지식그래프를 재구축">그래프 동기화</button>
  </div>
</header>

<nav class="tabs" id="mainTabs">
  <button data-tab="overview" class="active">1. 종합 상황판</button>
  <button data-tab="rebuttals">2. 주장·반박 대조표</button>
  <button data-tab="norms">3. 규범·협약·노사협의회</button>
  <button data-tab="graph">4. 지식그래프 탐색기</button>
  <button data-tab="timeline">5. 타임라인·공문 체인</button>
  <button data-tab="brief">6. 의사결정 브리프</button>
</nav>

<main class="container">
  <form class="search-bar" id="globalSearchForm">
    <input type="search" id="globalQuery" placeholder="전문 검색: 호증(사 제24호증), 판례(2026다202306), 조문(제38조), 핵심 수치(420만 원), 공생협의체...">
    <select id="globalCaseFilter"><option value="">전체 사안</option></select>
    <button class="btn primary" type="submit">검색</button>
  </form>
  <section class="sheet" id="searchResultsBox" style="display:none;"></section>
  <div id="tabContent"></div>
</main>

<aside class="drawer hidden" id="docDrawer">
  <div class="drawer-head">
    <strong id="drawerTitle">문서 원문</strong>
    <button class="btn" id="drawerClose">닫기</button>
  </div>
  <div class="drawer-body" id="drawerBody"></div>
</aside>

<div class="toast hidden" id="toast"></div>

<script>
const state = {
  tab: 'overview',
  overview: null,
  selectedCase: 'case:원청교섭',
  caseData: null,
  normsSub: 'cba',
  graphSeed: 'case:원청교섭',
  graphHops: 2,
  lastBrief: null,
};

const KIND_COLOR = {
  case: '#0F3899',
  document: '#516DB2',
  agenda: '#94530A',
  council_item: '#94530A',
  claim: '#B42318',
  evidence: '#1D6B39',
  norm: '#0B051A',
  precedent: '#B42318',
  event: '#516DB2',
  action: '#94530A',
  actor: '#1D6B39',
  finance_tx: '#1D6B39',
};

const KIND_LABEL = {
  case: '쟁점 사안', document: '문서', agenda: '교섭 안건', council_item: '노사협의회 안건',
  claim: '주장·반박', evidence: '호증', norm: '규범·조문', precedent: '판례·결정',
  event: '이벤트', action: '후속조치', actor: '주체·기관', finance_tx: '회계 집행',
};

function esc(s) {
  return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(window.__tt);
  window.__tt = setTimeout(() => el.classList.add('hidden'), 2800);
}
async function api(url, opts) {
  const res = await fetch(url, opts);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || ('요청 실패: ' + res.status));
  return data;
}
async function openDocDrawer(docId) {
  if (!docId || docId.startsWith('doc:portal:')) {
    toast('포털 정본 문서는 _source/ 또는 공개 포털에서 확인하세요.');
    return;
  }
  const drawer = document.getElementById('docDrawer');
  document.getElementById('drawerTitle').textContent = '불러오는 중...';
  document.getElementById('drawerBody').textContent = '';
  drawer.classList.remove('hidden');
  try {
    const doc = await api('/api/doc?id=' + encodeURIComponent(docId));
    document.getElementById('drawerTitle').textContent = doc.frontmatter.title;
    const rawList = (doc.frontmatter.rawArtifacts || []).map(a => '- ' + a.path + (a.pages ? ' (' + a.pages + 'p)' : '')).join('\\n');
    document.getElementById('drawerBody').textContent =
      '[메타데이터]\\nID: ' + doc.frontmatter.id +
      '\\n볼트 경로: ' + doc.relPath +
      '\\n문서 역할: ' + doc.frontmatter.docRole +
      '\\n발행일: ' + (doc.frontmatter.issuedOn || '미상') + ' (' + doc.frontmatter.datePrecision + ')' +
      '\\n추출 방식: ' + doc.frontmatter.extractMethod + ' / 검토: ' + doc.frontmatter.reviewStatus +
      (rawList ? '\\n\\n[연결 원본 파일]\\n' + rawList : '') +
      '\\n\\n[본문]\\n' + doc.body;
  } catch (err) {
    document.getElementById('drawerTitle').textContent = '조회 오류';
    document.getElementById('drawerBody').textContent = err.message;
  }
}

async function loadOverview() {
  state.overview = await api('/api/overview');
  const st = state.overview.syncStats;
  document.getElementById('syncInfo').textContent = st
    ? 'MD ' + st.docsCount + '건 · 노드 ' + st.nodesCount + ' · 관계 ' + st.edgesCount + ' · 청크 ' + st.chunksCount
    : '미동기화';
  const sel = document.getElementById('globalCaseFilter');
  const prev = sel.value;
  sel.innerHTML = '<option value="">전체 사안</option>' +
    state.overview.cases.map(c => '<option value="' + esc(c.node.nodeId) + '">' + esc(c.node.label) + '</option>').join('');
  sel.value = prev;
  if (!state.overview.cases.some(c => c.node.nodeId === state.selectedCase) && state.overview.cases[0]) {
    state.selectedCase = state.overview.cases[0].node.nodeId;
    state.graphSeed = state.selectedCase;
  }
}

async function loadCase(caseId) {
  state.selectedCase = caseId;
  state.caseData = await api('/api/cases/' + encodeURIComponent(caseId));
}

function caseSelectorHtml() {
  const cases = state.overview?.cases || [];
  return '<select id="casePicker">' +
    cases.map(c => '<option value="' + esc(c.node.nodeId) + '"' + (c.node.nodeId === state.selectedCase ? ' selected' : '') + '>' + esc(c.node.label) + '</option>').join('') +
    '</select>';
}

function renderOverview() {
  const ov = state.overview;
  const nc = ov.nodeCounts || {};
  const q = ov.opCommitteeQuorum;
  const unanswered = ov.alerts.unansweredLetters || [];
  const urgentActions = (ov.alerts.actions || []).filter(a => a.status !== 'completed');

  const html = \`
    <div class="kpi-strip">
      <div class="kpi"><div class="lbl">쟁점 사안</div><div class="val">\${ov.cases.length}건</div><div class="sub">실체 분쟁·교섭 트랙</div></div>
      <div class="kpi crimson"><div class="lbl">미회신 발신 공문</div><div class="val">\${unanswered.length}건</div><div class="sub">7일+ 주의 · 14일+ 지연</div></div>
      <div class="kpi ochre"><div class="lbl">진행 중 후속조치</div><div class="val">\${urgentActions.length}건</div><div class="sub">시효·기한 추적</div></div>
      <div class="kpi"><div class="lbl">규범·노사협의회</div><div class="val">\${nc.norm || 0} / \${nc.council_item || 0}</div><div class="sub">조문·처우 / 협의회 안건</div></div>
      <div class="kpi green"><div class="lbl">교섭·투쟁·권익비</div><div class="val">\${ov.totalFinanceKrw.toLocaleString('ko-KR')}원</div><div class="sub">\${q ? '운영위 의결정족수 ' + q.quorumRequired + '/' + q.votingCount + ' (배석 ' + q.observerCount + ')' : 'union.db 미연결'}</div></div>
    </div>

    <section class="sheet">
      <h2>5대 핵심 사안 현황</h2>
      <div class="grid-2">
        \${ov.cases.map(c => \`
          <div class="case-card" data-open-case="\${esc(c.node.nodeId)}">
            <h3>\${esc(c.node.label)}</h3>
            <p>\${esc(c.node.summary)}</p>
            <div class="meta-row">
              <span class="tag cobalt">\${esc(c.node.props.status)}</span>
              <span class="tag">문서 \${c.docCount}</span>
              <span class="tag crimson">반박 \${c.rebuttalCount}</span>
              <span class="tag green">호증 \${c.exhibitCount}</span>
              <span class="tag ochre">협의회 \${c.councilCount}</span>
              \${c.financeTotalKrw > 0 ? '<span class="tag green">' + c.financeTotalKrw.toLocaleString('ko-KR') + '원</span>' : ''}
            </div>
          </div>
        \`).join('')}
      </div>
    </section>

    <div class="grid-2">
      <section class="sheet">
        <h2>미회신 발신 공문 경보 (\${unanswered.length}건)</h2>
        \${unanswered.length === 0 ? '<p class="muted">미회신 발신 공문이 없습니다.</p>' : unanswered.map(u => \`
          <div class="action-item">
            <div>
              <span class="tag \${u.severity === 'overdue' ? 'crimson' : u.severity === 'warning' ? 'ochre' : ''}">\${u.elapsedDays}일 경과</span>
              <strong>\${esc(u.title)}</strong>
              <div class="muted" style="font-size:0.8rem;">발신일 \${esc(u.issuedOn)} · \${esc(u.caseId || '공통')}</div>
            </div>
            <button class="btn" data-open-doc="\${esc(u.docId)}">원문</button>
          </div>
        \`).join('')}
      </section>
      <section class="sheet">
        <h2>핵심 후속조치·기한 (\${urgentActions.length}건)</h2>
        \${urgentActions.length === 0 ? '<p class="muted">등록된 미완료 조치가 없습니다.</p>' : urgentActions.map(a => \`
          <div class="action-item">
            <div>
              <span class="tag \${a.severity === 'overdue' ? 'crimson' : a.severity === 'due_soon' ? 'ochre' : 'cobalt'}">\${esc(a.status)}</span>
              <strong>\${esc(a.title)}</strong>
              <div class="muted" style="font-size:0.8rem;">\${esc(a.dueDate ? '기한 ' + a.dueDate : '기한 미지정')} · \${esc(a.ownerRole)}</div>
            </div>
          </div>
        \`).join('')}
      </section>
    </div>
  \`;
  const box = document.getElementById('tabContent');
  box.innerHTML = html;
  box.querySelectorAll('[data-open-case]').forEach(el => {
    el.addEventListener('click', async () => {
      await loadCase(el.dataset.openCase);
      switchTab('rebuttals');
    });
  });
  box.querySelectorAll('[data-open-doc]').forEach(el => {
    el.addEventListener('click', () => openDocDrawer(el.dataset.openDoc));
  });
}

async function renderRebuttals() {
  if (!state.caseData || state.caseData.caseNode.nodeId !== state.selectedCase) {
    await loadCase(state.selectedCase);
  }
  const cd = state.caseData;
  const html = \`
    <section class="sheet">
      <h2>주장·반박 대조표 \${caseSelectorHtml()}</h2>
      \${cd.rebuttals.length === 0 ? '<p class="muted">이 사안에 구조화된 주장·반박 표가 아직 없습니다. 문서 원문 또는 MD 볼트에서 대조표를 보강하세요.</p>' : \`
      <div class="table-wrap"><table>
        <thead><tr><th style="width:28%;">상대방 주장</th><th style="width:44%;">노조 반박 및 핵심 수치</th><th style="width:28%;">근거 호증·출처</th></tr></thead>
        <tbody>
          \${cd.rebuttals.map(r => \`
            <tr>
              <td>\${esc(r.employerClaim.summary)}</td>
              <td>
                \${esc(r.unionRebuttal.summary)}
                \${r.keyFigures.length ? '<div style="margin-top:6px;">' + r.keyFigures.map(f => '<span class="tag crimson" style="margin-right:4px;">' + esc(f) + '</span>').join('') + '</div>' : ''}
              </td>
              <td>
                <div>\${esc(r.sourceRef)}</div>
                <div style="margin-top:6px;display:flex;gap:4px;flex-wrap:wrap;">
                  \${r.sourceDocId ? '<button class="btn" data-open-doc="' + esc(r.sourceDocId) + '">전략노트</button>' : ''}
                  \${r.linkedExhibits.map(ex => '<button class="btn" data-open-doc="' + esc(ex.props.docId || '') + '">' + esc(ex.props.exhibitNo || '호증') + '</button>').join('')}
                </div>
              </td>
            </tr>
          \`).join('')}
        </tbody>
      </table></div>\`}
    </section>

    <div class="grid-2">
      <section class="sheet">
        <h2>관련 판례·결정 (\${cd.precedents.length}건)</h2>
        \${cd.precedents.map(p => \`
          <div class="action-item">
            <div>
              <span class="tag \${p.polarity === 'binding_ruling' ? 'green' : p.polarity === 'distinguishing' ? 'crimson' : 'cobalt'}">\${esc(p.polarity)}</span>
              <strong>\${esc(p.node.label)}</strong>
              <div class="muted" style="font-size:0.8rem;">\${esc(p.node.summary)}</div>
            </div>
          </div>
        \`).join('') || '<p class="muted">연결된 판례·결정이 없습니다.</p>'}
      </section>
      <section class="sheet">
        <h2>연결 호증·파생 안건</h2>
        <div class="meta-row" style="margin-bottom:10px;">
          \${cd.exhibits.map(ex => '<button class="btn" data-open-doc="' + esc(ex.props.docId || '') + '">' + esc(ex.props.exhibitNo || ex.label.slice(0,20)) + '</button>').join('') || '<span class="muted">등록 호증 없음</span>'}
        </div>
        \${cd.agendas.map(a => '<div style="padding:6px 0;border-top:1px solid var(--rule);"><strong>' + esc(a.label) + '</strong><div class="muted" style="font-size:0.82rem;">' + esc(a.summary.slice(0,180)) + '</div></div>').join('')}
      </section>
    </div>
  \`;
  const box = document.getElementById('tabContent');
  box.innerHTML = html;
  document.getElementById('casePicker').addEventListener('change', async (e) => {
    await loadCase(e.target.value);
    renderRebuttals();
  });
  box.querySelectorAll('[data-open-doc]').forEach(el => {
    el.addEventListener('click', () => openDocDrawer(el.dataset.openDoc));
  });
}

async function renderNorms() {
  const box = document.getElementById('tabContent');
  box.innerHTML = \`
    <section class="sheet">
      <h2>규범·협약·노사협의회 탐색기</h2>
      <div class="sub-tabs" id="normSubTabs">
        <button data-sub="cba" class="\${state.normsSub === 'cba' ? 'active' : ''}">단체협약·규범 조문</button>
        <button data-sub="terms" class="\${state.normsSub === 'terms' ? 'active' : ''}">고용형태별 처우 시계열</button>
        <button data-sub="council" class="\${state.normsSub === 'council' ? 'active' : ''}">25회 노사협의회 추적</button>
      </div>
      <div id="normBody"><p class="muted">불러오는 중...</p></div>
    </section>
  \`;
  box.querySelectorAll('#normSubTabs button').forEach(btn => {
    btn.addEventListener('click', () => { state.normsSub = btn.dataset.sub; renderNorms(); });
  });
  const body = document.getElementById('normBody');

  if (state.normsSub === 'cba') {
    body.innerHTML = '<div class="filter-bar"><input id="normQ" placeholder="조문·지침 검색 (예: 휴게시간, 병가, 연차, 사용자성)"><select id="normTier"><option value="">전체 위계</option><option value="cba">단체협약</option><option value="union_bylaws">조합규약</option><option value="admin_guideline">고용노동부 지침</option><option value="statute">법률</option><option value="enforcement_decree">시행령</option></select><button class="btn primary" id="normSearchBtn">조회</button></div><div id="normRes"></div>';
    const run = async () => {
      const q = document.getElementById('normQ').value;
      const tier = document.getElementById('normTier').value;
      const data = await api('/api/norms?q=' + encodeURIComponent(q) + '&tier=' + encodeURIComponent(tier));
      const resEl = document.getElementById('normRes');
      resEl.innerHTML =
        (data.guidelines.length ? '<h3>고용노동부 지침·매뉴얼 원문 검색</h3>' + data.guidelines.map(g => '<div style="padding:8px;border-bottom:1px solid var(--rule);"><span class="tag cobalt">' + (g.pageNo ? 'p.' + g.pageNo : '본문') + '</span> <strong>' + esc(g.headingPath) + '</strong><div>' + esc(g.snippet) + '</div><button class="btn" data-open-doc="' + esc(g.docNodeId) + '" style="margin-top:4px;">원문</button></div>').join('') : '') +
        '<h3>규범·조문 목록 (' + data.articles.length + '건)</h3>' +
        '<div class="table-wrap"><table><thead><tr><th>조문·규범</th><th>요약 / 개정 연혁</th><th>인용 문서</th></tr></thead><tbody>' +
        data.articles.map(a => '<tr><td><strong>' + esc(a.node.label) + '</strong><div class="muted" style="font-size:0.76rem;">' + esc(a.node.props.tier) + '</div></td><td>' + esc(a.node.summary.slice(0,220)) + (a.amendments.length ? '<div style="margin-top:4px;">' + a.amendments.map(m => '<span class="tag ochre">별도합의: ' + esc(m.label) + '</span> ').join('') + '</div>' : '') + '</td><td>' + a.citedBy.map(c => '<button class="btn" style="margin:2px;font-size:0.75rem;padding:2px 6px;" data-open-doc="' + esc(c.docId) + '">' + esc(c.label.slice(0,18)) + '</button>').join('') + '</td></tr>').join('') +
        '</tbody></table></div>';
      resEl.querySelectorAll('[data-open-doc]').forEach(el => el.addEventListener('click', () => openDocDrawer(el.dataset.openDoc)));
    };
    document.getElementById('normSearchBtn').addEventListener('click', run);
    await run();
  } else if (state.normsSub === 'terms') {
    const data = await api('/api/council-terms');
    const m = data.treatmentMatrix;
    body.innerHTML = '<div class="filter-bar"><select id="termCat"><option value="">전체 항목</option>' + m.categories.map(c => '<option value="' + esc(c) + '">' + esc(c) + '</option>').join('') + '</select></div><div id="termTable"></div>';
    const draw = (cat) => {
      const cells = cat ? m.cells.filter(c => c.termCategory === cat) : m.cells;
      document.getElementById('termTable').innerHTML = '<div class="table-wrap"><table><thead><tr><th>연도</th><th>항목</th><th>고용형태</th><th>협정 발췌</th><th>원문</th></tr></thead><tbody>' +
        cells.map(c => '<tr><td class="num">' + esc(c.year) + '</td><td><span class="tag">' + esc(c.termCategory) + '</span></td><td><strong>' + esc(c.employmentGroup) + '</strong></td><td>' + esc(c.excerpt) + '</td><td><button class="btn" data-open-doc="' + esc(c.docId) + '">보기</button></td></tr>').join('') +
        '</tbody></table></div>';
      document.getElementById('termTable').querySelectorAll('[data-open-doc]').forEach(el => el.addEventListener('click', () => openDocDrawer(el.dataset.openDoc)));
    };
    document.getElementById('termCat').addEventListener('change', (e) => draw(e.target.value));
    draw('');
  } else {
    body.innerHTML = '<div class="filter-bar"><input id="cQ" placeholder="안건·부서 검색 (예: 온열, 휴게, 기간제)"><select id="cStatus"><option value="">전체 결과</option><option value="합의">합의</option><option value="추후 검토·협의">추후 검토·협의</option><option value="미시행 재상정">미시행 재상정</option><option value="유관기관·우본 협의">유관기관·우본 협의</option><option value="현행유지">현행유지</option></select><label style="display:flex;align-items:center;gap:4px;font-size:0.86rem;"><input type="checkbox" id="cPrincipal"> 우본·공생협의체 연계만</label><button class="btn primary" id="cBtn">조회</button></div><div id="cTable"></div>';
    const run = async () => {
      const q = document.getElementById('cQ').value;
      const st = document.getElementById('cStatus').value;
      const po = document.getElementById('cPrincipal').checked ? '1' : '0';
      const data = await api('/api/council-terms?q=' + encodeURIComponent(q) + '&status=' + encodeURIComponent(st) + '&principalOnly=' + po);
      document.getElementById('cTable').innerHTML = '<p class="muted" style="font-size:0.82rem;">총 ' + data.councilItems.length + '건</p><div class="table-wrap"><table><thead><tr><th>일자</th><th>안건</th><th>결과 구분</th><th>합의 내용</th><th>원문</th></tr></thead><tbody>' +
        data.councilItems.slice(0, 120).map(ci => '<tr><td class="num">' + esc(ci.props.meetingDate) + '</td><td><strong>' + esc(ci.label) + '</strong><div class="muted" style="font-size:0.76rem;">' + esc(ci.props.section) + (ci.props.department ? ' · ' + esc(ci.props.department) : '') + '</div></td><td><span class="tag ' + (ci.props.refersToPrincipal ? 'crimson' : ci.props.resolutionStatus === '미시행 재상정' ? 'ochre' : 'cobalt') + '">' + esc(ci.props.resolutionStatus) + '</span></td><td>' + esc(String(ci.props.outcome || '').slice(0, 220)) + '</td><td><button class="btn" data-open-doc="' + esc(ci.props.docId) + '">보기</button></td></tr>').join('') +
        '</tbody></table></div>';
      document.getElementById('cTable').querySelectorAll('[data-open-doc]').forEach(el => el.addEventListener('click', () => openDocDrawer(el.dataset.openDoc)));
    };
    document.getElementById('cBtn').addEventListener('click', run);
    await run();
  }
}

async function renderGraph() {
  const g = await api('/api/graph?seed=' + encodeURIComponent(state.graphSeed) + '&hops=' + state.graphHops);
  const w = 960, h = 520, cx = w / 2, cy = h / 2;
  const seedNode = g.nodes.find(n => n.nodeId === state.graphSeed) || g.nodes[0];
  const others = g.nodes.filter(n => n !== seedNode);
  const pos = new Map();
  if (seedNode) pos.set(seedNode.nodeId, { x: cx, y: cy });
  others.forEach((n, idx) => {
    const ring = idx < 16 ? 155 : 225;
    const count = idx < 16 ? Math.min(others.length, 16) : Math.max(1, others.length - 16);
    const localIdx = idx < 16 ? idx : idx - 16;
    const angle = (localIdx / count) * Math.PI * 2 - Math.PI / 2;
    pos.set(n.nodeId, { x: cx + Math.cos(angle) * (ring * 1.45), y: cy + Math.sin(angle) * ring });
  });

  const edgeSvg = g.edges.map(e => {
    const a = pos.get(e.srcId), b = pos.get(e.dstId);
    if (!a || !b) return '';
    const stroke = e.polarity === 'rebutting' || e.polarity === 'distinguishing' ? '#B42318' : e.polarity === 'binding_ruling' || e.polarity === 'supporting' ? '#1D6B39' : '#8A8378';
    return '<line x1="' + a.x + '" y1="' + a.y + '" x2="' + b.x + '" y2="' + b.y + '" stroke="' + stroke + '" stroke-opacity="0.55" stroke-width="1.4" />';
  }).join('');

  const nodeSvg = g.nodes.map(n => {
    const p = pos.get(n.nodeId);
    if (!p) return '';
    const isSeed = seedNode && n.nodeId === seedNode.nodeId;
    const col = KIND_COLOR[n.kind] || '#0F3899';
    const short = n.label.length > 16 ? n.label.slice(0, 15) + '…' : n.label;
    return '<g class="gnode" data-nid="' + esc(n.nodeId) + '" style="cursor:pointer;">' +
      '<circle cx="' + p.x + '" cy="' + p.y + '" r="' + (isSeed ? 18 : 10) + '" fill="' + col + '" stroke="#FDFCF9" stroke-width="2" />' +
      '<text x="' + p.x + '" y="' + (p.y + (isSeed ? 32 : 22)) + '" text-anchor="middle" font-size="' + (isSeed ? 12 : 10) + '" font-weight="' + (isSeed ? 800 : 600) + '" fill="currentColor">' + esc(short) + '</text>' +
      '</g>';
  }).join('');

  const box = document.getElementById('tabContent');
  box.innerHTML = \`
    <section class="sheet">
      <h2>지식그래프 탐색기 (순수 SVG)
        <span style="display:flex;gap:8px;align-items:center;">
          <input id="seedInput" value="\${esc(state.graphSeed)}" style="padding:4px 8px;border:1px solid var(--rule);background:var(--canvas);font-size:0.84rem;width:240px;">
          <select id="hopsSel"><option value="1" \${state.graphHops==1?'selected':''}>1홉</option><option value="2" \${state.graphHops==2?'selected':''}>2홉</option><option value="3" \${state.graphHops==3?'selected':''}>3홉</option></select>
          <button class="btn primary" id="graphGo">탐색</button>
        </span>
      </h2>
      <div class="meta-row" style="margin-bottom:8px;">
        <span class="muted">표시: 노드 \${g.nodes.length}개 · 관계 \${g.edges.length}개 (노드 클릭 시 중심 이동 · 더블클릭 시 문서 열람)</span>
      </div>
      <div class="graph-stage"><svg viewBox="0 0 \${w} \${h}">\${edgeSvg}\${nodeSvg}</svg></div>
    </section>
  \`;
  document.getElementById('graphGo').addEventListener('click', () => {
    state.graphSeed = document.getElementById('seedInput').value.trim();
    state.graphHops = Number(document.getElementById('hopsSel').value);
    renderGraph();
  });
  box.querySelectorAll('.gnode').forEach(el => {
    el.addEventListener('click', () => {
      state.graphSeed = el.dataset.nid;
      renderGraph();
    });
    el.addEventListener('dblclick', () => openDocDrawer(el.dataset.nid));
  });
}

async function renderTimeline() {
  if (!state.caseData || state.caseData.caseNode.nodeId !== state.selectedCase) {
    await loadCase(state.selectedCase);
  }
  const cd = state.caseData;
  const actions = cd.alerts.actions.filter(a => a.caseId === cd.caseNode.nodeId);
  const box = document.getElementById('tabContent');
  box.innerHTML = \`
    <section class="sheet">
      <h2>타임라인·공문 체인 및 후속조치 \${caseSelectorHtml()}</h2>
      <h3>후속조치 관리 (<code>_cases/*.md</code> 정본 반영)</h3>
      \${actions.map(a => \`
        <div class="action-item">
          <div style="flex:1;">
            <span class="tag \${a.status==='completed'?'green':a.severity==='overdue'?'crimson':'cobalt'}">\${esc(a.status)}</span>
            <strong>\${esc(a.title)}</strong>
            <div class="muted" style="font-size:0.8rem;">\${esc(a.note)} · 기한: \${esc(a.dueDate || '미지정')}</div>
          </div>
          <select data-act-id="\${esc(a.actionId)}" data-act-title="\${esc(a.title)}" data-act-note="\${esc(a.note)}" data-act-due="\${esc(a.dueDate || '')}" data-act-clock="\${esc(a.clockKind)}" class="act-status-sel">
            \${['open','waiting_reply','in_progress','overdue','completed'].map(s => '<option value="' + s + '"' + (s===a.status?' selected':'') + '>' + s + '</option>').join('')}
          </select>
        </div>
      \`).join('')}
      <form class="form-row" id="addActionForm">
        <input id="newActTitle" placeholder="새 후속조치 제목" required style="flex:1;min-width:220px;">
        <input id="newActDue" type="date">
        <select id="newActClock"><option value="reply_wait">회신대기</option><option value="wage_limitation_3y">3년 소멸시효</option><option value="fair_rep_3m">공정대표 3개월</option><option value="schedule">일정</option><option value="general">일반</option></select>
        <button class="btn primary" type="submit">조치 추가</button>
      </form>
    </section>

    <div class="grid-2">
      <section class="sheet">
        <h2>수·발신 공문 체인 (REPLIES_TO)</h2>
        \${cd.letterChains.length === 0 ? '<p class="muted">추론된 공문 회신 체인이 없습니다.</p>' : cd.letterChains.map(lc => \`
          <div style="padding:8px 0;border-bottom:1px solid var(--rule);font-size:0.86rem;">
            <div><button class="btn" data-open-doc="\${esc(lc.toDocId)}">발신</button> → <button class="btn" data-open-doc="\${esc(lc.fromDocId)}">회신</button></div>
            <div class="muted">\${esc(lc.evidenceQuote)}</div>
          </div>
        \`).join('')}
      </section>
      <section class="sheet">
        <h2>사안 문서 연표 (\${cd.documents.length}건)</h2>
        \${cd.documents.map(d => \`
          <div class="action-item">
            <div>
              <span class="tag">\${esc(d.props.issuedOn || '날짜미상')}</span>
              <span class="tag cobalt">\${esc(d.props.docRole)}</span>
              <strong>\${esc(d.label)}</strong>
            </div>
            <button class="btn" data-open-doc="\${esc(d.nodeId)}">열람</button>
          </div>
        \`).join('')}
      </section>
    </div>
  \`;
  document.getElementById('casePicker').addEventListener('change', async (e) => {
    await loadCase(e.target.value);
    renderTimeline();
  });
  box.querySelectorAll('[data-open-doc]').forEach(el => el.addEventListener('click', () => openDocDrawer(el.dataset.openDoc)));
  box.querySelectorAll('.act-status-sel').forEach(sel => {
    sel.addEventListener('change', async () => {
      await api('/api/actions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          caseId: state.selectedCase,
          action: {
            actionId: sel.dataset.actId,
            title: sel.dataset.actTitle,
            status: sel.value,
            clockKind: sel.dataset.actClock,
            dueDate: sel.dataset.actDue || null,
            note: sel.dataset.actNote,
          },
        }),
      });
      await loadOverview();
      await loadCase(state.selectedCase);
      toast('후속조치를 _cases/*.md에 저장하고 그래프를 재동기화했습니다.');
      renderTimeline();
    });
  });
  document.getElementById('addActionForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = document.getElementById('newActTitle').value.trim();
    if (!title) return;
    await api('/api/actions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        caseId: state.selectedCase,
        action: {
          actionId: 'act:' + state.selectedCase.replace(/^case:/,'') + ':' + Date.now(),
          title,
          status: 'open',
          clockKind: document.getElementById('newActClock').value,
          dueDate: document.getElementById('newActDue').value || null,
          note: '웹 상황실에서 등록',
        },
      }),
    });
    await loadOverview();
    await loadCase(state.selectedCase);
    toast('새 후속조치가 저장되었습니다.');
    renderTimeline();
  });
}

async function renderBrief() {
  const box = document.getElementById('tabContent');
  box.innerHTML = \`
    <section class="sheet">
      <h2>의사결정 브리프·근거팩 생성기</h2>
      <div class="filter-bar">
        \${caseSelectorHtml()}
        <select id="briefMode">
          <option value="negotiation">교섭 대비 브리프</option>
          <option value="letter">후속 촉구 공문 기안 근거팩</option>
          <option value="hearing">심문회의·법리 대응 브리프</option>
          <option value="op_committee">운영위원회(OP_COMMITTEE) 상정 브리프</option>
        </select>
        <label style="display:flex;align-items:center;gap:4px;font-size:0.86rem;">
          <input type="checkbox" id="briefRedact" checked> 외부 공유용 비식별(실명·연락처 마스킹)
        </label>
        <button class="btn primary" id="btnGenBrief">브리프 생성</button>
        <button class="btn" id="btnSaveBrief">reports/decision/ 저장</button>
        <button class="btn" id="btnCopyBrief">마크다운 복사</button>
      </div>
      <div id="briefArea" class="brief-out muted">사안과 브리프 목적을 선택한 뒤 [브리프 생성]을 누르세요.</div>
    </section>
  \`;
  document.getElementById('casePicker').addEventListener('change', (e) => { state.selectedCase = e.target.value; });
  const run = async (save) => {
    const mode = document.getElementById('briefMode').value;
    const redactPii = document.getElementById('briefRedact').checked;
    const res = await api('/api/brief', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ caseId: state.selectedCase, mode, redactPii, save }),
    });
    state.lastBrief = res;
    const area = document.getElementById('briefArea');
    area.classList.remove('muted');
    area.textContent = res.markdown;
    toast(save ? ('저장 완료: ' + res.savedHtmlPath) : '브리프를 생성했습니다.');
  };
  document.getElementById('btnGenBrief').addEventListener('click', () => run(false));
  document.getElementById('btnSaveBrief').addEventListener('click', () => run(true));
  document.getElementById('btnCopyBrief').addEventListener('click', async () => {
    if (!state.lastBrief) return toast('먼저 브리프를 생성하세요.');
    await navigator.clipboard.writeText(state.lastBrief.markdown);
    toast('마크다운을 클립보드에 복사했습니다.');
  });
}

async function switchTab(tab) {
  state.tab = tab;
  document.querySelectorAll('#mainTabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  if (tab === 'overview') renderOverview();
  else if (tab === 'rebuttals') await renderRebuttals();
  else if (tab === 'norms') await renderNorms();
  else if (tab === 'graph') await renderGraph();
  else if (tab === 'timeline') await renderTimeline();
  else if (tab === 'brief') await renderBrief();
}

document.querySelectorAll('#mainTabs button').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.tab)));
document.getElementById('drawerClose').addEventListener('click', () => document.getElementById('docDrawer').classList.add('hidden'));
document.getElementById('btnSync').addEventListener('click', async () => {
  toast('지식그래프 동기화 중...');
  const st = await api('/api/sync', { method: 'POST' });
  await loadOverview();
  state.caseData = null;
  toast('동기화 완료: 노드 ' + st.nodesCount + ', 관계 ' + st.edgesCount);
  switchTab(state.tab);
});
document.getElementById('btnDistill').addEventListener('click', async () => {
  toast('원본 Work → work-md 비파괴 갱신 중...');
  const res = await api('/api/distill', { method: 'POST' });
  toast('변환 완료: MD ' + res.docsWritten + '건 작성 (수기보호 ' + res.docsSkippedCurated + '건)');
});
document.getElementById('globalSearchForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = document.getElementById('globalQuery').value.trim();
  const caseId = document.getElementById('globalCaseFilter').value;
  if (!q) { document.getElementById('searchResultsBox').style.display = 'none'; return; }
  const data = await api('/api/search?q=' + encodeURIComponent(q) + '&case=' + encodeURIComponent(caseId));
  const box = document.getElementById('searchResultsBox');
  box.style.display = 'block';
  box.innerHTML = '<h2>검색 결과: "' + esc(q) + '" <button class="btn" id="closeSearch">닫기</button></h2>' +
    '<div><strong>노드 ' + data.nodes.length + '건</strong> · <strong>원문 스니펫 ' + data.chunks.length + '건</strong></div>' +
    data.nodes.slice(0, 10).map(n => '<div style="padding:6px 0;border-bottom:1px solid var(--rule);"><span class="tag cobalt">' + esc(KIND_LABEL[n.kind] || n.kind) + '</span> <strong>' + esc(n.label) + '</strong> <button class="btn" style="padding:2px 6px;font-size:0.75rem;" data-gseed="' + esc(n.nodeId) + '">그래프</button></div>').join('') +
    data.chunks.slice(0, 12).map(c => '<div style="padding:6px 0;border-bottom:1px solid var(--rule);font-size:0.84rem;"><span class="tag green">' + esc(c.pageNo ? 'p.' + c.pageNo : '본문') + '</span> <strong>' + esc(c.headingPath) + '</strong><div class="muted">' + esc(c.snippet) + '</div><button class="btn" style="padding:2px 6px;font-size:0.75rem;margin-top:2px;" data-open-doc="' + esc(c.docNodeId) + '">원문 열람</button></div>').join('');
  document.getElementById('closeSearch').addEventListener('click', () => { box.style.display = 'none'; });
  box.querySelectorAll('[data-open-doc]').forEach(el => el.addEventListener('click', () => openDocDrawer(el.dataset.openDoc)));
  box.querySelectorAll('[data-gseed]').forEach(el => el.addEventListener('click', () => { state.graphSeed = el.dataset.gseed; switchTab('graph'); }));
});

(async () => {
  try {
    await loadOverview();
    renderOverview();
  } catch (err) {
    document.getElementById('tabContent').innerHTML = '<section class="sheet"><h2>초기화 오류</h2><p>' + esc(err.message) + '</p></section>';
  }
})();
</script>
</body>
</html>`;
}
