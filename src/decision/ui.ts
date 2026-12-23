/**
 * Thin 3-module Zero-CDN HTML assembler for the Decision Support Workbench.
 * Shared across local loopback server (127.0.0.1:8790) and Read-Only private cloud (Pages).
 * Modules: ui.ts (shell + label injection), ui/styles.ts (CSS), ui/client-script.ts (JS).
 */
import { getDecisionUiLabelsBundle } from '../domain/decision-labels.js';
import { renderDecisionClientScript } from './ui/client-script.js';
import { renderDecisionStyles } from './ui/styles.js';

export function renderDecisionWorkbenchHtml(options?: {
  mode?: 'local' | 'cloud';
}): string {
  const isCloud = options?.mode === 'cloud';
  const scopeBadgeText = isCloud ? '비공개 클라우드' : '로컬 전용';
  const labelsJson = JSON.stringify(getDecisionUiLabelsBundle()).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow">
<title>물류노조 집행부 의사결정 상황실</title>
<script>
(function () {
  try {
    var saved = localStorage.getItem('decision_theme');
    if (saved === 'light' || saved === 'dark') {
      document.documentElement.setAttribute('data-theme', saved);
    } else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      document.documentElement.setAttribute('data-theme', 'dark');
    } else {
      document.documentElement.setAttribute('data-theme', 'light');
    }
  } catch (e) {
    document.documentElement.setAttribute('data-theme', 'light');
  }
})();
</script>
<style>${renderDecisionStyles()}</style>
</head>
<body>

<header class="topbar">
  <div class="topbar-inner">
    <div class="brand">
      <svg class="emblem" viewBox="0 0 36 36" aria-hidden="true">
        <polygon points="18,2 32,10 32,26 18,34 4,26 4,10" fill="none" stroke="var(--cobalt)" stroke-width="2.6"/>
        <line x1="18" y1="2" x2="18" y2="34" stroke="var(--rule-strong)" stroke-width="1.8"/>
        <line x1="4" y1="10" x2="18" y2="18" stroke="var(--cobalt)" stroke-width="2.2"/>
        <line x1="32" y1="10" x2="18" y2="18" stroke="var(--cobalt)" stroke-width="2.2"/>
      </svg>
      <div class="brand-text">
        <h1>물류노조 집행부 의사결정 상황실</h1>
        <div class="brand-sub">
          <span class="scope-pill">${scopeBadgeText}</span>
          <span id="syncInfo">연결 확인 중…</span>
          ${isCloud ? '' : '<span id="unpushedBadge" class="badge ochre hidden">클라우드 미반영 변경 있음</span>'}
        </div>
      </div>
    </div>
    <div class="header-actions">
      <button class="btn subtle icon-only" id="btnTheme" type="button" title="라이트/다크 테마 전환" aria-label="테마 전환">◐</button>
      ${isCloud
        ? '<button class="btn subtle" id="btnLogout" type="button" title="세션 잠금 및 로그아웃">잠금</button>'
        : `<button class="btn subtle" id="btnDistill" type="button" title="원본 폴더에서 MD 볼트 비파괴 갱신">
        <span class="hide-sm">원본→MD 갱신</span><span class="show-sm">MD갱신</span>
      </button>
      <button class="btn primary" id="btnSync" type="button" title="MD 볼트에서 지식그래프 재구축">
        <span class="hide-sm">그래프 동기화</span><span class="show-sm">동기화</span>
      </button>`}
    </div>
  </div>
</header>

<nav class="tabs-top" aria-label="주요 메뉴">
  <div class="tabs-top-inner" id="topTabs">
    <button type="button" data-tab="overview" class="active">1. 상황판</button>
    <button type="button" data-tab="case">2. 사안</button>
    <button type="button" data-tab="standards">3. 현행기준</button>
    <button type="button" data-tab="brief">4. 브리프</button>
  </div>
</nav>

<main class="container">
  <form class="search-shell" id="globalSearchForm" role="search">
    <input class="ctrl" type="search" id="globalQuery" placeholder="통합 검색: 호증, 판례, 조문(제38조), 핵심 수치…">
    <select class="ctrl" id="globalCaseFilter" aria-label="검색 사안 필터"><option value="">전체 사안</option></select>
    <button class="btn primary" type="submit">검색</button>
    <button class="btn subtle" type="button" id="btnClearSearch" style="display:none;">초기화</button>
  </form>
  <section class="sheet" id="searchResultsBox" style="display:none;"></section>
  <div id="tabContent"><div class="loading-box"><span class="spinner"></span>상황실 데이터를 불러오는 중입니다…</div></div>
</main>

<nav class="tabs-bottom" id="bottomTabs" aria-label="모바일 하단 메뉴">
  <button type="button" data-tab="overview" class="active">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>
    <span>상황판</span>
  </button>
  <button type="button" data-tab="case">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M4 6h16M4 12h10M4 18h14"/></svg>
    <span>사안</span>
  </button>
  <button type="button" data-tab="standards">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M4 5h6a2 2 0 0 1 2 2v12a2 2 0 0 0-2-2H4zM20 5h-6a2 2 0 0 0-2 2v12a2 2 0 0 1 2-2h6z"/></svg>
    <span>현행기준</span>
  </button>
  <button type="button" data-tab="brief">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M6 3h9l5 5v13H6z"/><path d="M14 3v6h6M9 13h6M9 17h6"/></svg>
    <span>브리프</span>
  </button>
</nav>

<div class="drawer-backdrop hidden" id="drawerBackdrop"></div>
<aside class="drawer hidden" id="docDrawer" role="dialog" aria-modal="true" aria-labelledby="drawerTitle">
  <div class="drawer-head">
    <div class="drawer-head-main"><h3 id="drawerTitle">문서 원문</h3></div>
    <button class="btn sm subtle" id="drawerModeBtn" type="button">원문 MD</button>
    <button class="btn sm" id="drawerClose" type="button">닫기</button>
  </div>
  <div class="drawer-meta" id="drawerMeta"></div>
  <div class="drawer-body" id="drawerBody"></div>
</aside>

<div class="modal-backdrop hidden" id="modalBackdrop"></div>
<div class="modal-card hidden" id="localModal" role="dialog" aria-modal="true" aria-labelledby="modalTitle">
  <div class="drawer-head">
    <div class="drawer-head-main"><h3 id="modalTitle">관리</h3></div>
    <button class="btn sm" id="modalClose" type="button">닫기</button>
  </div>
  <div class="modal-body" id="modalBody"></div>
</div>

<div class="toast hidden" id="toast" role="status" aria-live="polite"></div>

<div class="auth-gate${isCloud ? '' : ' hidden'}" id="authGate" role="dialog" aria-modal="true" aria-labelledby="authTitle">
  <form class="auth-card" id="authForm">
    <span class="scope-pill">비공개 클라우드</span>
    <h2 id="authTitle">물류노조 집행부 의사결정 상황실</h2>
    <p>내부 교섭·법률 자료 보호를 위해 전용 패스코드로 잠겨 있습니다.</p>
    <input type="password" id="passcodeInput" autocomplete="current-password" placeholder="패스코드 입력" required>
    <button type="submit" class="btn primary" id="authSubmitBtn">잠금 해제</button>
    <div class="auth-err hidden" id="authError"></div>
  </form>
</div>

<script type="application/json" id="decisionLabels">${labelsJson}</script>
<script>${renderDecisionClientScript({ isCloud })}</script>
</body>
</html>
`;
}
