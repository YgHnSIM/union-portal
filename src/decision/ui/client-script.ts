/**
 * Zero-CDN browser script for the Decision Support Workbench (4 tabs, Past->Now->Next).
 * Reads canonical Korean labels from #decisionLabels JSON script; zero hardcoded 2026 case IDs.
 */
export function renderDecisionClientScript(options: { isCloud: boolean }): string {
  return `
var IS_CLOUD = ${options.isCloud ? 'true' : 'false'};
var LABELS = JSON.parse(document.getElementById('decisionLabels').textContent || '{}');
var state = {
  tab: 'overview',
  overview: null,
  selectedCase: '',
  caseData: null,
  showGraph: false,
  graphIncludeArchive: false,
  graphData: null,
  selectedNodeId: '',
  archiveExpanded: false,
  archiveLimit: 10,
  stdSub: 'terms',
  stdQuery: '',
  stdTier: '',
  stdCategory: '',
  stdStatus: '',
  stdPrincipalOnly: false,
  normsCache: {},
  councilData: null,
  briefMode: 'negotiation',
  briefRedact: true,
  briefSave: false,
  briefResult: null,
  drawerDoc: null,
  drawerRaw: false
};

function $(id) { return document.getElementById(id); }
function esc(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function lbl(group, key, fallback) {
  var map = LABELS[group] || {};
  return map[key] || fallback || String(key || '-');
}
function toast(msg) {
  var el = $('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(function () { el.classList.add('hidden'); }, 3000);
}
function formatSyncTime(iso) {
  if (!iso) return '동기화 이력 없음';
  var d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso).slice(0, 16).replace('T', ' ');
  var pad = function (n) { return n < 10 ? '0' + n : String(n); };
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}
function formatSyncTimeShort(iso) {
  if (!iso) return '이력 없음';
  var d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso).slice(5, 16).replace('T', ' ');
  var pad = function (n) { return n < 10 ? '0' + n : String(n); };
  return pad(d.getMonth() + 1) + '.' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}
function caseShortLabel(node) {
  if (!node) return '';
  return String(node.nodeId || '').replace(/^case:/, '').trim() || String(node.label || '');
}
function formatInlineMd(escaped) {
  return escaped
    .replace(/\\*\\*([^*]+)\\*\\*/g, '<strong>$1</strong>')
    .replace(/\`([^\`]+)\`/g, '<code>$1</code>');
}
function renderMdSafe(raw) {
  var lines = String(raw || '').split(/\\r?\\n/);
  var out = [];
  var inList = false;
  function closeList() { if (inList) { out.push('</ul>'); inList = false; } }
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i];
    var trim = line.trim();
    var pm = trim.match(/^<!--\\s*page:\\s*(\\d+)\\s*-->$/);
    if (pm) { closeList(); out.push('<div class="page-sep">' + esc(pm[1]) + '면</div>'); continue; }
    if (!trim) { closeList(); continue; }
    if (trim.charAt(0) === '|' && i + 1 < lines.length && lines[i + 1].trim().charAt(0) === '|' && lines[i + 1].indexOf('---') >= 0) {
      closeList();
      var hdr = trim.replace(/^\\||\\|$/g, '').split('|');
      var tbl = ['<div class="md-table-wrap"><table><thead><tr>'];
      for (var h = 0; h < hdr.length; h++) tbl.push('<th>' + formatInlineMd(esc(hdr[h].trim())) + '</th>');
      tbl.push('</tr></thead><tbody>');
      i += 2;
      while (i < lines.length && lines[i].trim().charAt(0) === '|') {
        var cols = lines[i].trim().replace(/^\\||\\|$/g, '').split('|');
        tbl.push('<tr>');
        for (var c = 0; c < cols.length; c++) tbl.push('<td>' + formatInlineMd(esc(cols[c].trim())) + '</td>');
        tbl.push('</tr>');
        i++;
      }
      i--;
      tbl.push('</tbody></table></div>');
      out.push(tbl.join(''));
      continue;
    }
    if (/^###\\s+/.test(trim)) { closeList(); out.push('<h3>' + formatInlineMd(esc(trim.replace(/^###\\s+/, ''))) + '</h3>'); continue; }
    if (/^##\\s+/.test(trim)) { closeList(); out.push('<h2>' + formatInlineMd(esc(trim.replace(/^##\\s+/, ''))) + '</h2>'); continue; }
    if (/^#\\s+/.test(trim)) { closeList(); out.push('<h1>' + formatInlineMd(esc(trim.replace(/^#\\s+/, ''))) + '</h1>'); continue; }
    if (/^>\\s?/.test(trim)) { closeList(); out.push('<blockquote>' + formatInlineMd(esc(trim.replace(/^>\\s?/, ''))) + '</blockquote>'); continue; }
    if (/^[-*]\\s+/.test(trim)) {
      if (!inList) { out.push('<ul>'); inList = true; }
      out.push('<li>' + formatInlineMd(esc(trim.replace(/^[-*]\\s+/, ''))) + '</li>');
      continue;
    }
    closeList();
    out.push('<p>' + formatInlineMd(esc(line)) + '</p>');
  }
  closeList();
  return out.join('\\n');
}
function showAuthGate(msg) {
  var gate = $('authGate');
  if (gate) gate.classList.remove('hidden');
  var err = $('authError');
  if (err) {
    if (msg) { err.textContent = msg; err.classList.remove('hidden'); }
    else { err.classList.add('hidden'); }
  }
}
function api(path, opts) {
  opts = opts || {};
  return fetch(path, opts).then(function (res) {
    return res.json().catch(function () { return {}; }).then(function (data) {
      if (res.status === 401 && IS_CLOUD) {
        showAuthGate(data.error || '패스코드 인증이 필요합니다.');
        throw new Error(data.error || '인증이 필요합니다.');
      }
      if (!res.ok) throw new Error(data.error || ('요청 실패 (' + res.status + ')'));
      return data;
    });
  });
}
function pickDefaultCase(ov) {
  if (!ov || !ov.cases || ov.cases.length === 0) return '';
  var active = ov.cases.find(function (c) { return c.node && c.node.props && c.node.props.status === 'active'; });
  return (active || ov.cases[0]).node.nodeId;
}
function updateHeaderAndFilters() {
  var ov = state.overview;
  if (!ov) return;
  var syncEl = $('syncInfo');
  if (syncEl) {
    if (IS_CLOUD) {
      var syncedAt = ov.syncStats && ov.syncStats.syncedAt;
      syncEl.innerHTML = '<span class="hide-sm">최종 동기화: ' + esc(formatSyncTime(syncedAt)) + '</span><span class="show-sm">동기화 ' + esc(formatSyncTimeShort(syncedAt)) + '</span>';
    } else {
      var tc = ov.tierCounts || { coreCount: 0, supportingCount: 0, archiveCount: 0 };
      syncEl.textContent = '문서 ' + ((ov.syncStats && ov.syncStats.docsCount) || 0) + ' · 핵심 ' + tc.coreCount;
    }
  }
  var unp = $('unpushedBadge');
  if (unp && !IS_CLOUD) {
    if (ov.hasUnpushedChanges) unp.classList.remove('hidden');
    else unp.classList.add('hidden');
  }
  var sel = $('globalCaseFilter');
  if (sel) {
    var prev = sel.value;
    var opts = '<option value="">전체 사안</option>';
    (ov.cases || []).forEach(function (c) {
      opts += '<option value="' + esc(c.node.nodeId) + '">' + esc(c.node.label) + '</option>';
    });
    sel.innerHTML = opts;
    sel.value = prev;
  }
}
function setTab(tab) {
  state.tab = tab;
  var btns = document.querySelectorAll('[data-tab]');
  for (var i = 0; i < btns.length; i++) {
    btns[i].classList.toggle('active', btns[i].getAttribute('data-tab') === tab);
  }
  renderActiveTab();
}
function loadOverview() {
  return api('/api/overview').then(function (ov) {
    state.overview = ov;
    if (!state.selectedCase) state.selectedCase = pickDefaultCase(ov);
    updateHeaderAndFilters();
    renderActiveTab();
  }).catch(function (err) {
    $('tabContent').innerHTML = '<section class="sheet"><p class="muted">' + esc(err.message) + '</p></section>';
  });
}
function loadCaseData(caseId) {
  if (!caseId) return Promise.resolve();
  state.selectedCase = caseId;
  state.archiveExpanded = false;
  state.archiveLimit = 10;
  state.graphData = null;
  state.selectedNodeId = '';
  $('tabContent').innerHTML = '<div class="loading-box"><span class="spinner"></span>사안 정보를 불러오는 중입니다…</div>';
  return api('/api/cases/' + encodeURIComponent(caseId)).then(function (data) {
    state.caseData = data;
    renderCaseTab();
  }).catch(function (err) {
    $('tabContent').innerHTML = '<section class="sheet"><p class="muted">' + esc(err.message) + '</p></section>';
  });
}
function loadGraph() {
  if (!state.selectedCase) return Promise.resolve();
  var tiers = state.graphIncludeArchive ? 'core,supporting,archive' : 'core,supporting';
  var url = '/api/graph?seed=' + encodeURIComponent(state.selectedCase) + '&hops=2&maxNodes=24&tiers=' + tiers;
  return api(url).then(function (data) {
    state.graphData = data;
    renderGraphBox();
  }).catch(function (err) { toast(err.message); });
}
function renderGraphBox() {
  var box = $('caseGraphBox');
  if (!box) return;
  if (!state.showGraph) { box.innerHTML = ''; return; }
  var g = state.graphData;
  if (!g || !g.nodes || g.nodes.length === 0) {
    box.innerHTML = '<div class="loading-box">표시할 연결망 자료가 없습니다.</div>';
    return;
  }
  var cx = 290, cy = 145, rx = 215, ry = 105;
  var pos = {};
  g.nodes.forEach(function (n, idx) {
    if (n.nodeId === state.selectedCase) { pos[n.nodeId] = { x: cx, y: cy }; return; }
    var angle = (Math.PI * 2 * idx) / Math.max(1, g.nodes.length - 1);
    pos[n.nodeId] = { x: Math.round(cx + Math.cos(angle) * rx), y: Math.round(cy + Math.sin(angle) * ry) };
  });
  var svg = '<svg viewBox="0 0 580 290" role="img" aria-label="사안 연결망">';
  (g.edges || []).forEach(function (e) {
    var a = pos[e.srcId], b = pos[e.dstId];
    if (!a || !b) return;
    svg += '<line x1="' + a.x + '" y1="' + a.y + '" x2="' + b.x + '" y2="' + b.y + '" stroke="var(--rule-ui)" stroke-width="1.2" opacity="0.65"/>';
  });
  g.nodes.forEach(function (n) {
    var p = pos[n.nodeId];
    if (!p) return;
    var active = n.nodeId === state.selectedNodeId || n.nodeId === state.selectedCase;
    var fill = n.kind === 'case' ? 'var(--cobalt)' : (n.props && n.props.visibilityTier === 'archive' ? 'var(--muted)' : 'var(--green)');
    svg += '<g class="g-node" data-nid="' + esc(n.nodeId) + '" style="cursor:pointer;">';
    svg += '<circle cx="' + p.x + '" cy="' + p.y + '" r="' + (active ? 10 : 7) + '" fill="' + fill + '" stroke="var(--sheet)" stroke-width="1.5"/>';
    svg += '<text x="' + p.x + '" y="' + (p.y + 18) + '" text-anchor="middle" font-size="10" fill="var(--ink)">' + esc(String(n.label || '').slice(0, 14)) + '</text>';
    svg += '</g>';
  });
  svg += '</svg>';
  var sel = g.nodes.find(function (n) { return n.nodeId === state.selectedNodeId; }) || g.nodes[0];
  var insp = sel
    ? '<div><span class="badge cobalt">' + esc(lbl('nodeKind', sel.kind)) + '</span> <span class="badge">' + esc(lbl('visibilityTier', (sel.props && sel.props.visibilityTier) || 'core')) + '</span></div>'
      + '<strong>' + esc(sel.label) + '</strong>'
      + '<p class="small muted">' + esc(String(sel.summary || '').slice(0, 160)) + '</p>'
      + (sel.kind === 'document' && !(sel.props && sel.props.isPortalDoc) ? '<button type="button" class="btn sm" data-open-doc="' + esc(sel.nodeId) + '">문서 열기</button>' : '')
    : '<p class="muted small">노드를 선택하세요.</p>';
  box.innerHTML = '<div class="graph-shell"><div class="graph-stage">' + svg + '</div><div class="node-inspector">' + insp + '</div></div>';
  var nodes = box.querySelectorAll('.g-node');
  for (var i = 0; i < nodes.length; i++) {
    nodes[i].addEventListener('click', function () {
      state.selectedNodeId = this.getAttribute('data-nid');
      renderGraphBox();
    });
  }
}
function renderOverviewTab() {
  var ov = state.overview;
  if (!ov) return;
  var tc = ov.tierCounts || { coreCount: 0, supportingCount: 0, archiveCount: 0 };
  var unans = (ov.alerts && ov.alerts.unansweredLetters) || [];
  var monthPending = (ov.alerts && ov.alerts.monthOnlyPendingLetters) || [];
  var openActs = ((ov.alerts && ov.alerts.actions) || []).filter(function (a) { return a.status !== 'completed'; });
  var html = '<div class="kpi-strip">'
    + '<div class="kpi"><div class="kpi-label">핵심 사안</div><div class="kpi-value">' + (ov.cases || []).length + '</div><div class="kpi-sub">핵심 자료 ' + tc.coreCount + '건</div></div>'
    + '<div class="kpi"><div class="kpi-label">미회신 발신 공문</div><div class="kpi-value">' + unans.length + '</div><div class="kpi-sub">' + (monthPending.length > 0 ? '일자 미확인 ' + monthPending.length + '건 분리' : '일 단위 확정 기준') + '</div></div>'
    + '<div class="kpi"><div class="kpi-label">이행 공백 충돌</div><div class="kpi-value">' + (ov.conflictsCount || 0) + '</div><div class="kpi-sub">명시 선언 충돌</div></div>'
    + '<div class="kpi"><div class="kpi-label">날짜 미확인 문서</div><div class="kpi-value">' + (ov.undatedCount || 0) + '</div><div class="kpi-sub">보조 근거·참고 ' + (tc.supportingCount + tc.archiveCount) + '건</div></div>'
    + '</div>';
  html += '<section class="sheet"><div class="sheet-head"><h2>핵심 사안 현황</h2>'
    + (!IS_CLOUD ? '<div class="pill-row"><button type="button" class="btn sm" id="btnOpenUndated">날짜 미확인 (' + (ov.undatedCount || 0) + ')</button><button type="button" class="btn sm" id="btnOpenSuppressed">숨긴 연결 복원</button></div>' : '<span class="badge green">열람 전용</span>')
    + '</div><div class="case-grid">';
  (ov.cases || []).forEach(function (c) {
    var st = c.node.props && c.node.props.status;
    var s3 = c.summary3Lines || {};
    html += '<article class="case-card">'
      + '<div class="case-card-head"><h3>' + esc(c.node.label) + '</h3><span class="badge cobalt">' + esc(lbl('caseStatus', st)) + '</span></div>'
      + '<div class="summary-3lines">'
      + '<div><strong>최근 진행</strong><span>' + esc(s3.latestMilestone || '-') + '</span></div>'
      + '<div><strong>현재 기준</strong><span>' + esc(s3.currentStatusOrGap || '-') + '</span></div>'
      + '<div><strong>다음 할 일</strong><span>' + esc(s3.nextDeadlineOrUnanswered || '-') + '</span></div>'
      + '</div>'
      + '<div class="pill-row">'
      + (c.conflictsCount > 0 ? '<span class="badge ochre">충돌 ' + c.conflictsCount + '건</span>' : '')
      + (c.undatedCount > 0 ? '<span class="badge">날짜미확인 ' + c.undatedCount + '건</span>' : '')
      + '<button type="button" class="btn sm primary" data-go-case="' + esc(c.node.nodeId) + '">상황실 열기</button>'
      + '</div></article>';
  });
  html += '</div></section>';
  if (ov.opCommitteeQuorum) {
    var q = ov.opCommitteeQuorum;
    html += '<section class="sheet"><div class="sheet-head"><h2>운영위원회 의결 요건</h2><span class="badge cobalt">정족수 자동 집계</span></div>'
      + '<p class="small">재적 의결위원 <strong>' + q.votingCount + '명</strong> · 과반 의결정족수 <strong>' + q.quorumRequired + '명 이상</strong> · 배석(감사·정족수 불산입) <strong>' + q.observerCount + '명</strong></p></section>';
  }
  if (unans.length > 0 || openActs.length > 0) {
    html += '<section class="sheet"><div class="sheet-head"><h2>우선 확인 알림</h2></div><div class="next-list">';
    unans.slice(0, 6).forEach(function (u) {
      html += '<div class="item-card unanswered"><div class="item-head"><span class="item-title">' + esc(u.title) + '</span><span class="badge crimson">미회신 · ' + u.elapsedDays + '일 경과</span></div>'
        + '<div class="small muted">발신일 ' + esc(u.issuedOn) + '</div>'
        + '<div class="item-actions"><button type="button" class="btn sm" data-open-doc="' + esc(u.docId) + '">문서 보기</button></div></div>';
    });
    openActs.slice(0, 6).forEach(function (a) {
      html += '<div class="item-card"><div class="item-head"><span class="item-title">' + esc(a.title) + '</span><span class="badge cobalt">' + esc(lbl('actionStatus', a.status)) + (a.dueDate ? ' · ' + esc(a.dueDate) : '') + '</span></div>'
        + '<div class="small muted">' + esc(lbl('clockKind', a.clockKind)) + (a.note ? ' — ' + esc(a.note) : '') + '</div></div>';
    });
    html += '</div></section>';
  }
  $('tabContent').innerHTML = html;
  var goBtns = document.querySelectorAll('[data-go-case]');
  for (var i = 0; i < goBtns.length; i++) {
    goBtns[i].addEventListener('click', function () {
      state.selectedCase = this.getAttribute('data-go-case');
      state.caseData = null;
      setTab('case');
    });
  }
  var uBtn = $('btnOpenUndated'); if (uBtn) uBtn.addEventListener('click', openUndatedModal);
  var sBtn = $('btnOpenSuppressed'); if (sBtn) sBtn.addEventListener('click', openSuppressedModal);
}
function renderCaseTab() {
  var ov = state.overview;
  if (!state.selectedCase && ov) state.selectedCase = pickDefaultCase(ov);
  if (!state.caseData || (state.caseData.caseNode && state.caseData.caseNode.nodeId !== state.selectedCase)) {
    loadCaseData(state.selectedCase);
    return;
  }
  var ws = state.caseData;
  var bv = ws.briefingView || { summary3Lines: {}, pastMilestones: [], nowSectionBlocks: [], nextItems: [], undatedDocs: [], archiveCounts: {} };
  var ac = ws.archiveCounts || bv.archiveCounts || { exhibits: 0, supersededTerms: 0, keywordMentions: 0, references: 0 };
  var html = '<section class="sheet"><div class="pill-row case-picker">';
  ((ov && ov.cases) || []).forEach(function (c) {
    html += '<button type="button" class="btn sm ' + (c.node.nodeId === state.selectedCase ? 'active' : 'subtle') + '" data-pick-case="' + esc(c.node.nodeId) + '" title="' + esc(c.node.label) + '">' + esc(caseShortLabel(c.node)) + '</button>';
  });
  var activeLabel = (ws.caseNode && ws.caseNode.label) || state.selectedCase;
  var activeStatus = ws.caseNode && ws.caseNode.props && ws.caseNode.props.status;
  html += '</div><div class="case-active-head"><h2>' + esc(activeLabel) + '</h2>'
    + (activeStatus ? '<span class="badge cobalt">' + esc(lbl('caseStatus', activeStatus)) + '</span>' : '')
    + '</div><div class="summary-3lines">'
    + '<div><strong>최근 진행</strong><span>' + esc(bv.summary3Lines.latestMilestone || '-') + '</span></div>'
    + '<div><strong>현재 기준</strong><span>' + esc(bv.summary3Lines.currentStatusOrGap || '-') + '</span></div>'
    + '<div><strong>다음 할 일</strong><span>' + esc(bv.summary3Lines.nextDeadlineOrUnanswered || '-') + '</span></div>'
    + '</div></section>';

  html += '<div class="jump-bar"><div class="jump-links">'
    + '<a href="#secPast">① 지금까지 한 일</a><a href="#secNow">② 현재 기준</a><a href="#secNext">③ 앞으로 할 일</a>'
    + '</div><div class="pill-row">'
    + '<button type="button" class="btn sm ' + (state.showGraph ? 'active' : '') + '" id="btnToggleGraph">연결망 보기</button>'
    + (state.showGraph ? '<button type="button" class="btn sm ' + (state.graphIncludeArchive ? 'active' : '') + '" id="btnGraphTier">' + (state.graphIncludeArchive ? '참고 포함' : '핵심·보조만') + '</button>' : '')
    + '</div></div><div id="caseGraphBox" style="margin-bottom:12px;"></div>';

  // ① Past
  html += '<section class="sheet" id="secPast"><div class="sheet-head"><h2>① 지금까지 한 일</h2><span class="badge cobalt">' + (bv.pastMilestones || []).length + '건</span></div>';
  if ((bv.pastMilestones || []).length === 0) {
    html += '<p class="muted small">확정된 날짜 기준 문서가 아직 없습니다.</p>';
  } else {
    html += '<div class="timeline-list">';
    (bv.pastMilestones || []).forEach(function (m) {
      var dateLbl = m.datePrecision === 'month_only' && m.issuedOn ? (m.issuedOn.slice(0, 4) + '년 ' + m.issuedOn.slice(5, 7) + '월 (일자 미확인)') : esc(m.issuedOn);
      html += '<article class="item-card' + (m.isUnanswered ? ' unanswered' : '') + '">'
        + '<div class="item-head"><span class="item-title">' + esc(m.title) + '</span>'
        + '<div class="pill-row"><span class="badge' + (m.datePrecision === 'month_only' ? ' ochre' : '') + '">' + dateLbl + '</span>'
        + '<span class="badge">' + esc(lbl('docRole', m.docRole)) + '</span>'
        + (m.isUnanswered ? '<span class="badge crimson">미회신 · ' + m.elapsedDays + '일</span>' : '')
        + '</div></div>'
        + (m.keyTakeaway ? '<p class="small">' + esc(m.keyTakeaway) + '</p>' : '')
        + '<div class="item-actions"><button type="button" class="btn sm" data-open-doc="' + esc(m.docId) + '">문서 보기</button></div></article>';
    });
    html += '</div>';
  }
  if ((ws.letterChains || []).length > 0) {
    html += '<details class="inline-details" style="margin-top:10px;"><summary>공문 왕복 체인 (' + ws.letterChains.length + '건)</summary><div class="timeline-list" style="margin-top:6px;">';
    ws.letterChains.forEach(function (lc) {
      var trace = lc.derivationTrace;
      html += '<div class="item-card"><div class="small"><strong>' + esc(lc.toTitle) + '</strong> → <strong>' + esc(lc.fromTitle) + '</strong> <span class="badge">자동 추출</span></div>'
        + '<div class="small muted">' + esc(lc.evidenceQuote) + '</div>'
        + (trace ? '<div class="trace-box">규칙: ' + esc(trace.ruleId || '') + ' · 신호: ' + esc((trace.matchedSignals || []).join(', ')) + '</div>' : '')
        + (!IS_CLOUD ? '<div class="item-actions"><button type="button" class="btn sm danger" data-suppress-edge="' + esc(lc.edgeId) + '">잘못 연결된 항목 숨기기</button></div>' : '')
        + '</div>';
    });
    html += '</div></details>';
  }
  if ((bv.undatedDocs || []).length > 0) {
    html += '<div class="undated-bar"><details class="inline-details"><summary>날짜 미확인 문서 ' + bv.undatedDocs.length + '건 (타임라인 제외)</summary>'
      + '<div class="timeline-list" style="margin-top:6px;">';
    bv.undatedDocs.forEach(function (u) {
      html += '<div class="item-card"><div class="item-head"><span class="item-title">' + esc(u.label) + '</span>'
        + '<button type="button" class="btn sm" data-open-doc="' + esc(u.nodeId) + '">열기</button></div></div>';
    });
    html += '</div></details></div>';
  }
  html += '</section>';

  // ② Now
  html += '<section class="sheet" id="secNow"><div class="sheet-head"><h2>② 현재 기준</h2></div><div class="now-grid">';
  (bv.nowSectionBlocks || []).forEach(function (blk) {
    html += '<div><h3 style="font-size:0.9rem;color:var(--cobalt);margin-bottom:6px;">' + esc(blk.title) + '</h3>';
    if (blk.kind === 'compliance_gaps') {
      (blk.items || []).forEach(function (it) {
        var parts = String(it.label || '').split(' ↔ ');
        html += '<div class="conflict-pair"><div class="small"><strong>' + esc(parts[0] || '') + '</strong></div>'
          + '<div class="conflict-arrow">↔</div>'
          + '<div class="small"><strong>' + esc(parts[1] || '') + '</strong><div class="muted">' + esc(it.detail) + '</div></div></div>';
      });
    } else {
      html += '<div class="timeline-list">';
      (blk.items || []).forEach(function (it) {
        html += '<div class="item-card"><div class="item-head"><span class="item-title">' + esc(it.label) + '</span>'
          + (it.badge ? '<span class="badge ochre">' + esc(it.badge) + '</span>' : '') + '</div>'
          + '<p class="small muted">' + esc(it.detail) + '</p></div>';
      });
      html += '</div>';
    }
    html += '</div>';
  });
  html += '</div></section>';

  // ③ Next
  html += '<section class="sheet" id="secNext"><div class="sheet-head"><h2>③ 앞으로 할 일</h2><span class="badge cobalt">' + (bv.nextItems || []).length + '건</span></div>';
  if ((bv.nextItems || []).length === 0) {
    html += '<p class="muted small">등록된 대기 조치가 없습니다.</p>';
  } else {
    html += '<div class="next-list">';
    (bv.nextItems || []).forEach(function (ni) {
      var badgeCls = ni.severity === 'overdue' ? 'crimson' : (ni.severity === 'warning' || ni.severity === 'due_soon' ? 'ochre' : 'cobalt');
      html += '<div class="item-card' + (ni.kind === 'compliance_gap' ? ' conflict' : '') + '"><div class="item-head"><span class="item-title">' + esc(ni.title) + '</span>'
        + '<span class="badge ' + badgeCls + '">' + esc(ni.statusLabel) + '</span></div>'
        + (ni.detail ? '<p class="small muted">' + esc(ni.detail) + '</p>' : '');
      if (!IS_CLOUD && ni.kind === 'action') {
        var curAct = ((ws.alerts && ws.alerts.actions) || []).find(function (a) { return a.actionId === ni.id; });
        var curSt = (curAct && curAct.status) || 'open';
        html += '<div class="item-actions"><select class="ctrl" style="min-height:34px;font-size:0.8rem;" data-act-status="' + esc(ni.id) + '">'
          + ['open', 'waiting_reply', 'in_progress', 'completed', 'overdue'].map(function (st) {
              return '<option value="' + st + '"' + (st === curSt ? ' selected' : '') + '>' + esc(lbl('actionStatus', st)) + '</option>';
            }).join('') + '</select></div>';
      }
      html += '</div>';
    });
    html += '</div>';
  }
  if (!IS_CLOUD) {
    html += '<details class="inline-details" style="margin-top:10px;"><summary>+ 새 후속조치 추가</summary>'
      + '<form id="newActionForm" style="display:grid;gap:8px;margin-top:8px;">'
      + '<input class="ctrl" id="naTitle" placeholder="후속조치 제목" required>'
      + '<div style="display:flex;gap:8px;flex-wrap:wrap;"><input class="ctrl" id="naDue" type="date" aria-label="기한"><input class="ctrl" id="naOwner" placeholder="담당 직책"></div>'
      + '<input class="ctrl" id="naNote" placeholder="메모">'
      + '<div><button type="submit" class="btn sm primary">조치 등록</button></div></form></details>';
  }
  html += '</section>';

  // ④ Bottom unified supporting + archive chip bar
  var chipLabel = '호증 ' + (ac.exhibits || 0) + ' · 과거협약 ' + (ac.supersededTerms || 0) + ' · 키워드언급 ' + (ac.keywordMentions || 0) + ' · 참고 ' + (ac.references || 0);
  var extraDocs = (ws.documents || []).filter(function (d) { return d.props && d.props.visibilityTier !== 'core'; });
  html += '<div class="archive-chip-bar"><span class="small"><strong>보조 근거·참고 자료:</strong> ' + chipLabel + '</span>'
    + (extraDocs.length > 0 ? '<button type="button" class="btn sm" id="btnToggleArchive">' + (state.archiveExpanded ? '접기' : '목록 펼치기 (' + extraDocs.length + '건)') + '</button>' : '')
    + '</div>';
  if (state.archiveExpanded && extraDocs.length > 0) {
    html += '<section class="sheet" style="margin-top:8px;"><div class="timeline-list">';
    extraDocs.slice(0, state.archiveLimit).forEach(function (d) {
      html += '<div class="item-card"><div class="item-head"><span class="item-title">' + esc(d.label) + '</span>'
        + '<span class="badge">' + esc(lbl('visibilityTier', (d.props && d.props.visibilityTier) || 'archive')) + '</span></div>'
        + '<div class="item-actions"><button type="button" class="btn sm" data-open-doc="' + esc(d.nodeId) + '">열기</button></div></div>';
    });
    html += '</div>' + (extraDocs.length > state.archiveLimit ? '<div style="margin-top:8px;"><button type="button" class="btn sm" id="btnMoreArchive">10건 더 보기</button></div>' : '') + '</section>';
  }

  $('tabContent').innerHTML = html;
  var pBtns = document.querySelectorAll('[data-pick-case]');
  for (var i = 0; i < pBtns.length; i++) pBtns[i].addEventListener('click', function () { loadCaseData(this.getAttribute('data-pick-case')); });
  var tg = $('btnToggleGraph');
  if (tg) tg.addEventListener('click', function () { state.showGraph = !state.showGraph; if (state.showGraph && !state.graphData) loadGraph(); renderCaseTab(); });
  var tgt = $('btnGraphTier');
  if (tgt) tgt.addEventListener('click', function () { state.graphIncludeArchive = !state.graphIncludeArchive; loadGraph(); renderCaseTab(); });
  if (state.showGraph) { if (state.graphData) renderGraphBox(); else loadGraph(); }
  var ta = $('btnToggleArchive'); if (ta) ta.addEventListener('click', function () { state.archiveExpanded = !state.archiveExpanded; renderCaseTab(); });
  var ma = $('btnMoreArchive'); if (ma) ma.addEventListener('click', function () { state.archiveLimit += 10; renderCaseTab(); });
  var supBtns = document.querySelectorAll('[data-suppress-edge]');
  for (var j = 0; j < supBtns.length; j++) {
    supBtns[j].addEventListener('click', function () {
      var eid = this.getAttribute('data-suppress-edge');
      api('/api/suppress-edge', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ caseId: state.selectedCase, edgeId: eid }) })
        .then(function () { toast('연결을 숨겼습니다.'); return loadCaseData(state.selectedCase); })
        .catch(function (e) { toast(e.message); });
    });
  }
  var stSels = document.querySelectorAll('[data-act-status]');
  for (var k = 0; k < stSels.length; k++) {
    stSels[k].addEventListener('change', function () {
      var aid = this.getAttribute('data-act-status');
      var st = this.value;
      api('/api/actions/status', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ caseId: state.selectedCase, actionId: aid, status: st }) })
        .then(function () { toast('조치 상태를 변경했습니다.'); return loadOverview(); })
        .catch(function (e) { toast(e.message); });
    });
  }
  var naf = $('newActionForm');
  if (naf) naf.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var title = $('naTitle').value.trim();
    if (!title) return;
    api('/api/actions', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ caseId: state.selectedCase, action: { actionId: 'act:' + Date.now(), title: title, status: 'open', clockKind: 'general', dueDate: $('naDue').value || null, ownerRole: $('naOwner').value.trim(), note: $('naNote').value.trim() } })
    }).then(function () { toast('후속조치를 등록했습니다.'); return loadCaseData(state.selectedCase); })
      .catch(function (e) { toast(e.message); });
  });
}
function renderStandardsTab() {
  var html = '<section class="sheet"><div class="pill-row" style="margin-bottom:10px;">'
    + '<button type="button" class="btn sm ' + (state.stdSub === 'terms' ? 'active' : 'subtle') + '" data-std="terms">처우 시계열</button>'
    + '<button type="button" class="btn sm ' + (state.stdSub === 'norms' ? 'active' : 'subtle') + '" data-std="norms">규범·단체협약</button>'
    + '<button type="button" class="btn sm ' + (state.stdSub === 'council' ? 'active' : 'subtle') + '" data-std="council">노사협의회</button>'
    + '</div><form id="stdFilterForm" style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;">'
    + '<input class="ctrl" id="stdQ" placeholder="검색어 (예: 가족수당, 제38조)" value="' + esc(state.stdQuery) + '" style="flex:1 1 180px;">'
    + (state.stdSub === 'norms' ? '<select class="ctrl" id="stdTier"><option value="">전체 위계</option>' + Object.keys(LABELS.normTier || {}).map(function (k) { return '<option value="' + k + '"' + (state.stdTier === k ? ' selected' : '') + '>' + esc(lbl('normTier', k)) + '</option>'; }).join('') + '</select>' : '')
    + (state.stdSub === 'council' ? '<label class="small" style="display:flex;align-items:center;gap:4px;"><input type="checkbox" id="stdPrincipal"' + (state.stdPrincipalOnly ? ' checked' : '') + '>원청 귀결만</label>' : '')
    + '<button type="submit" class="btn sm primary">조회</button></form><div id="stdBody"><div class="loading-box"><span class="spinner"></span>조회 중…</div></div></section>';
  $('tabContent').innerHTML = html;
  var sb = document.querySelectorAll('[data-std]');
  for (var i = 0; i < sb.length; i++) sb[i].addEventListener('click', function () { state.stdSub = this.getAttribute('data-std'); renderStandardsTab(); });
  $('stdFilterForm').addEventListener('submit', function (ev) {
    ev.preventDefault();
    state.stdQuery = $('stdQ').value.trim();
    if ($('stdTier')) state.stdTier = $('stdTier').value;
    if ($('stdPrincipal')) state.stdPrincipalOnly = $('stdPrincipal').checked;
    fetchStandardsData();
  });
  fetchStandardsData();
}
function fetchStandardsData() {
  var body = $('stdBody');
  if (!body) return;
  if (state.stdSub === 'norms') {
    var key = state.stdTier + '|' + state.stdQuery;
    if (state.normsCache[key]) { renderNormsList(state.normsCache[key]); return; }
    var url = '/api/norms?q=' + encodeURIComponent(state.stdQuery) + (state.stdTier ? '&tier=' + encodeURIComponent(state.stdTier) : '');
    api(url).then(function (d) { state.normsCache[key] = d; renderNormsList(d); }).catch(function (e) { body.innerHTML = '<p class="muted">' + esc(e.message) + '</p>'; });
    return;
  }
  var cUrl = '/api/council-terms?q=' + encodeURIComponent(state.stdQuery) + (state.stdPrincipalOnly ? '&principalOnly=1' : '');
  api(cUrl).then(function (d) {
    state.councilData = d;
    if (state.stdSub === 'terms') {
      var cells = (d.treatmentMatrix && d.treatmentMatrix.cells) || [];
      if (cells.length === 0) { body.innerHTML = '<p class="muted small">처우 시계열 자료가 없습니다.</p>'; return; }
      body.innerHTML = '<div class="table-wrap"><table class="ledger"><thead><tr><th>항목</th><th>연도</th><th>고용형태</th><th>내용</th></tr></thead><tbody>'
        + cells.slice(0, 80).map(function (c) {
            return '<tr><td data-label="항목">' + esc(c.termCategory) + '</td><td data-label="연도">' + esc(c.year) + '</td><td data-label="고용형태">' + esc(c.employmentGroup) + '</td><td data-label="내용">' + esc(c.excerpt) + (c.scopeNote ? '<div class="small muted">' + esc(c.scopeNote) + '</div>' : '') + '</td></tr>';
          }).join('') + '</tbody></table></div>';
    } else {
      var items = d.councilItems || [];
      if (items.length === 0) { body.innerHTML = '<p class="muted small">노사협의회 안건이 없습니다.</p>'; return; }
      body.innerHTML = '<div class="table-wrap"><table class="ledger"><thead><tr><th>회의일</th><th>결과</th><th>안건</th></tr></thead><tbody>'
        + items.slice(0, 80).map(function (it) {
            return '<tr><td data-label="회의일">' + esc((it.props && it.props.meetingDate) || '-') + '</td><td data-label="결과">' + esc((it.props && it.props.resolutionStatus) || '-') + '</td><td data-label="안건"><strong>' + esc(it.label) + '</strong><div class="small muted">' + esc(it.summary) + '</div></td></tr>';
          }).join('') + '</tbody></table></div>';
    }
  }).catch(function (e) { body.innerHTML = '<p class="muted">' + esc(e.message) + '</p>'; });
}
function renderNormsList(data) {
  var body = $('stdBody');
  if (!body) return;
  var arts = data.articles || [];
  if (arts.length === 0) { body.innerHTML = '<p class="muted small">일치하는 규범 조문이 없습니다.</p>'; return; }
  body.innerHTML = '<div class="timeline-list">' + arts.map(function (a) {
    var am = a.amendments || [];
    return '<div class="item-card"><div class="item-head"><span class="item-title">' + esc(a.node.label) + '</span><span class="badge cobalt">' + esc(lbl('normTier', a.node.props && a.node.props.tier)) + '</span></div>'
      + '<details class="inline-details"><summary>조문 내용 및 개정 연혁 (' + am.length + '건)</summary>'
      + '<p class="small" style="margin-top:6px;">' + esc((a.node.props && a.node.props.articleText) || a.node.summary) + '</p>'
      + (am.length > 0 ? '<div class="trace-box">' + am.map(function (m) { return '<div>' + esc(m.effectiveOn || m.issuedOn || '날짜미상') + ' · ' + esc(m.label) + '</div>'; }).join('') + '</div>' : '')
      + '</details></div>';
  }).join('') + '</div>';
}
function renderBriefTab() {
  var ov = state.overview;
  var modes = [
    ['negotiation', '교섭 대비', '현행 처우·개정 이력 중심'],
    ['letter', '공문 작성', '발신·회신·근거 조항 중심'],
    ['hearing', '심문회의', '반박 대조표·판례 중심'],
    ['op_committee', '운영위 상정', '3줄 요약·정족수·재정 중심']
  ];
  var html = '<section class="sheet"><div class="sheet-head"><h2>의사결정 브리프 생성</h2></div><div class="mode-grid">';
  modes.forEach(function (m) {
    html += '<button type="button" class="mode-card ' + (state.briefMode === m[0] ? 'active' : '') + '" data-bmode="' + m[0] + '"><strong>' + m[1] + '</strong><span class="small muted">' + m[2] + '</span></button>';
  });
  html += '</div><div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">'
    + '<select class="ctrl" id="briefCase">' + ((ov && ov.cases) || []).map(function (c) { return '<option value="' + esc(c.node.nodeId) + '"' + (c.node.nodeId === state.selectedCase ? ' selected' : '') + '>' + esc(c.node.label) + '</option>'; }).join('') + '</select>'
    + '<label class="small" style="display:flex;align-items:center;gap:4px;"><input type="checkbox" id="briefRedact"' + (state.briefRedact ? ' checked' : '') + '>비식별 적용</label>'
    + (!IS_CLOUD ? '<label class="small" style="display:flex;align-items:center;gap:4px;"><input type="checkbox" id="briefSave"' + (state.briefSave ? ' checked' : '') + '>로컬 저장</label>' : '')
    + '<button type="button" class="btn primary" id="btnGenBrief">브리프 생성</button>'
    + (state.briefResult ? '<button type="button" class="btn sm" id="btnPrintBrief">인쇄</button><button type="button" class="btn sm" id="btnCopyBrief">복사</button>' : '')
    + '</div></section>';
  if (state.briefResult) {
    html += '<article class="brief-paper">' + renderMdSafe(state.briefResult.markdown) + '</article>';
  }
  $('tabContent').innerHTML = html;
  var mb = document.querySelectorAll('[data-bmode]');
  for (var i = 0; i < mb.length; i++) mb[i].addEventListener('click', function () { state.briefMode = this.getAttribute('data-bmode'); renderBriefTab(); });
  $('btnGenBrief').addEventListener('click', function () {
    state.selectedCase = $('briefCase').value;
    state.briefRedact = $('briefRedact').checked;
    state.briefSave = $('briefSave') ? $('briefSave').checked : false;
    api('/api/brief', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ caseId: state.selectedCase, mode: state.briefMode, redactPii: state.briefRedact, save: state.briefSave }) })
      .then(function (r) { state.briefResult = r; renderBriefTab(); toast('브리프를 생성했습니다.'); })
      .catch(function (e) { toast(e.message); });
  });
  var pr = $('btnPrintBrief'); if (pr) pr.addEventListener('click', function () { window.print(); });
  var cp = $('btnCopyBrief'); if (cp) cp.addEventListener('click', function () { navigator.clipboard && navigator.clipboard.writeText(state.briefResult.markdown).then(function () { toast('마크다운을 복사했습니다.'); }); });
}
function renderActiveTab() {
  if (state.tab === 'overview') renderOverviewTab();
  else if (state.tab === 'case') renderCaseTab();
  else if (state.tab === 'standards') renderStandardsTab();
  else renderBriefTab();
}
function openDocDrawer(docId) {
  $('drawerBackdrop').classList.remove('hidden');
  $('docDrawer').classList.remove('hidden');
  $('drawerTitle').textContent = '문서 불러오는 중…';
  $('drawerMeta').innerHTML = '';
  $('drawerBody').innerHTML = '<div class="loading-box"><span class="spinner"></span></div>';
  api('/api/doc?id=' + encodeURIComponent(docId)).then(function (doc) {
    state.drawerDoc = doc;
    state.drawerRaw = false;
    renderDrawerContent();
  }).catch(function (e) { $('drawerBody').innerHTML = '<p class="muted">' + esc(e.message) + '</p>'; });
}
function renderDrawerContent() {
  var d = state.drawerDoc;
  if (!d) return;
  var fm = d.frontmatter || {};
  $('drawerTitle').textContent = fm.title || d.relPath;
  $('drawerMeta').innerHTML = '<span class="badge cobalt">' + esc(lbl('docRole', fm.docRole)) + '</span><span class="badge">' + esc(fm.issuedOn || '날짜미상') + '</span><span class="badge">' + esc(lbl('extractMethod', fm.extractMethod)) + '</span>';
  $('drawerBody').innerHTML = state.drawerRaw ? '<pre>' + esc(d.body) + '</pre>' : renderMdSafe(d.body);
  $('drawerModeBtn').textContent = state.drawerRaw ? '서식 보기' : '원문 MD';
}
function closeDrawer() { $('drawerBackdrop').classList.add('hidden'); $('docDrawer').classList.add('hidden'); }
function openUndatedModal() {
  if (IS_CLOUD) return;
  api('/api/undated-docs?limit=50').then(function (res) {
    var docs = res.docs || [];
    var html = docs.length === 0 ? '<p class="muted small">확인이 필요한 날짜 미확인 문서가 없습니다.</p>' : docs.map(function (d) {
      var cands = (d.dateCandidates || []).map(function (c) {
        var isRef = c.source === 'raw_mtime_ref_only';
        return '<span class="badge' + (isRef ? ' ochre' : ' cobalt') + '">' + esc(c.date) + (isRef ? ' (참고용·자동적용 불가)' : '') + '</span>';
      }).join(' ');
      return '<div class="item-card"><div class="item-title">' + esc(d.title) + '</div><div class="small muted">' + esc(d.preview.slice(0, 140)) + '</div><div class="pill-row">' + cands + '</div>'
        + '<div class="item-actions"><input class="ctrl" style="min-height:32px;" type="date" data-ud-date="' + esc(d.docId) + '">'
        + '<button type="button" class="btn sm primary" data-ud-save="' + esc(d.docId) + '">날짜 확정</button>'
        + '<button type="button" class="btn sm subtle" data-ud-none="' + esc(d.docId) + '">상시·날짜없음 확정</button></div></div>';
    }).join('');
    $('modalTitle').textContent = '날짜 미확인 문서 확인 (' + docs.length + '건)';
    $('modalBody').innerHTML = html;
    $('modalBackdrop').classList.remove('hidden');
    $('localModal').classList.remove('hidden');
    var sBtns = $('modalBody').querySelectorAll('[data-ud-save]');
    for (var i = 0; i < sBtns.length; i++) sBtns[i].addEventListener('click', function () {
      var id = this.getAttribute('data-ud-save');
      var inp = $('modalBody').querySelector('[data-ud-date="' + id + '"]');
      if (!inp || !inp.value) { toast('날짜를 선택하세요.'); return; }
      api('/api/docs/date', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ docId: id, issuedOn: inp.value, datePrecision: 'exact_day', dateStatus: 'confirmed' }) })
        .then(function () { toast('날짜를 확정했습니다.'); openUndatedModal(); loadOverview(); })
        .catch(function (e) { toast(e.message); });
    });
    var nBtns = $('modalBody').querySelectorAll('[data-ud-none]');
    for (var j = 0; j < nBtns.length; j++) nBtns[j].addEventListener('click', function () {
      var id = this.getAttribute('data-ud-none');
      api('/api/docs/date', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ docId: id, issuedOn: null, datePrecision: 'undated', dateStatus: 'confirmed_undated' }) })
        .then(function () { toast('상시·날짜없음으로 확정했습니다.'); openUndatedModal(); loadOverview(); })
        .catch(function (e) { toast(e.message); });
    });
  }).catch(function (e) { toast(e.message); });
}
function openSuppressedModal() {
  if (IS_CLOUD) return;
  api('/api/suppressed-edges').then(function (res) {
    var items = res.items || [];
    $('modalTitle').textContent = '숨긴 연결 복원 (' + items.length + '건)';
    $('modalBody').innerHTML = items.length === 0 ? '<p class="muted small">숨김 처리된 연결이 없습니다.</p>' : items.map(function (it) {
      return '<div class="item-card"><div class="item-head"><span class="small"><strong>' + esc(it.caseTitle) + '</strong> · ' + esc(it.edgeId) + '</span>'
        + '<button type="button" class="btn sm primary" data-res-case="' + esc(it.caseId) + '" data-res-edge="' + esc(it.edgeId) + '">복원</button></div></div>';
    }).join('');
    $('modalBackdrop').classList.remove('hidden');
    $('localModal').classList.remove('hidden');
    var rb = $('modalBody').querySelectorAll('[data-res-edge]');
    for (var i = 0; i < rb.length; i++) rb[i].addEventListener('click', function () {
      var cid = this.getAttribute('data-res-case'), eid = this.getAttribute('data-res-edge');
      api('/api/restore-edge', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ caseId: cid, edgeId: eid }) })
        .then(function () { toast('연결을 복원했습니다.'); openSuppressedModal(); loadOverview(); })
        .catch(function (e) { toast(e.message); });
    });
  }).catch(function (e) { toast(e.message); });
}
function closeModal() { $('modalBackdrop').classList.add('hidden'); $('localModal').classList.add('hidden'); }
function runGlobalSearch(q) {
  var box = $('searchResultsBox');
  if (!q) { box.style.display = 'none'; $('btnClearSearch').style.display = 'none'; return; }
  $('btnClearSearch').style.display = 'inline-flex';
  var cid = $('globalCaseFilter').value;
  api('/api/search?q=' + encodeURIComponent(q) + (cid ? '&case=' + encodeURIComponent(cid) : '')).then(function (res) {
    var core = res.coreNodes || res.nodes || [];
    var promoted = res.promotedNodes || [];
    var chunks = res.chunks || [];
    var html = '<div class="sheet-head"><h2>검색 결과: ' + esc(q) + '</h2><span class="badge cobalt">핵심 ' + core.length + ' · 본문 ' + chunks.length + '</span></div><div class="search-list">';
    core.slice(0, 12).forEach(function (n) {
      html += '<div class="item-card"><div class="item-head"><span class="item-title">' + esc(n.label) + '</span><span class="badge cobalt">' + esc(lbl('nodeKind', n.kind)) + '</span></div>'
        + '<p class="small muted">' + esc(n.summary) + '</p>'
        + (n.kind === 'document' && !(n.props && n.props.isPortalDoc) ? '<div class="item-actions"><button type="button" class="btn sm" data-open-doc="' + esc(n.nodeId) + '">문서 열기</button></div>' : '') + '</div>';
    });
    chunks.slice(0, 10).forEach(function (c) {
      html += '<div class="item-card"><div class="item-head"><span class="small"><strong>' + esc(c.headingPath || '본문') + '</strong>' + (c.pageNo ? ' (' + c.pageNo + '면)' : '') + '</span><button type="button" class="btn sm" data-open-doc="' + esc(c.docNodeId) + '">문서 열기</button></div>'
        + '<p class="small muted">' + esc(c.snippet) + '</p></div>';
    });
    if (promoted.length > 0) {
      html += '<details class="inline-details"><summary>참고·과거자료에서 일치 ' + promoted.length + '건</summary><div class="search-list" style="margin-top:6px;">';
      promoted.slice(0, 12).forEach(function (n) {
        html += '<div class="item-card"><div class="item-head"><span class="item-title">' + esc(n.label) + '</span><span class="badge ochre">참고·과거자료에서 승격</span></div><p class="small muted">' + esc(n.summary) + '</p></div>';
      });
      html += '</div></details>';
    }
    html += '</div>';
    box.innerHTML = html;
    box.style.display = 'block';
  }).catch(function (e) { toast(e.message); });
}
function bindGlobals() {
  var tabs = document.querySelectorAll('[data-tab]');
  for (var i = 0; i < tabs.length; i++) tabs[i].addEventListener('click', function () { setTab(this.getAttribute('data-tab')); });
  $('btnTheme').addEventListener('click', function () {
    var cur = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', cur);
    try { localStorage.setItem('decision_theme', cur); } catch (e) {}
  });
  $('globalSearchForm').addEventListener('submit', function (ev) { ev.preventDefault(); runGlobalSearch($('globalQuery').value.trim()); });
  $('btnClearSearch').addEventListener('click', function () { $('globalQuery').value = ''; runGlobalSearch(''); });
  $('drawerClose').addEventListener('click', closeDrawer);
  $('drawerBackdrop').addEventListener('click', closeDrawer);
  $('drawerModeBtn').addEventListener('click', function () { state.drawerRaw = !state.drawerRaw; renderDrawerContent(); });
  $('modalClose').addEventListener('click', closeModal);
  $('modalBackdrop').addEventListener('click', closeModal);
  document.addEventListener('click', function (ev) {
    var btn = ev.target && ev.target.closest ? ev.target.closest('[data-open-doc]') : null;
    if (btn) openDocDrawer(btn.getAttribute('data-open-doc'));
  });
  var dBtn = $('btnDistill');
  if (dBtn) dBtn.addEventListener('click', function () {
    dBtn.disabled = true; toast('원본→MD 갱신 중…');
    api('/api/distill', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      .then(function () { toast('MD 볼트를 갱신했습니다.'); })
      .catch(function (e) { toast(e.message); })
      .finally(function () { dBtn.disabled = false; });
  });
  var sBtn = $('btnSync');
  if (sBtn) sBtn.addEventListener('click', function () {
    sBtn.disabled = true; toast('그래프 동기화 중…');
    api('/api/sync', { method: 'POST' })
      .then(function () { toast('지식그래프 동기화를 완료했습니다.'); return loadOverview(); })
      .catch(function (e) { toast(e.message); })
      .finally(function () { sBtn.disabled = false; });
  });
  var loBtn = $('btnLogout');
  if (loBtn) loBtn.addEventListener('click', function () {
    api('/api/auth/logout', { method: 'POST' }).finally(function () { showAuthGate(''); });
  });
  var af = $('authForm');
  if (af) af.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var pw = $('passcodeInput').value;
    fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ passcode: pw }) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) throw new Error(d.error || '인증 실패'); $('authGate').classList.add('hidden'); $('passcodeInput').value = ''; return loadOverview(); }); })
      .catch(function (e) { showAuthGate(e.message); });
  });
}
bindGlobals();
if (IS_CLOUD) {
  fetch('/api/auth/me').then(function (r) { return r.json(); }).then(function (d) {
    if (d && d.authenticated) { $('authGate').classList.add('hidden'); loadOverview(); }
    else showAuthGate('');
  }).catch(function () { showAuthGate(''); });
} else {
  loadOverview();
}`;
}
