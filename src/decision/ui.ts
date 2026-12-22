/**
 * Self-contained zero-CDN HTML/CSS/JS UI for the local Decision Support Workbench.
 * Visual system faithfully implements DESIGN.md ("Broadsheet & Ledger"):
 * - Warm newsprint canvas (#F6F3EC / #FDFCF9 / #EDE8DE) + Night-shift navy dark mode (#0C0E17 / #141826)
 * - Light/Dark toggle persisted via localStorage (data-theme="light|dark")
 * - 100% Korean localized labels (zero raw internal enum strings in UI)
 * - Mobile-first responsive layout (sticky bottom tab bar <= 680px, table-to-card stacks,
 *   zero horizontal overflow, 16px mobile inputs, >= 40px touch targets)
 * - Split SVG knowledge graph + Node Inspector, enriched letter chains, Markdown document reader,
 *   and formatted HTML brief preview.
 */

export function renderDecisionWorkbenchHtml(options?: {
  mode?: 'local' | 'cloud';
}): string {
  const isCloud = options?.mode === 'cloud';
  const scopeBadgeText = isCloud ? '비공개 클라우드' : '로컬 전용';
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
<style>
  :root {
    --canvas: #F6F3EC;
    --sheet: #FDFCF9;
    --well: #EDE8DE;
    --hover: #E4DDD0;
    --ink: #0B051A;
    --ink-2: #221F29;
    --muted: #5C5663;
    --rule: #D8D1C5;
    --rule-ui: #787166;
    --rule-strong: #0B051A;
    --header-bg: rgba(250, 248, 243, 0.96);

    --cobalt: #0F3899;
    --cobalt-ink: #FFFFFF;
    --cobalt-soft: #E4EAF8;
    --cobalt-soft-ink: #0B2870;

    --logistics: #405BA0;
    --logistics-soft: #E6EBF7;
    --logistics-soft-ink: #233A75;

    --crimson: #B42318;
    --crimson-soft: #FCEAE8;

    --green: #1D6B39;
    --green-soft: #E4F2E8;

    --ochre: #94530A;
    --ochre-soft: #F9EFE0;

    --backdrop: rgba(11, 5, 26, 0.56);
    --shadow-drawer: -10px 0 32px rgba(11, 5, 26, 0.18);
    --font-sans: "Pretendard Variable","Pretendard","SUIT","Apple SD Gothic Neo","Malgun Gothic",system-ui,sans-serif;

    --text-heading: 1.08rem;
    --text-body: 0.95rem;
    --text-sm: 0.84rem;
    --text-table: 0.82rem;

    --r-sharp: 2px;
    --r-ctrl: 4px;
    --r-sheet: 6px;
  }

  :root[data-theme="dark"] {
    --canvas: #0C0E17;
    --sheet: #141826;
    --well: #1C2235;
    --hover: #252D45;
    --ink: #F5F3EE;
    --ink-2: #DDD9D0;
    --muted: #9E9A93;
    --rule: #2B334D;
    --rule-ui: #858D9F;
    --rule-strong: #E6E2D8;
    --header-bg: rgba(20, 24, 38, 0.96);

    --cobalt: #84A9FF;
    --cobalt-ink: #081126;
    --cobalt-soft: #1B294B;
    --cobalt-soft-ink: #DCE6FF;

    --logistics: #8CA5E8;
    --logistics-soft: #1D2744;
    --logistics-soft-ink: #D6E1FA;

    --crimson: #F78981;
    --crimson-soft: #3A1A1A;

    --green: #6ED390;
    --green-soft: #153020;

    --ochre: #F4B65E;
    --ochre-soft: #342411;

    --backdrop: rgba(0, 0, 0, 0.68);
    --shadow-drawer: -10px 0 36px rgba(0, 0, 0, 0.48);
  }

  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: var(--canvas);
    color: var(--ink-2);
    font-family: var(--font-sans);
    font-size: 16px;
    line-height: 1.52;
    word-break: keep-all;
    overflow-wrap: anywhere;
    font-variant-numeric: tabular-nums lining-nums;
    -webkit-text-size-adjust: 100%;
  }
  body { overflow-x: hidden; }
  h1, h2, h3, h4, p, ul, ol { margin: 0; }
  button, input, select, textarea { font: inherit; color: inherit; }
  button { cursor: pointer; }
  code { background: var(--well); padding: 1px 5px; border-radius: var(--r-sharp); font-size: 0.85em; }
  mark { background: var(--ochre-soft); color: var(--ink); font-weight: 700; padding: 0 2px; border-radius: 2px; }

  /* ── Header ── */
  header.topbar {
    position: sticky;
    top: 0;
    z-index: 25;
    background: var(--header-bg);
    backdrop-filter: blur(8px);
    border-top: 3px solid var(--rule-strong);
    border-bottom: 1px solid var(--rule);
  }
  .topbar-inner {
    max-width: 1200px;
    margin: 0 auto;
    padding: 10px clamp(0.85rem, 3vw, 1.75rem);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    flex: 1 1 auto;
  }
  .emblem { flex-shrink: 0; width: 32px; height: 32px; display: block; }
  .brand-text { min-width: 0; }
  .brand h1 {
    font-size: 1.08rem;
    font-weight: 800;
    color: var(--ink);
    letter-spacing: -0.02em;
    line-height: 1.2;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .brand-sub {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 2px;
    font-size: 0.76rem;
    color: var(--muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .scope-pill {
    display: inline-flex;
    align-items: center;
    padding: 1px 6px;
    border-radius: var(--r-sharp);
    background: var(--green-soft);
    color: var(--green);
    font-weight: 700;
    font-size: 0.72rem;
    flex-shrink: 0;
  }
  .header-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  /* ── Buttons ── */
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    border: 1px solid var(--rule-ui);
    background: var(--sheet);
    color: var(--ink);
    padding: 6px 11px;
    min-height: 36px;
    border-radius: var(--r-ctrl);
    font-size: var(--text-sm);
    font-weight: 600;
    white-space: nowrap;
    transition: background 0.12s ease, border-color 0.12s ease;
  }
  .btn:hover:not(:disabled) { background: var(--well); border-color: var(--rule-strong); }
  .btn:disabled { opacity: 0.55; cursor: not-allowed; }
  .btn.primary { background: var(--cobalt); border-color: var(--cobalt); color: var(--cobalt-ink); }
  .btn.primary:hover:not(:disabled) { opacity: 0.92; background: var(--cobalt); }
  .btn.subtle { border-color: var(--rule); background: var(--canvas); color: var(--ink-2); }
  .btn.sm { padding: 4px 8px; min-height: 30px; font-size: 0.78rem; }
  .btn.icon-only { padding: 6px 9px; min-width: 36px; }
  .btn.active { background: var(--cobalt-soft); border-color: var(--cobalt); color: var(--cobalt-soft-ink); }

  /* ── Desktop Top Tab Bar ── */
  nav.tabs-top {
    background: var(--sheet);
    border-bottom: 2px solid var(--rule-strong);
  }
  .tabs-top-inner {
    max-width: 1200px;
    margin: 0 auto;
    padding: 0 clamp(0.85rem, 3vw, 1.75rem);
    display: flex;
    gap: 2px;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .tabs-top-inner::-webkit-scrollbar { display: none; }
  .tabs-top button {
    border: none;
    background: transparent;
    padding: 11px 14px 9px;
    min-height: 44px;
    font-size: 0.88rem;
    font-weight: 700;
    color: var(--muted);
    border-bottom: 3px solid transparent;
    white-space: nowrap;
    transition: color 0.12s ease, border-color 0.12s ease;
  }
  .tabs-top button:hover { color: var(--ink); }
  .tabs-top button.active { color: var(--cobalt); border-bottom-color: var(--cobalt); }

  /* ── Mobile Sticky Bottom Tab Bar ── */
  nav.tabs-bottom {
    display: none;
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 30;
    background: var(--header-bg);
    backdrop-filter: blur(10px);
    border-top: 2px solid var(--rule-strong);
    padding: 4px 2px calc(4px + env(safe-area-inset-bottom, 0px));
    grid-template-columns: repeat(6, minmax(0, 1fr));
  }
  nav.tabs-bottom button {
    border: none;
    background: transparent;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    padding: 4px 2px;
    min-height: 46px;
    font-size: 0.68rem;
    font-weight: 700;
    color: var(--muted);
    border-radius: var(--r-ctrl);
  }
  nav.tabs-bottom button svg { width: 19px; height: 19px; stroke-width: 1.9; }
  nav.tabs-bottom button.active { color: var(--cobalt); background: var(--cobalt-soft); }

  /* ── Main Container ── */
  .container {
    max-width: 1200px;
    margin: 0 auto;
    padding: 16px clamp(0.85rem, 3vw, 1.75rem) 48px;
  }

  /* ── Global Search ── */
  .search-shell {
    background: var(--sheet);
    border: 1px solid var(--rule);
    border-top: 2px solid var(--rule-strong);
    padding: 10px 12px;
    margin-bottom: 16px;
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
  }
  .search-shell input[type="search"] {
    flex: 1 1 240px;
    min-width: 0;
    padding: 8px 11px;
    min-height: 38px;
    border: 1px solid var(--rule);
    border-radius: var(--r-ctrl);
    background: var(--canvas);
    font-size: 0.92rem;
  }
  .search-shell input[type="search"]:focus,
  .ctrl:focus {
    outline: 2px solid var(--cobalt);
    outline-offset: 1px;
    border-color: var(--cobalt);
  }
  .search-shell select {
    padding: 7px 10px;
    min-height: 38px;
    border: 1px solid var(--rule);
    border-radius: var(--r-ctrl);
    background: var(--canvas);
    font-size: var(--text-sm);
    max-width: 220px;
  }

  /* ── KPI Strip (DESIGN.md: 1px ledger grid + 3px top rule) ── */
  .kpi-strip {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 1px;
    background: var(--rule);
    border: 1px solid var(--rule);
    margin-bottom: 18px;
  }
  .kpi {
    background: var(--sheet);
    border-top: 3px solid var(--cobalt);
    padding: 13px 15px;
    min-width: 0;
  }
  .kpi.crimson { border-top-color: var(--crimson); }
  .kpi.green { border-top-color: var(--green); }
  .kpi.ochre { border-top-color: var(--ochre); }
  .kpi .lbl { font-size: var(--text-sm); font-weight: 700; color: var(--muted); }
  .kpi .val { font-size: 1.5rem; font-weight: 800; color: var(--ink); margin-top: 3px; line-height: 1.15; }
  .kpi .sub { font-size: 0.78rem; color: var(--muted); margin-top: 4px; }

  /* ── Sheets & Grids ── */
  section.sheet {
    background: var(--sheet);
    border: 1px solid var(--rule);
    border-top: 2px solid var(--rule-strong);
    padding: 16px 18px;
    margin-bottom: 16px;
    min-width: 0;
  }
  .sheet-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    margin-bottom: 12px;
    padding-bottom: 8px;
    border-bottom: 1px solid var(--rule);
  }
  .sheet-head h2 { font-size: var(--text-heading); font-weight: 800; color: var(--ink); }
  .sheet-sub { font-size: 0.82rem; color: var(--muted); }

  .grid-2 {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 14px;
  }
  .grid-cases {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
  }

  /* ── Case Pills ── */
  .pill-row {
    display: flex;
    gap: 6px;
    overflow-x: auto;
    padding-bottom: 4px;
    margin-bottom: 14px;
    scrollbar-width: none;
  }
  .pill-row::-webkit-scrollbar { display: none; }
  .pill {
    border: 1px solid var(--rule);
    background: var(--sheet);
    color: var(--ink-2);
    padding: 7px 13px;
    min-height: 36px;
    border-radius: var(--r-ctrl);
    font-size: 0.86rem;
    font-weight: 700;
    white-space: nowrap;
    flex-shrink: 0;
  }
  .pill:hover { background: var(--well); }
  .pill.active {
    background: var(--cobalt);
    border-color: var(--cobalt);
    color: var(--cobalt-ink);
  }

  /* ── Case Cards ── */
  .case-card {
    background: var(--canvas);
    border: 1px solid var(--rule);
    border-top: 3px solid var(--logistics);
    padding: 14px 15px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    cursor: pointer;
    min-width: 0;
    transition: background 0.12s ease, border-top-color 0.12s ease;
  }
  .case-card:hover { background: var(--hover); border-top-color: var(--cobalt); }
  .case-card.alert { border-top-color: var(--crimson); }
  .case-card-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; }
  .case-card h3 { font-size: 0.98rem; font-weight: 800; color: var(--ink); line-height: 1.32; }
  .case-card p { font-size: var(--text-sm); color: var(--muted); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .case-metrics { display: flex; flex-wrap: wrap; gap: 5px; margin-top: auto; }

  /* ── Case Hero Banner (Tab 2) ── */
  .case-hero {
    background: var(--sheet);
    border: 1px solid var(--rule);
    border-top: 3px solid var(--cobalt);
    padding: 16px 18px;
    margin-bottom: 16px;
  }
  .case-hero h2 { font-size: 1.18rem; font-weight: 800; color: var(--ink); margin: 8px 0 6px; }
  .case-hero p { font-size: var(--text-body); color: var(--ink-2); }
  .case-hero-actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 12px; }

  /* ── Semantic Tags (Soft tinted + Text Label) ── */
  .tag {
    display: inline-flex;
    align-items: center;
    padding: 2px 7px;
    font-size: 0.75rem;
    font-weight: 700;
    border-radius: var(--r-sharp);
    background: var(--well);
    color: var(--ink-2);
    border: 1px solid transparent;
    white-space: nowrap;
  }
  .tag.cobalt { background: var(--cobalt-soft); color: var(--cobalt-soft-ink); }
  .tag.crimson { background: var(--crimson-soft); color: var(--crimson); }
  .tag.green { background: var(--green-soft); color: var(--green); }
  .tag.ochre { background: var(--ochre-soft); color: var(--ochre); }
  .tag.logistics { background: var(--logistics-soft); color: var(--logistics-soft-ink); }

  /* ── Filter Bar & Sub-tabs ── */
  .seg-tabs {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
    margin-bottom: 14px;
  }
  .seg-tabs button {
    border: 1px solid var(--rule);
    background: var(--canvas);
    color: var(--ink-2);
    padding: 7px 13px;
    min-height: 36px;
    border-radius: var(--r-ctrl);
    font-size: var(--text-sm);
    font-weight: 700;
  }
  .seg-tabs button.active {
    background: var(--cobalt);
    border-color: var(--cobalt);
    color: var(--cobalt-ink);
  }
  .filter-bar {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    align-items: center;
    margin-bottom: 12px;
  }
  .ctrl {
    padding: 7px 10px;
    min-height: 36px;
    border: 1px solid var(--rule);
    border-radius: var(--r-ctrl);
    background: var(--canvas);
    font-size: var(--text-sm);
    min-width: 0;
  }
  .filter-bar input[type="text"],
  .filter-bar input[type="search"] { flex: 1 1 200px; }
  .check-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    min-height: 36px;
    border: 1px solid var(--rule);
    border-radius: var(--r-ctrl);
    background: var(--canvas);
    font-size: var(--text-sm);
    font-weight: 600;
    cursor: pointer;
    user-select: none;
  }
  .quick-chips { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 12px; }
  .chip {
    border: 1px solid var(--rule);
    background: var(--sheet);
    color: var(--muted);
    padding: 3px 9px;
    min-height: 28px;
    border-radius: var(--r-sharp);
    font-size: 0.78rem;
    font-weight: 700;
  }
  .chip:hover { background: var(--well); color: var(--ink); }

  /* ── Responsive Ledger Table -> Cards on Mobile ── */
  .table-wrap { border: 1px solid var(--rule); overflow-x: auto; }
  table.ledger { width: 100%; border-collapse: collapse; font-size: var(--text-table); }
  table.ledger thead th {
    background: var(--well);
    color: var(--ink);
    font-weight: 800;
    text-align: left;
    padding: 9px 11px;
    border-bottom: 2px solid var(--rule-strong);
    border-right: 1px solid var(--rule);
    white-space: nowrap;
  }
  table.ledger td {
    padding: 10px 11px;
    border-bottom: 1px solid var(--rule);
    border-right: 1px solid var(--rule);
    vertical-align: top;
  }
  table.ledger tbody tr:hover { background: var(--canvas); }
  table.ledger td.num { text-align: right; white-space: nowrap; }
  table.ledger tr.expandable { cursor: pointer; }
  .article-full {
    margin-top: 8px;
    padding: 10px 12px;
    background: var(--canvas);
    border-left: 3px solid var(--cobalt);
    white-space: pre-wrap;
    font-size: 0.84rem;
    line-height: 1.58;
  }

  /* ── List Items ── */
  .row-item {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 12px;
    padding: 11px 0;
    border-bottom: 1px solid var(--rule);
  }
  .row-item:last-child { border-bottom: none; }
  .row-main { min-width: 0; flex: 1 1 auto; }
  .row-title { font-weight: 700; color: var(--ink); font-size: 0.92rem; line-height: 1.38; margin-top: 4px; }
  .row-meta { font-size: 0.8rem; color: var(--muted); margin-top: 3px; }
  .row-side { display: flex; gap: 6px; align-items: center; flex-shrink: 0; flex-wrap: wrap; }

  /* ── Letter Chain Visual Cards ── */
  .chain-card {
    background: var(--canvas);
    border: 1px solid var(--rule);
    border-left: 3px solid var(--cobalt);
    padding: 11px 13px;
    margin-bottom: 10px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .chain-step { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
  .chain-arrow { font-size: 0.78rem; font-weight: 700; color: var(--green); padding-left: 4px; }

  /* ── Graph Split Explorer ── */
  .graph-layout {
    display: grid;
    grid-template-columns: minmax(0, 1.85fr) minmax(260px, 1fr);
    gap: 14px;
    align-items: start;
  }
  .graph-stage {
    border: 1px solid var(--rule);
    background: var(--canvas);
    overflow: hidden;
  }
  .graph-stage svg { display: block; width: 100%; height: 500px; }
  .graph-inspector {
    border: 1px solid var(--rule);
    border-top: 3px solid var(--cobalt);
    background: var(--canvas);
    padding: 14px;
  }
  .graph-inspector h3 { font-size: 0.98rem; font-weight: 800; color: var(--ink); margin: 6px 0; }
  .neighbor-item {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    padding: 7px 0;
    border-bottom: 1px solid var(--rule);
    font-size: 0.83rem;
  }
  .neighbor-item:last-child { border-bottom: none; }
  .legend-row { display: flex; flex-wrap: wrap; gap: 10px; font-size: 0.76rem; color: var(--muted); margin-top: 8px; }
  .legend-dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 4px; vertical-align: -1px; }

  /* ── Brief Preview & Mode Buttons ── */
  .mode-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 8px;
    margin-bottom: 12px;
  }
  .mode-btn {
    border: 1px solid var(--rule);
    background: var(--canvas);
    padding: 10px 11px;
    text-align: left;
    border-radius: var(--r-ctrl);
  }
  .mode-btn strong { display: block; font-size: 0.88rem; color: var(--ink); }
  .mode-btn span { display: block; font-size: 0.75rem; color: var(--muted); margin-top: 2px; }
  .mode-btn.active { border-color: var(--cobalt); border-width: 2px; background: var(--cobalt-soft); }
  .brief-paper {
    background: var(--sheet);
    border: 1px solid var(--rule);
    border-top: 3px solid var(--rule-strong);
    padding: 20px 22px;
    max-height: 620px;
    overflow-y: auto;
  }
  .brief-raw {
    background: var(--canvas);
    border: 1px solid var(--rule);
    padding: 14px;
    white-space: pre-wrap;
    font-size: 0.86rem;
    max-height: 620px;
    overflow-y: auto;
  }

  /* ── Lightweight Markdown Reader ── */
  .md-view h1 { font-size: 1.25rem; font-weight: 800; color: var(--ink); margin: 0 0 10px; line-height: 1.3; }
  .md-view h2 { font-size: 1.04rem; font-weight: 800; color: var(--cobalt); margin: 18px 0 8px; padding-top: 8px; border-top: 1px solid var(--rule); }
  .md-view h3 { font-size: 0.96rem; font-weight: 800; color: var(--ink); margin: 14px 0 6px; }
  .md-view p { font-size: 0.9rem; margin: 6px 0; line-height: 1.62; }
  .md-view ul { margin: 6px 0 6px 18px; font-size: 0.9rem; }
  .md-view li { margin: 3px 0; line-height: 1.55; }
  .md-view blockquote { margin: 8px 0; padding: 8px 12px; border-left: 3px solid var(--logistics); background: var(--canvas); font-size: 0.88rem; }
  .md-view .page-sep {
    display: flex; align-items: center; gap: 10px; margin: 16px 0 10px;
    font-size: 0.76rem; font-weight: 700; color: var(--muted);
  }
  .md-view .page-sep::before, .md-view .page-sep::after { content: ""; flex: 1; height: 1px; background: var(--rule); }
  .md-view .md-table-wrap { overflow-x: auto; margin: 10px 0; border: 1px solid var(--rule); }
  .md-view table { width: 100%; border-collapse: collapse; font-size: 0.82rem; }
  .md-view th, .md-view td { border-bottom: 1px solid var(--rule); border-right: 1px solid var(--rule); padding: 6px 8px; text-align: left; vertical-align: top; }
  .md-view th { background: var(--well); font-weight: 800; }

  /* ── Drawer & Backdrop ── */
  .drawer-backdrop {
    position: fixed;
    inset: 0;
    background: var(--backdrop);
    z-index: 45;
  }
  .drawer-backdrop.hidden { display: none; }
  aside.drawer {
    position: fixed;
    top: 0;
    right: 0;
    width: min(640px, 100vw);
    height: 100dvh;
    background: var(--sheet);
    border-left: 3px solid var(--rule-strong);
    z-index: 50;
    display: flex;
    flex-direction: column;
    box-shadow: var(--shadow-drawer);
  }
  aside.drawer.hidden { display: none; }
  .drawer-head {
    padding: 13px 16px;
    border-bottom: 1px solid var(--rule);
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 10px;
  }
  .drawer-head-main { min-width: 0; flex: 1; }
  .drawer-head h3 { font-size: 1rem; font-weight: 800; color: var(--ink); line-height: 1.35; }
  .drawer-meta {
    padding: 10px 16px;
    background: var(--canvas);
    border-bottom: 1px solid var(--rule);
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    font-size: 0.78rem;
  }
  .drawer-body { padding: 16px 18px 36px; overflow-y: auto; flex: 1; }
  .drawer-raw { white-space: pre-wrap; font-size: 0.84rem; line-height: 1.55; }

  /* ── Forms ── */
  .form-grid {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    align-items: center;
    padding-top: 12px;
    margin-top: 8px;
    border-top: 1px dashed var(--rule);
  }
  .form-grid input[type="text"] { flex: 1 1 210px; }

  /* ── Loading / Empty / Toast ── */
  .empty-box { padding: 20px 14px; text-align: center; color: var(--muted); font-size: var(--text-sm); background: var(--canvas); border: 1px dashed var(--rule); }
  .loading-box { padding: 36px 16px; text-align: center; color: var(--muted); font-size: 0.92rem; }
  .spinner {
    display: inline-block; width: 16px; height: 16px; border: 2px solid var(--rule);
    border-top-color: var(--cobalt); border-radius: 50%; animation: spin 0.7s linear infinite;
    vertical-align: -3px; margin-right: 6px;
  }
  @keyframes spin { to { transform: rotate(360deg); } }
  .toast {
    position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%);
    background: var(--rule-strong); color: var(--canvas);
    padding: 10px 18px; font-size: 0.86rem; font-weight: 700;
    border-radius: var(--r-ctrl); z-index: 70; max-width: calc(100vw - 24px); text-align: center;
    box-shadow: 0 6px 20px rgba(0,0,0,0.22);
  }
  .toast.hidden { display: none; }
  .auth-gate {
    position: fixed; inset: 0; z-index: 100;
    background: var(--canvas);
    display: flex; align-items: center; justify-content: center;
    padding: 20px;
  }
  .auth-gate.hidden { display: none; }
  .auth-card {
    width: 100%; max-width: 400px;
    background: var(--sheet);
    border: 1px solid var(--rule);
    border-top: 4px solid var(--cobalt);
    padding: 26px 24px;
    box-shadow: 0 12px 36px rgba(11, 5, 26, 0.14);
  }
  .auth-card h2 { font-size: 1.2rem; font-weight: 800; color: var(--ink); margin: 10px 0 6px; }
  .auth-card p { font-size: var(--text-sm); color: var(--muted); margin-bottom: 16px; }
  .auth-card input[type="password"] {
    width: 100%; padding: 11px 12px; min-height: 44px; font-size: 16px;
    border: 1px solid var(--rule-ui); border-radius: var(--r-ctrl);
    background: var(--canvas); color: var(--ink); margin-bottom: 10px;
  }
  .auth-card .btn.primary { width: 100%; min-height: 44px; font-size: 0.95rem; }
  .auth-err {
    margin-top: 10px; padding: 8px 10px; font-size: var(--text-sm);
    background: var(--crimson-soft); color: var(--crimson);
    border-radius: var(--r-sharp); font-weight: 700;
  }
  .auth-err.hidden { display: none; }
  .muted { color: var(--muted); }
  .hide-sm { display: inline; }
  .show-sm { display: none; }

  /* ── Responsive Breakpoints (Tablet & Phone) ── */
  @media (max-width: 900px) {
    .graph-layout { grid-template-columns: 1fr; }
    .mode-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }

  @media (max-width: 760px) {
    .kpi-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .grid-2, .grid-cases { grid-template-columns: 1fr; }
    .search-shell select { max-width: none; flex: 1 1 140px; }
  }

  @media (max-width: 680px) {
    nav.tabs-top { display: none; }
    nav.tabs-bottom { display: grid; }
    .container { padding: 12px 12px calc(76px + env(safe-area-inset-bottom, 0px)); }
    .hide-sm { display: none; }
    .show-sm { display: inline; }
    .brand h1 { font-size: 0.98rem; }
    .btn { min-height: 40px; }
    .search-shell input[type="search"],
    .search-shell select,
    .ctrl { font-size: 16px; min-height: 40px; }
    section.sheet { padding: 13px 13px; }
    .kpi { padding: 11px 12px; }
    .kpi .val { font-size: 1.28rem; }
    .row-item { flex-direction: column; align-items: stretch; gap: 8px; }
    .row-side { justify-content: flex-start; }
    .chain-step { flex-direction: column; align-items: flex-start; gap: 4px; }
    .graph-stage svg { height: 340px; }
    .toast { bottom: calc(70px + env(safe-area-inset-bottom, 0px)); }

    /* Table -> Stacked Label/Value Cards (DESIGN.md < 620px pattern) */
    .table-wrap { border: none; overflow: visible; }
    table.ledger, table.ledger tbody, table.ledger tr, table.ledger td { display: block; width: 100%; }
    table.ledger thead { display: none; }
    table.ledger tr {
      background: var(--canvas);
      border: 1px solid var(--rule);
      border-top: 2px solid var(--rule-ui);
      margin-bottom: 10px;
      padding: 10px 12px;
    }
    table.ledger td {
      border: none;
      padding: 4px 0;
      text-align: left !important;
    }
    table.ledger td::before {
      content: attr(data-label);
      display: block;
      font-size: 0.72rem;
      font-weight: 800;
      color: var(--muted);
      margin-bottom: 2px;
    }
    table.ledger td:empty::before { display: none; }
  }

  @media (max-width: 340px) {
    .kpi-strip { grid-template-columns: 1fr; }
    .mode-grid { grid-template-columns: 1fr; }
  }

  @media print {
    :root, :root[data-theme="dark"] {
      --canvas: #FFFFFF; --sheet: #FFFFFF; --ink: #111111; --ink-2: #111111; --rule: #CCCCCC;
    }
    header.topbar, nav.tabs-top, nav.tabs-bottom, .search-shell, .filter-bar, .mode-grid, .pill-row, .drawer-backdrop, aside.drawer, .toast, .no-print { display: none !important; }
    .container { max-width: none; padding: 0; }
    section.sheet, .brief-paper { border: none; max-height: none; overflow: visible; padding: 0; }
  }
</style>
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
          <span id="syncInfo">데이터 연결 확인 중…</span>
        </div>
      </div>
    </div>
    <div class="header-actions">
      <button class="btn subtle icon-only" id="btnTheme" type="button" title="라이트/다크 테마 전환" aria-label="테마 전환">◐</button>
      ${isCloud
        ? '<button class="btn subtle" id="btnLogout" type="button" title="세션 잠금 및 로그아웃">잠금</button>'
        : `<button class="btn subtle" id="btnDistill" type="button" title="Google Drive Work 원본에서 work-md 볼트 비파괴 갱신">
        <span class="hide-sm">원본→MD 갱신</span><span class="show-sm">MD갱신</span>
      </button>
      <button class="btn primary" id="btnSync" type="button" title="work-md 볼트 및 포털 정본에서 지식그래프 재구축">
        <span class="hide-sm">그래프 동기화</span><span class="show-sm">동기화</span>
      </button>`}
    </div>
  </div>
</header>

<nav class="tabs-top" aria-label="주요 메뉴">
  <div class="tabs-top-inner" id="topTabs">
    <button type="button" data-tab="overview" class="active">1. 종합 상황판</button>
    <button type="button" data-tab="rebuttals">2. 사안·논증</button>
    <button type="button" data-tab="norms">3. 규범·협약·협의회</button>
    <button type="button" data-tab="graph">4. 지식그래프</button>
    <button type="button" data-tab="timeline">5. 타임라인·공문</button>
    <button type="button" data-tab="brief">6. 의사결정 브리프</button>
  </div>
</nav>

<main class="container">
  <form class="search-shell" id="globalSearchForm" role="search">
    <input type="search" id="globalQuery" placeholder="통합 검색: 호증, 판례, 조문(제38조), 핵심 수치, 공생협의체…">
    <select id="globalCaseFilter" aria-label="검색 사안 필터"><option value="">전체 사안</option></select>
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
  <button type="button" data-tab="rebuttals">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M4 6h16M4 12h10M4 18h14"/></svg>
    <span>논증</span>
  </button>
  <button type="button" data-tab="norms">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M4 5h6a2 2 0 0 1 2 2v12a2 2 0 0 0-2-2H4zM20 5h-6a2 2 0 0 0-2 2v12a2 2 0 0 1 2-2h6z"/></svg>
    <span>규범</span>
  </button>
  <button type="button" data-tab="graph">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><circle cx="6" cy="6" r="3"/><circle cx="18" cy="6" r="3"/><circle cx="12" cy="18" r="3"/><path d="M9 6h6M7.5 8.5l3 7M16.5 8.5l-3 7"/></svg>
    <span>그래프</span>
  </button>
  <button type="button" data-tab="timeline">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
    <span>연표</span>
  </button>
  <button type="button" data-tab="brief">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M6 3h9l5 5v13H6z"/><path d="M14 3v6h6M9 13h6M9 17h6"/></svg>
    <span>브리프</span>
  </button>
</nav>

<div class="drawer-backdrop hidden" id="drawerBackdrop"></div>
<aside class="drawer hidden" id="docDrawer" role="dialog" aria-modal="true" aria-labelledby="drawerTitle">
  <div class="drawer-head">
    <div class="drawer-head-main">
      <h3 id="drawerTitle">문서 원문</h3>
    </div>
    <button class="btn sm subtle" id="drawerModeBtn" type="button">원문 MD</button>
    <button class="btn sm" id="drawerClose" type="button">닫기</button>
  </div>
  <div class="drawer-meta" id="drawerMeta"></div>
  <div class="drawer-body" id="drawerBody"></div>
</aside>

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

<script>
var IS_CLOUD = ${isCloud ? 'true' : 'false'};
var state = {
  tab: 'overview',
  overview: null,
  selectedCase: 'case:원청교섭',
  caseData: null,
  normsSub: 'cba',
  graphSeed: 'case:원청교섭',
  graphHops: 2,
  graphFilter: '',
  graphSelectedNode: null,
  graphData: null,
  briefMode: 'negotiation',
  briefAgendaId: '',
  briefView: 'preview',
  lastBrief: null,
  drawerDoc: null,
  drawerRawMode: false,
  expandedNormId: null,
};

var CASE_STATUS_LABEL = {
  active: '진행 중',
  monitoring_compliance: '이행 점검',
  preparing: '준비 중',
  closed: '종결',
};
var CASE_STATUS_TONE = {
  active: 'cobalt',
  monitoring_compliance: 'ochre',
  preparing: 'logistics',
  closed: '',
};
var ACTION_STATUS_LABEL = {
  open: '미착수',
  waiting_reply: '회신 대기',
  in_progress: '진행 중',
  overdue: '기한 초과',
  completed: '완료',
};
var CLOCK_LABEL = {
  reply_wait: '회신 기한',
  wage_limitation_3y: '3년 소멸시효',
  fair_rep_3m: '공정대표 3개월',
  schedule: '일정 관리',
  general: '일반 점검',
};
var POLARITY_LABEL = {
  binding_ruling: '당해 확정(원용)',
  supporting: '참조 원용',
  distinguishing: '구별·반박 대상',
  rebutting: '탄핵 근거',
  neutral: '참조',
};
var POLARITY_TONE = {
  binding_ruling: 'green',
  supporting: 'cobalt',
  distinguishing: 'crimson',
  rebutting: 'crimson',
  neutral: '',
};
var DOC_ROLE_LABEL = {
  brief: '신청·의견서',
  opponent_brief: '상대방 의견서',
  exhibit: '호증(서증)',
  official_sent: '발신 공문',
  official_received: '수신 공문',
  ruling: '판정·판결서',
  mediation: '조정조서',
  strategy: '전략·정리 노트',
  demand_agenda: '교섭 요구안',
  cba: '단체협약',
  side_agreement: '별도합의·보충협약',
  wage_agreement: '임금협약',
  guideline: '고용노동부 지침',
  council_minutes: '노사협의회 회의록',
  op_minutes: '운영위 회의록',
  statement: '성명서',
  poster: '피켓·선전물',
  reference: '참고·붙임자료',
};
var NORM_TIER_LABEL = {
  statute: '법률',
  enforcement_decree: '시행령',
  admin_guideline: '정부 지침·매뉴얼',
  cba: '단체협약',
  side_agreement: '별도합의·보충협약',
  wage_agreement: '임금협약',
  work_rule: '취업규칙',
  union_bylaws: '조합규약',
};
var EXTRACT_LABEL = {
  paired_md: '기존 MD+원본 짝',
  standalone_md: '단독 MD',
  pdfjs_reflow: 'PDF 텍스트 추출',
  html_text: 'HTML 추출',
  hwp_prvtext: 'HWP 미리보기',
  stub_needs_summary: '요약 보강 권장',
  google_shortcut: '구글문서 바로가기',
};
var KIND_COLOR = {
  case: '#0F3899',
  document: '#405BA0',
  agenda: '#94530A',
  council_item: '#94530A',
  claim: '#B42318',
  evidence: '#1D6B39',
  norm: '#524C44',
  precedent: '#B42318',
  event: '#405BA0',
  action: '#94530A',
  actor: '#1D6B39',
  finance_tx: '#1D6B39',
};
var KIND_LABEL = {
  case: '쟁점 사안',
  document: '문서',
  agenda: '교섭 안건',
  council_item: '노사협의회',
  claim: '주장·반박',
  evidence: '호증',
  norm: '규범·조문',
  precedent: '판례·결정',
  event: '이벤트',
  action: '후속조치',
  actor: '주체·기관',
  finance_tx: '회계 집행',
};
var PREDICATE_LABEL = {
  BELONGS_TO_CASE: '소속 사안',
  ADDRESSES_CASE: '관련 사안',
  REBUTS: '반박',
  SUPPORTED_BY: '근거 지원',
  CONTRADICTED_BY: '모순 반증',
  CITES_NORM: '규범 인용',
  CITES_PRECEDENT: '판례 인용',
  SUBMITTED_AS_EXHIBIT: '호증 제출',
  DEFINED_IN_DOC: '수록 문서',
  AMENDS_NORM: '개정·보충',
  ESTABLISHES_TERM: '처우 조건',
  REFERS_TO_PRINCIPAL: '원청 협의 귀결',
  REPLIES_TO: '공문 회신',
  DERIVES_AGENDA: '파생 안건',
  TRIGGERS_ACTION: '후속 조치',
  LINKED_PORTAL_DOC: '포털 문서 연계',
  FUNDED_BY_TX: '재정 집행 연계',
  INVOLVES_ACTOR: '관련 주체',
};

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
function caseShortName(caseId) {
  return String(caseId || '').replace(/^case:/, '') || '공통';
}
function formatSnippet(snip) {
  return esc(snip).replace(/«/g, '<mark>').replace(/»/g, '</mark>');
}
function toast(msg) {
  var el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(function () { el.classList.add('hidden'); }, 2800);
}
function showAuthGate(message) {
  if (!IS_CLOUD) return;
  var gate = document.getElementById('authGate');
  var errEl = document.getElementById('authError');
  gate.classList.remove('hidden');
  if (message) {
    errEl.textContent = message;
    errEl.classList.remove('hidden');
  } else {
    errEl.textContent = '';
    errEl.classList.add('hidden');
  }
  setTimeout(function () {
    var inp = document.getElementById('passcodeInput');
    if (inp) inp.focus();
  }, 30);
}
function hideAuthGate() {
  var gate = document.getElementById('authGate');
  var errEl = document.getElementById('authError');
  gate.classList.add('hidden');
  errEl.textContent = '';
  errEl.classList.add('hidden');
}
async function api(url, opts) {
  var res = await fetch(url, opts);
  var data = await res.json().catch(function () { return {}; });
  if (res.status === 401 && IS_CLOUD && url.indexOf('/api/auth/') !== 0) {
    showAuthGate('세션이 만료되었습니다. 패스코드를 다시 입력하세요.');
    throw new Error(data.error || '인증이 필요합니다.');
  }
  if (!res.ok) throw new Error(data.error || ('요청 실패 (' + res.status + ')'));
  return data;
}
function setBusy(btn, busy, busyLabel, origHtml) {
  if (!btn) return;
  btn.disabled = busy;
  if (busy) btn.innerHTML = '<span class="spinner" style="margin-right:4px;"></span>' + esc(busyLabel);
  else btn.innerHTML = origHtml;
}

/* ── Theme Toggle ── */
function updateThemeButton() {
  var cur = document.documentElement.getAttribute('data-theme') || 'light';
  var btn = document.getElementById('btnTheme');
  btn.textContent = cur === 'dark' ? '☀' : '◐';
  btn.title = cur === 'dark' ? '라이트 테마로 전환' : '다크 테마로 전환';
}
updateThemeButton();
document.getElementById('btnTheme').addEventListener('click', function () {
  var cur = document.documentElement.getAttribute('data-theme') || 'light';
  var next = cur === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  try { localStorage.setItem('decision_theme', next); } catch (e) {}
  updateThemeButton();
});

/* ── Lightweight Safe Markdown Renderer ── */
function inlineMd(escapedLine) {
  return escapedLine
    .replace(/\\*\\*([^*]+)\\*\\*/g, '<strong>$1</strong>')
    .replace(/\\x60([^\\x60]+)\\x60/g, '<code>$1</code>');
}
function renderMarkdownSafe(md) {
  var lines = String(md || '').split(/\\r?\\n/);
  var out = [];
  var inList = false;
  var i = 0;
  function closeList() {
    if (inList) { out.push('</ul>'); inList = false; }
  }
  while (i < lines.length) {
    var raw = lines[i];
    var trim = raw.trim();
    var pageM = trim.match(/^<!--\\s*page:\\s*(\\d+)\\s*-->$/);
    if (pageM) {
      closeList();
      out.push('<div class="page-sep">' + pageM[1] + '면</div>');
      i += 1;
      continue;
    }
    if (!trim) {
      closeList();
      i += 1;
      continue;
    }
    if (trim.charAt(0) === '|' && i + 1 < lines.length && lines[i + 1].indexOf('---') >= 0 && lines[i + 1].trim().charAt(0) === '|') {
      closeList();
      var headerCells = trim.replace(/^\\||\\|$/g, '').split('|');
      var tbl = ['<div class="md-table-wrap"><table><thead><tr>'];
      for (var hc = 0; hc < headerCells.length; hc += 1) {
        tbl.push('<th>' + inlineMd(esc(headerCells[hc].trim())) + '</th>');
      }
      tbl.push('</tr></thead><tbody>');
      i += 2;
      while (i < lines.length && lines[i].trim().charAt(0) === '|') {
        var rCells = lines[i].trim().replace(/^\\||\\|$/g, '').split('|');
        tbl.push('<tr>');
        for (var rc = 0; rc < rCells.length; rc += 1) {
          var cellTxt = rCells[rc].trim().replace(/<br\\s*\\/?>/gi, '\\n');
          tbl.push('<td>' + inlineMd(esc(cellTxt)).replace(/\\n/g, '<br>') + '</td>');
        }
        tbl.push('</tr>');
        i += 1;
      }
      tbl.push('</tbody></table></div>');
      out.push(tbl.join(''));
      continue;
    }
    if (/^###\\s+/.test(trim)) { closeList(); out.push('<h3>' + inlineMd(esc(trim.replace(/^###\\s+/, ''))) + '</h3>'); i += 1; continue; }
    if (/^##\\s+/.test(trim)) { closeList(); out.push('<h2>' + inlineMd(esc(trim.replace(/^##\\s+/, ''))) + '</h2>'); i += 1; continue; }
    if (/^#\\s+/.test(trim)) { closeList(); out.push('<h1>' + inlineMd(esc(trim.replace(/^#\\s+/, ''))) + '</h1>'); i += 1; continue; }
    if (/^>\\s?/.test(trim)) { closeList(); out.push('<blockquote>' + inlineMd(esc(trim.replace(/^>\\s?/, ''))) + '</blockquote>'); i += 1; continue; }
    if (/^[-*]\\s+/.test(trim)) {
      if (!inList) { out.push('<ul>'); inList = true; }
      out.push('<li>' + inlineMd(esc(trim.replace(/^[-*]\\s+/, ''))) + '</li>');
      i += 1;
      continue;
    }
    closeList();
    out.push('<p>' + inlineMd(esc(raw)) + '</p>');
    i += 1;
  }
  closeList();
  return '<div class="md-view">' + out.join('') + '</div>';
}

/* ── Document Reader Drawer ── */
function closeDocDrawer() {
  document.getElementById('docDrawer').classList.add('hidden');
  document.getElementById('drawerBackdrop').classList.add('hidden');
}
function renderDrawerContent() {
  var doc = state.drawerDoc;
  if (!doc) return;
  var fm = doc.frontmatter;
  var metaParts = [];
  metaParts.push('<span class="tag cobalt">' + esc(DOC_ROLE_LABEL[fm.docRole] || fm.docRole) + '</span>');
  metaParts.push('<span class="tag">' + esc(fm.issuedOn || '날짜 미상') + '</span>');
  metaParts.push('<span class="tag green">' + esc(EXTRACT_LABEL[fm.extractMethod] || fm.extractMethod) + '</span>');
  metaParts.push('<span class="tag">' + (fm.reviewStatus === 'curated' ? '수기 확정' : '자동 추출') + '</span>');
  if (fm.exhibitNo) metaParts.push('<span class="tag ochre">' + esc(fm.exhibitNo) + '</span>');
  document.getElementById('drawerMeta').innerHTML = metaParts.join('');

  var modeBtn = document.getElementById('drawerModeBtn');
  modeBtn.textContent = state.drawerRawMode ? '서식 보기' : '원문 MD';
  var bodyEl = document.getElementById('drawerBody');
  if (state.drawerRawMode) {
    var rawList = (fm.rawArtifacts || []).map(function (a) { return '- ' + a.path + (a.pages ? ' (' + a.pages + '면)' : ''); }).join('\\n');
    bodyEl.innerHTML = '<div class="drawer-raw">' + esc(
      '볼트 경로: ' + doc.relPath +
      (rawList ? '\\n연결 원본:\\n' + rawList : '') +
      '\\n\\n---\\n' + doc.body
    ) + '</div>';
  } else {
    var rawLinks = (fm.rawArtifacts || []).map(function (a) {
      return '<span class="tag">' + esc(a.path.split('/').pop()) + (a.pages ? ' · ' + a.pages + '면' : '') + '</span>';
    }).join(' ');
    bodyEl.innerHTML =
      (rawLinks ? '<div style="margin-bottom:12px;display:flex;flex-wrap:wrap;gap:4px;align-items:center;"><span class="muted" style="font-size:0.76rem;font-weight:700;">원본:</span> ' + rawLinks + '</div>' : '') +
      renderMarkdownSafe(doc.body);
  }
}
async function openDocDrawer(docId) {
  if (!docId || docId.indexOf('doc:portal:') === 0) {
    toast('포털 정본 문서는 _source/ 또는 공개 포털에서 확인하세요.');
    return;
  }
  state.drawerRawMode = false;
  state.drawerDoc = null;
  document.getElementById('drawerTitle').textContent = '문서 불러오는 중…';
  document.getElementById('drawerMeta').innerHTML = '';
  document.getElementById('drawerBody').innerHTML = '<div class="loading-box"><span class="spinner"></span>원문을 읽고 있습니다…</div>';
  document.getElementById('docDrawer').classList.remove('hidden');
  document.getElementById('drawerBackdrop').classList.remove('hidden');
  try {
    var doc = await api('/api/doc?id=' + encodeURIComponent(docId));
    state.drawerDoc = doc;
    document.getElementById('drawerTitle').textContent = doc.frontmatter.title;
    renderDrawerContent();
  } catch (err) {
    document.getElementById('drawerTitle').textContent = '조회 오류';
    document.getElementById('drawerBody').innerHTML = '<div class="empty-box">' + esc(err.message) + '</div>';
  }
}
document.getElementById('drawerClose').addEventListener('click', closeDocDrawer);
document.getElementById('drawerBackdrop').addEventListener('click', closeDocDrawer);
document.getElementById('drawerModeBtn').addEventListener('click', function () {
  state.drawerRawMode = !state.drawerRawMode;
  renderDrawerContent();
});
document.addEventListener('keydown', function (e) {
  if (e.key === 'Escape') {
    closeDocDrawer();
    document.getElementById('searchResultsBox').style.display = 'none';
  }
});

/* ── Shared Helpers ── */
function renderCasePills() {
  var cases = (state.overview && state.overview.cases) || [];
  return '<div class="pill-row" role="tablist" aria-label="사안 선택">' +
    cases.map(function (c) {
      var id = c.node.nodeId;
      var active = id === state.selectedCase ? ' active' : '';
      return '<button type="button" class="pill' + active + '" data-pick-case="' + esc(id) + '">' + esc(caseShortName(id)) + '</button>';
    }).join('') +
    '</div>';
}
function bindCasePills(container, onPick) {
  container.querySelectorAll('[data-pick-case]').forEach(function (btn) {
    btn.addEventListener('click', async function () {
      var cid = btn.getAttribute('data-pick-case');
      await loadCase(cid);
      onPick(cid);
    });
  });
}
function bindDocButtons(container) {
  container.querySelectorAll('[data-open-doc]').forEach(function (btn) {
    btn.addEventListener('click', function () { openDocDrawer(btn.getAttribute('data-open-doc')); });
  });
}

async function loadOverview() {
  state.overview = await api('/api/overview');
  var st = state.overview.syncStats;
  document.getElementById('syncInfo').textContent = st
    ? '문서 ' + st.docsCount + ' · 노드 ' + st.nodesCount.toLocaleString('ko-KR') + ' · 관계 ' + st.edgesCount.toLocaleString('ko-KR')
    : '미동기화';
  var sel = document.getElementById('globalCaseFilter');
  var prev = sel.value;
  sel.innerHTML = '<option value="">전체 사안</option>' +
    state.overview.cases.map(function (c) {
      return '<option value="' + esc(c.node.nodeId) + '">' + esc(caseShortName(c.node.nodeId)) + '</option>';
    }).join('');
  sel.value = prev;
  if (!state.overview.cases.some(function (c) { return c.node.nodeId === state.selectedCase; }) && state.overview.cases[0]) {
    state.selectedCase = state.overview.cases[0].node.nodeId;
    state.graphSeed = state.selectedCase;
  }
}
async function loadCase(caseId) {
  state.selectedCase = caseId;
  state.caseData = await api('/api/cases/' + encodeURIComponent(caseId));
}

/* ── Tab 1: 종합 상황판 ── */
function renderOverview() {
  var ov = state.overview;
  var nc = ov.nodeCounts || {};
  var q = ov.opCommitteeQuorum;
  var unanswered = (ov.alerts && ov.alerts.unansweredLetters) || [];
  var urgentActions = ((ov.alerts && ov.alerts.actions) || []).filter(function (a) { return a.status !== 'completed'; });

  var html =
    '<div class="kpi-strip">' +
      '<div class="kpi"><div class="lbl">핵심 쟁점 사안</div><div class="val">' + ov.cases.length + '건</div><div class="sub">규범 ' + (nc.norm || 0) + ' · 노사협의회 ' + (nc.council_item || 0) + '</div></div>' +
      '<div class="kpi crimson"><div class="lbl">미회신 발신 공문</div><div class="val">' + unanswered.length + '건</div><div class="sub">7일+ 주의 · 14일+ 지연</div></div>' +
      '<div class="kpi ochre"><div class="lbl">진행 중 후속조치</div><div class="val">' + urgentActions.length + '건</div><div class="sub">소멸시효 · 기한 점검</div></div>' +
      '<div class="kpi green"><div class="lbl">교섭·투쟁·권익비</div><div class="val">' + Math.round(ov.totalFinanceKrw / 10000).toLocaleString('ko-KR') + '만원</div><div class="sub">' + (q ? '운영위 정족수 ' + q.quorumRequired + '/' + q.votingCount + '명 (배석 ' + q.observerCount + ')' : 'union.db 미연결') + '</div></div>' +
    '</div>' +

    '<section class="sheet">' +
      '<div class="sheet-head"><h2>핵심 쟁점 사안 현황</h2><span class="sheet-sub">카드를 누르면 논증·판례·호증 화면으로 이동합니다</span></div>' +
      '<div class="grid-cases">' +
        ov.cases.map(function (c) {
          var st = String(c.node.props.status || '');
          var stLabel = CASE_STATUS_LABEL[st] || st;
          var stTone = CASE_STATUS_TONE[st] || '';
          var hasAlert = unanswered.some(function (u) { return u.caseId === c.node.nodeId; });
          return '<div class="case-card' + (hasAlert ? ' alert' : '') + '" data-open-case="' + esc(c.node.nodeId) + '">' +
            '<div class="case-card-top"><h3>' + esc(c.node.label) + '</h3><span class="tag ' + stTone + '">' + esc(stLabel) + '</span></div>' +
            '<p>' + esc(c.node.summary) + '</p>' +
            '<div class="case-metrics">' +
              '<span class="tag logistics">' + esc(c.node.props.forum || '') + '</span>' +
              '<span class="tag">문서 ' + c.docCount + '</span>' +
              (c.rebuttalCount ? '<span class="tag crimson">반박 ' + c.rebuttalCount + '</span>' : '') +
              (c.exhibitCount ? '<span class="tag green">호증 ' + c.exhibitCount + '</span>' : '') +
              (c.councilCount ? '<span class="tag ochre">협의회 ' + c.councilCount + '</span>' : '') +
              (c.financeTotalKrw > 0 ? '<span class="tag green">' + c.financeTotalKrw.toLocaleString('ko-KR') + '원</span>' : '') +
            '</div>' +
          '</div>';
        }).join('') +
      '</div>' +
    '</section>' +

    '<div class="grid-2">' +
      '<section class="sheet">' +
        '<div class="sheet-head"><h2>미회신 발신 공문</h2><span class="tag crimson">' + unanswered.length + '건 대기</span></div>' +
        (unanswered.length === 0 ? '<div class="empty-box">현재 미회신 발신 공문이 없습니다.</div>' : unanswered.map(function (u) {
          var tone = u.severity === 'overdue' ? 'crimson' : u.severity === 'warning' ? 'ochre' : '';
          return '<div class="row-item">' +
            '<div class="row-main">' +
              '<div><span class="tag ' + tone + '">' + u.elapsedDays + '일 경과</span> <span class="tag">' + esc(caseShortName(u.caseId)) + '</span></div>' +
              '<div class="row-title">' + esc(u.title) + '</div>' +
              '<div class="row-meta">발신일 ' + esc(u.issuedOn) + '</div>' +
            '</div>' +
            '<div class="row-side"><button type="button" class="btn sm" data-open-doc="' + esc(u.docId) + '">원문</button></div>' +
          '</div>';
        }).join('')) +
      '</section>' +

      '<section class="sheet">' +
        '<div class="sheet-head"><h2>핵심 후속조치·기한</h2><span class="tag ochre">' + urgentActions.length + '건 진행</span></div>' +
        (urgentActions.length === 0 ? '<div class="empty-box">등록된 미완료 후속조치가 없습니다.</div>' : urgentActions.map(function (a) {
          var tone = a.severity === 'overdue' ? 'crimson' : a.severity === 'due_soon' ? 'ochre' : 'cobalt';
          return '<div class="row-item">' +
            '<div class="row-main">' +
              '<div><span class="tag ' + tone + '">' + esc(ACTION_STATUS_LABEL[a.status] || a.status) + '</span> <span class="tag">' + esc(CLOCK_LABEL[a.clockKind] || a.clockKind) + '</span> <span class="tag">' + esc(caseShortName(a.caseId)) + '</span></div>' +
              '<div class="row-title">' + esc(a.title) + '</div>' +
              '<div class="row-meta">' + esc(a.dueDate ? '기한 ' + a.dueDate : '기한 미지정') + (a.ownerRole ? ' · 담당: ' + esc(a.ownerRole) : '') + '</div>' +
            '</div>' +
            '<div class="row-side"><button type="button" class="btn sm subtle" data-jump-timeline="' + esc(a.caseId || '') + '">관리</button></div>' +
          '</div>';
        }).join('')) +
      '</section>' +
    '</div>';

  var box = document.getElementById('tabContent');
  box.innerHTML = html;
  box.querySelectorAll('[data-open-case]').forEach(function (el) {
    el.addEventListener('click', async function () {
      await loadCase(el.getAttribute('data-open-case'));
      switchTab('rebuttals');
    });
  });
  box.querySelectorAll('[data-jump-timeline]').forEach(function (el) {
    el.addEventListener('click', async function () {
      var cid = el.getAttribute('data-jump-timeline');
      if (cid) await loadCase(cid);
      switchTab('timeline');
    });
  });
  bindDocButtons(box);
}

/* ── Tab 2: 사안·논증 ── */
async function renderRebuttals() {
  if (!state.caseData || state.caseData.caseNode.nodeId !== state.selectedCase) {
    document.getElementById('tabContent').innerHTML = '<div class="loading-box"><span class="spinner"></span>사안 자료를 불러오는 중…</div>';
    await loadCase(state.selectedCase);
  }
  var cd = state.caseData;
  var cn = cd.caseNode;
  var st = String(cn.props.status || '');
  var caseNums = Array.isArray(cn.props.caseNumbers) ? cn.props.caseNumbers : [];

  var html = renderCasePills() +
    '<div class="case-hero">' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap;">' +
        '<span class="tag ' + (CASE_STATUS_TONE[st] || '') + '">' + esc(CASE_STATUS_LABEL[st] || st) + '</span>' +
        '<span class="tag logistics">' + esc(cn.props.forum || '') + '</span>' +
        caseNums.map(function (num) { return '<span class="tag">' + esc(num) + '</span>'; }).join('') +
      '</div>' +
      '<h2>' + esc(cn.label) + '</h2>' +
      '<p>' + esc(cn.summary) + '</p>' +
      '<div class="case-hero-actions">' +
        '<button type="button" class="btn primary sm" id="heroBriefBtn">이 사안 브리프 생성</button>' +
        '<button type="button" class="btn sm" id="heroGraphBtn">연결망(그래프) 보기</button>' +
        '<button type="button" class="btn sm subtle" id="heroTimeBtn">연표·후속조치</button>' +
      '</div>' +
    '</div>' +

    '<section class="sheet">' +
      '<div class="sheet-head"><h2>주장·반박 대조표</h2><span class="sheet-sub">' + cd.rebuttals.length + '쌍</span></div>' +
      (cd.rebuttals.length === 0
        ? '<div class="empty-box">이 사안에는 아직 표 형식의 주장·반박 대조가 없습니다. 아래의 판례·안건·연관 노사협의회 자료를 확인하거나 <code>work-md</code> 전략 노트에 대조표를 보강하세요.</div>'
        : '<div class="table-wrap"><table class="ledger">' +
            '<thead><tr><th style="width:27%;">상대방 주장</th><th style="width:45%;">노조 반박 및 핵심 수치</th><th style="width:28%;">근거 호증·출처</th></tr></thead>' +
            '<tbody>' +
            cd.rebuttals.map(function (r) {
              return '<tr>' +
                '<td data-label="상대방 주장">' + esc(r.employerClaim.summary) + '</td>' +
                '<td data-label="노조 반박·핵심 수치"><div>' + esc(r.unionRebuttal.summary) + '</div>' +
                  (r.keyFigures.length ? '<div style="margin-top:6px;display:flex;gap:4px;flex-wrap:wrap;">' + r.keyFigures.map(function (f) { return '<span class="tag crimson">' + esc(f) + '</span>'; }).join('') + '</div>' : '') +
                '</td>' +
                '<td data-label="근거 호증·출처"><div>' + esc(r.sourceRef || '-') + '</div>' +
                  '<div style="margin-top:6px;display:flex;gap:4px;flex-wrap:wrap;">' +
                    (r.sourceDocId ? '<button type="button" class="btn sm" data-open-doc="' + esc(r.sourceDocId) + '">전략노트</button>' : '') +
                    r.linkedExhibits.map(function (ex) { return '<button type="button" class="btn sm" data-open-doc="' + esc(ex.props.docId || '') + '">' + esc(ex.props.exhibitNo || '호증') + '</button>'; }).join('') +
                  '</div>' +
                '</td>' +
              '</tr>';
            }).join('') +
            '</tbody></table></div>') +
    '</section>' +

    (cd.agendas.length > 0 ?
      '<section class="sheet"><div class="sheet-head"><h2>파생 교섭 안건</h2><span class="sheet-sub">' + cd.agendas.length + '건</span></div>' +
      cd.agendas.map(function (a) {
        return '<div class="row-item"><div class="row-main"><div class="row-title">' + esc(a.label) + '</div><div class="row-meta">' + esc(a.summary.slice(0, 220)) + '</div></div>' +
          '<div class="row-side"><button type="button" class="btn sm" data-open-doc="' + esc(a.props.docId || '') + '">요구안 원문</button></div></div>';
      }).join('') + '</section>' : '') +

    '<div class="grid-2">' +
      '<section class="sheet">' +
        '<div class="sheet-head"><h2>관련 판례·결정</h2><span class="sheet-sub">' + cd.precedents.length + '건</span></div>' +
        (cd.precedents.length === 0 ? '<div class="empty-box">연결된 판례·결정이 없습니다.</div>' : cd.precedents.map(function (p) {
          return '<div class="row-item"><div class="row-main">' +
            '<span class="tag ' + (POLARITY_TONE[p.polarity] || '') + '">' + esc(POLARITY_LABEL[p.polarity] || p.polarity) + '</span>' +
            '<div class="row-title">' + esc(p.node.label) + '</div>' +
            '<div class="row-meta">' + esc(p.node.summary) + '</div>' +
          '</div></div>';
        }).join('')) +
      '</section>' +

      '<section class="sheet">' +
        '<div class="sheet-head"><h2>제출 호증·근거 문서</h2><span class="sheet-sub">' + cd.exhibits.length + '건</span></div>' +
        (cd.exhibits.length === 0
          ? '<div class="empty-box">등록된 호증이 없습니다.</div>'
          : '<div style="display:flex;flex-wrap:wrap;gap:6px;">' +
            cd.exhibits.map(function (ex) {
              return '<button type="button" class="btn sm" data-open-doc="' + esc(ex.props.docId || '') + '">' + esc(ex.props.exhibitNo || ex.label.slice(0, 22)) + '</button>';
            }).join('') + '</div>') +
        (cd.councilItems.length > 0 ?
          '<div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--rule);">' +
          '<div style="font-size:0.86rem;font-weight:800;margin-bottom:6px;color:var(--ink);">연관 노사협의회 안건 (' + cd.councilItems.length + '건)</div>' +
          cd.councilItems.slice(0, 5).map(function (ci) {
            return '<div class="row-item"><div class="row-main"><div><span class="tag">' + esc(ci.props.meetingDate) + '</span> <span class="tag ' + (ci.props.refersToPrincipal ? 'crimson' : 'cobalt') + '">' + esc(ci.props.resolutionStatus) + '</span></div>' +
              '<div class="row-title">' + esc(ci.label) + '</div></div>' +
              '<div class="row-side"><button type="button" class="btn sm" data-open-doc="' + esc(ci.props.docId) + '">보기</button></div></div>';
          }).join('') + '</div>' : '') +
      '</section>' +
    '</div>';

  var box = document.getElementById('tabContent');
  box.innerHTML = html;
  bindCasePills(box, function () { renderRebuttals(); });
  bindDocButtons(box);
  document.getElementById('heroBriefBtn').addEventListener('click', function () { switchTab('brief'); });
  document.getElementById('heroGraphBtn').addEventListener('click', function () { state.graphSeed = state.selectedCase; switchTab('graph'); });
  document.getElementById('heroTimeBtn').addEventListener('click', function () { switchTab('timeline'); });
}

/* ── Tab 3: 규범·협약·노사협의회 ── */
async function renderNorms() {
  var box = document.getElementById('tabContent');
  box.innerHTML =
    '<section class="sheet">' +
      '<div class="sheet-head"><h2>규범·협약·노사협의회 탐색기</h2><span class="sheet-sub">단체협약 조문 · 6개년 처우 시계열 · 25회 노사협의회</span></div>' +
      '<div class="seg-tabs" id="normSubTabs">' +
        '<button type="button" data-sub="cba" class="' + (state.normsSub === 'cba' ? 'active' : '') + '">단체협약·규범 조문</button>' +
        '<button type="button" data-sub="terms" class="' + (state.normsSub === 'terms' ? 'active' : '') + '">고용형태별 처우 시계열</button>' +
        '<button type="button" data-sub="council" class="' + (state.normsSub === 'council' ? 'active' : '') + '">노사협의회 25회 추적</button>' +
      '</div>' +
      '<div id="normBody"><div class="loading-box"><span class="spinner"></span>불러오는 중…</div></div>' +
    '</section>';

  box.querySelectorAll('#normSubTabs button').forEach(function (btn) {
    btn.addEventListener('click', function () {
      state.normsSub = btn.getAttribute('data-sub');
      renderNorms();
    });
  });

  var body = document.getElementById('normBody');

  if (state.normsSub === 'cba') {
    body.innerHTML =
      '<form class="filter-bar" id="normForm">' +
        '<input type="search" class="ctrl" id="normQ" placeholder="조문·지침 검색 (예: 휴게시간, 병가, 연차, 사용자성)">' +
        '<select class="ctrl" id="normTier">' +
          '<option value="">전체 위계</option>' +
          '<option value="cba">단체협약</option>' +
          '<option value="union_bylaws">조합규약</option>' +
          '<option value="admin_guideline">고용노동부 지침</option>' +
          '<option value="statute">법률</option>' +
          '<option value="enforcement_decree">시행령</option>' +
        '</select>' +
        '<button type="submit" class="btn primary">조회</button>' +
      '</form>' +
      '<div class="quick-chips">' +
        ['휴게시간', '병가', '연차', '근로시간', '사용자성', '임금'].map(function (kw) {
          return '<button type="button" class="chip" data-norm-kw="' + kw + '">' + kw + '</button>';
        }).join('') +
      '</div>' +
      '<div id="normRes"></div>';

    var runNorm = async function () {
      var q = document.getElementById('normQ').value.trim();
      var tier = document.getElementById('normTier').value;
      var resEl = document.getElementById('normRes');
      resEl.innerHTML = '<div class="loading-box"><span class="spinner"></span>규범·지침 조회 중…</div>';
      var data = await api('/api/norms?q=' + encodeURIComponent(q) + '&tier=' + encodeURIComponent(tier));
      var gHtml = data.guidelines.length
        ? '<div style="margin-bottom:16px;"><div style="font-size:0.9rem;font-weight:800;margin-bottom:6px;">고용노동부 지침·매뉴얼 발췌 (' + data.guidelines.length + '건)</div>' +
            data.guidelines.map(function (g) {
              return '<div class="row-item"><div class="row-main">' +
                '<span class="tag cobalt">' + (g.pageNo ? g.pageNo + '면' : '본문') + '</span> ' +
                '<strong style="font-size:0.88rem;">' + esc(g.headingPath) + '</strong>' +
                '<div class="row-meta">' + formatSnippet(g.snippet) + '</div>' +
              '</div><div class="row-side"><button type="button" class="btn sm" data-open-doc="' + esc(g.docNodeId) + '">원문</button></div></div>';
            }).join('') + '</div>'
        : '';

      var aHtml = '<div style="font-size:0.9rem;font-weight:800;margin-bottom:8px;">규범·조문 목록 (' + data.articles.length + '건) <span class="muted" style="font-weight:500;font-size:0.8rem;">행을 누르면 전문이 펼쳐집니다</span></div>' +
        (data.articles.length === 0 ? '<div class="empty-box">조건에 맞는 조문이 없습니다.</div>' :
        '<div class="table-wrap"><table class="ledger">' +
          '<thead><tr><th style="width:26%;">조문·규범</th><th style="width:50%;">요약 및 별도합의 개정 이력</th><th style="width:24%;">인용 문서</th></tr></thead>' +
          '<tbody>' + data.articles.map(function (a) {
            var expanded = state.expandedNormId === a.node.nodeId;
            var fullText = String(a.node.props.articleText || '');
            var tierLabel = NORM_TIER_LABEL[a.node.props.tier] || a.node.props.tier || '';
            return '<tr class="expandable" data-norm-id="' + esc(a.node.nodeId) + '">' +
              '<td data-label="조문·규범"><span class="tag logistics" style="margin-bottom:4px;">' + esc(tierLabel) + '</span><div style="font-weight:800;color:var(--ink);">' + esc(a.node.label) + '</div></td>' +
              '<td data-label="요약·개정 이력"><div>' + esc(a.node.summary.slice(0, 200)) + '</div>' +
                (a.amendments.length ? '<div style="margin-top:6px;display:flex;flex-wrap:wrap;gap:4px;">' + a.amendments.map(function (m) { return '<span class="tag ochre">별도합의: ' + esc(m.label) + '</span>'; }).join('') + '</div>' : '') +
                (expanded && fullText ? '<div class="article-full">' + esc(fullText) + '</div>' : '') +
              '</td>' +
              '<td data-label="인용 문서"><div style="display:flex;flex-wrap:wrap;gap:4px;">' +
                (a.citedBy.slice(0, 6).map(function (c) { return '<button type="button" class="btn sm" data-open-doc="' + esc(c.docId) + '">' + esc(c.label.slice(0, 14)) + '</button>'; }).join('') || '<span class="muted">인용 없음</span>') +
              '</div></td>' +
            '</tr>';
          }).join('') + '</tbody></table></div>');

      resEl.innerHTML = gHtml + aHtml;
      bindDocButtons(resEl);
      resEl.querySelectorAll('[data-norm-id]').forEach(function (tr) {
        tr.addEventListener('click', function (ev) {
          if (ev.target.closest('button')) return;
          var nid = tr.getAttribute('data-norm-id');
          state.expandedNormId = state.expandedNormId === nid ? null : nid;
          runNorm();
        });
      });
    };

    document.getElementById('normForm').addEventListener('submit', function (e) { e.preventDefault(); runNorm(); });
    document.getElementById('normTier').addEventListener('change', runNorm);
    body.querySelectorAll('[data-norm-kw]').forEach(function (chip) {
      chip.addEventListener('click', function () {
        document.getElementById('normQ').value = chip.getAttribute('data-norm-kw');
        runNorm();
      });
    });
    await runNorm();
  } else if (state.normsSub === 'terms') {
    var data = await api('/api/council-terms');
    var m = data.treatmentMatrix;
    body.innerHTML =
      '<div class="filter-bar">' +
        '<select class="ctrl" id="termCat"><option value="">전체 처우 항목 (' + m.cells.length + '건)</option>' +
          m.categories.map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + '</option>'; }).join('') +
        '</select>' +
        '<select class="ctrl" id="termGroup"><option value="">전체 고용형태</option>' +
          m.groups.map(function (g) { return '<option value="' + esc(g) + '">' + esc(g) + '</option>'; }).join('') +
        '</select>' +
      '</div><div id="termTable"></div>';
    var drawTerms = function () {
      var cat = document.getElementById('termCat').value;
      var grp = document.getElementById('termGroup').value;
      var cells = m.cells.filter(function (c) {
        if (cat && c.termCategory !== cat) return false;
        if (grp && c.employmentGroup !== grp) return false;
        return true;
      });
      var target = document.getElementById('termTable');
      target.innerHTML = cells.length === 0
        ? '<div class="empty-box">조건에 맞는 처우 항목이 없습니다.</div>'
        : '<div class="table-wrap"><table class="ledger">' +
        '<thead><tr><th>연도</th><th>항목</th><th>고용형태</th><th>협정 발췌</th><th>원문</th></tr></thead>' +
        '<tbody>' + cells.map(function (c) {
          var metaTags = '';
          if (c.clauseRef) metaTags += '<span class="tag logistics">' + esc(c.clauseRef) + '</span> ';
          if (c.scopeNote) metaTags += '<span class="tag ochre">' + esc(c.scopeNote) + '</span>';
          return '<tr>' +
            '<td data-label="연도" class="num">' + esc(c.year) + '</td>' +
            '<td data-label="항목"><span class="tag cobalt">' + esc(c.termCategory) + '</span></td>' +
            '<td data-label="고용형태"><strong>' + esc(c.employmentGroup) + '</strong></td>' +
            '<td data-label="협정 발췌">' + (metaTags ? '<div style="margin-bottom:4px;display:flex;flex-wrap:wrap;gap:4px;">' + metaTags + '</div>' : '') + esc(c.excerpt) + '</td>' +
            '<td data-label="원문"><button type="button" class="btn sm" data-open-doc="' + esc(c.docId) + '">보기</button></td>' +
          '</tr>';
        }).join('') + '</tbody></table></div>';
      bindDocButtons(target);
    };
    document.getElementById('termCat').addEventListener('change', drawTerms);
    document.getElementById('termGroup').addEventListener('change', drawTerms);
    drawTerms();
  } else {
    body.innerHTML =
      '<form class="filter-bar" id="cForm">' +
        '<input type="search" class="ctrl" id="cQ" placeholder="안건·부서 검색 (예: 온열, 휴게, 기간제)">' +
        '<select class="ctrl" id="cStatus">' +
          '<option value="">전체 결과</option>' +
          '<option value="합의">합의</option>' +
          '<option value="추후 검토·협의">추후 검토·협의</option>' +
          '<option value="미시행 재상정">미시행 재상정</option>' +
          '<option value="유관기관·우본 협의">유관기관·우본 협의</option>' +
          '<option value="현행유지">현행유지</option>' +
        '</select>' +
        '<label class="check-pill"><input type="checkbox" id="cPrincipal"> 우본·공생협의체 연계만</label>' +
        '<button type="submit" class="btn primary">조회</button>' +
      '</form>' +
      '<div class="quick-chips">' +
        '<button type="button" class="chip" id="chipPrincipal">원청 개입 증거(우본·공생협의체)</button>' +
        '<button type="button" class="chip" id="chipPending">미시행 재상정</button>' +
        '<button type="button" class="chip" data-c-kw="온열">온열·냉방</button>' +
        '<button type="button" class="chip" data-c-kw="휴게">휴게공간</button>' +
        '<button type="button" class="chip" data-c-kw="기간제">기간제</button>' +
      '</div><div id="cTable"></div>';

    var runCouncil = async function () {
      var q = document.getElementById('cQ').value.trim();
      var st = document.getElementById('cStatus').value;
      var po = document.getElementById('cPrincipal').checked ? '1' : '0';
      var out = document.getElementById('cTable');
      out.innerHTML = '<div class="loading-box"><span class="spinner"></span>조회 중…</div>';
      var data = await api('/api/council-terms?q=' + encodeURIComponent(q) + '&status=' + encodeURIComponent(st) + '&principalOnly=' + po);
      out.innerHTML = '<div class="sheet-sub" style="margin-bottom:8px;">검색 결과 총 <strong>' + data.councilItems.length + '건</strong>' + (data.councilItems.length > 100 ? ' (최신 100건 표시)' : '') + '</div>' +
        (data.councilItems.length === 0 ? '<div class="empty-box">조건에 맞는 노사협의회 안건이 없습니다.</div>' :
        '<div class="table-wrap"><table class="ledger">' +
          '<thead><tr><th>일자</th><th>안건</th><th>결과 구분</th><th>합의 내용</th><th>원문</th></tr></thead>' +
          '<tbody>' + data.councilItems.slice(0, 100).map(function (ci) {
            var resTone = ci.props.refersToPrincipal ? 'crimson' : ci.props.resolutionStatus === '미시행 재상정' ? 'ochre' : ci.props.resolutionStatus === '합의' ? 'green' : 'cobalt';
            return '<tr>' +
              '<td data-label="일자" class="num">' + esc(ci.props.meetingDate) + '</td>' +
              '<td data-label="안건"><strong>' + esc(ci.label) + '</strong><div class="muted" style="font-size:0.76rem;">' + esc(ci.props.section) + (ci.props.department ? ' · ' + esc(ci.props.department) : '') + '</div></td>' +
              '<td data-label="결과 구분"><span class="tag ' + resTone + '">' + esc(ci.props.resolutionStatus) + '</span></td>' +
              '<td data-label="합의 내용">' + esc(String(ci.props.outcome || '').slice(0, 220)) + '</td>' +
              '<td data-label="원문"><button type="button" class="btn sm" data-open-doc="' + esc(ci.props.docId) + '">보기</button></td>' +
            '</tr>';
          }).join('') + '</tbody></table></div>');
      bindDocButtons(out);
    };

    document.getElementById('cForm').addEventListener('submit', function (e) { e.preventDefault(); runCouncil(); });
    document.getElementById('cStatus').addEventListener('change', runCouncil);
    document.getElementById('cPrincipal').addEventListener('change', runCouncil);
    document.getElementById('chipPrincipal').addEventListener('click', function () {
      document.getElementById('cPrincipal').checked = true;
      document.getElementById('cStatus').value = '';
      document.getElementById('cQ').value = '';
      runCouncil();
    });
    document.getElementById('chipPending').addEventListener('click', function () {
      document.getElementById('cPrincipal').checked = false;
      document.getElementById('cStatus').value = '미시행 재상정';
      document.getElementById('cQ').value = '';
      runCouncil();
    });
    body.querySelectorAll('[data-c-kw]').forEach(function (chip) {
      chip.addEventListener('click', function () {
        document.getElementById('cQ').value = chip.getAttribute('data-c-kw');
        runCouncil();
      });
    });
    await runCouncil();
  }
}

/* ── Tab 4: 지식그래프 탐색기 (Capped Non-overlapping SVG + Inspector) ── */
async function renderGraph() {
  var box = document.getElementById('tabContent');
  box.innerHTML = '<div class="loading-box"><span class="spinner"></span>지식그래프를 계산하는 중…</div>';
  var g = await api('/api/graph?seed=' + encodeURIComponent(state.graphSeed) + '&hops=' + state.graphHops);
  state.graphData = g;

  var seedNode = g.nodes.find(function (n) { return n.nodeId === state.graphSeed; }) || g.nodes[0] || null;
  var nodeById = new Map(g.nodes.map(function (n) { return [n.nodeId, n]; }));

  var filteredNodes = g.nodes.filter(function (n) {
    if (seedNode && n.nodeId === seedNode.nodeId) return true;
    return !state.graphFilter || n.kind === state.graphFilter;
  });
  // Cap SVG display at 24 highest-signal nodes (seed + neighbors sorted by degree) so labels never turn into spaghetti
  var deg = new Map();
  g.edges.forEach(function (e) {
    deg.set(e.srcId, (deg.get(e.srcId) || 0) + 1);
    deg.set(e.dstId, (deg.get(e.dstId) || 0) + 1);
  });
  var othersAll = filteredNodes
    .filter(function (n) { return !seedNode || n.nodeId !== seedNode.nodeId; })
    .sort(function (a, b) { return (deg.get(b.nodeId) || 0) - (deg.get(a.nodeId) || 0); });
  var visibleOthers = othersAll.slice(0, 22);
  var visibleSet = new Set(visibleOthers.map(function (n) { return n.nodeId; }));
  if (seedNode) visibleSet.add(seedNode.nodeId);

  var w = 820, h = 500, cx = w / 2, cy = h / 2;
  var pos = new Map();
  if (seedNode) pos.set(seedNode.nodeId, { x: cx, y: cy });
  var ring1 = visibleOthers.slice(0, 10);
  var ring2 = visibleOthers.slice(10);
  ring1.forEach(function (n, idx) {
    var angle = (idx / Math.max(1, ring1.length)) * Math.PI * 2 - Math.PI / 2;
    pos.set(n.nodeId, { x: cx + Math.cos(angle) * 200, y: cy + Math.sin(angle) * 125 });
  });
  ring2.forEach(function (n, idx) {
    var angle = (idx / Math.max(1, ring2.length)) * Math.PI * 2 - Math.PI / 2 + 0.25;
    pos.set(n.nodeId, { x: cx + Math.cos(angle) * 320, y: cy + Math.sin(angle) * 200 });
  });

  var inspected = (state.graphSelectedNode && nodeById.get(state.graphSelectedNode)) || seedNode;

  var edgeSvg = g.edges
    .filter(function (e) { return visibleSet.has(e.srcId) && visibleSet.has(e.dstId); })
    .map(function (e) {
      var a = pos.get(e.srcId), b = pos.get(e.dstId);
      if (!a || !b) return '';
      var isSel = inspected && (e.srcId === inspected.nodeId || e.dstId === inspected.nodeId);
      var stroke = (e.polarity === 'rebutting' || e.polarity === 'distinguishing') ? '#B42318' : (e.polarity === 'binding_ruling' || e.polarity === 'supporting') ? '#1D6B39' : '#787166';
      return '<line x1="' + a.x + '" y1="' + a.y + '" x2="' + b.x + '" y2="' + b.y + '" stroke="' + stroke + '" stroke-opacity="' + (isSel ? 0.9 : 0.32) + '" stroke-width="' + (isSel ? 2.2 : 1.2) + '" />';
    }).join('');

  var nodeSvg = Array.from(visibleSet).map(function (id) {
    var n = nodeById.get(id);
    var p = pos.get(id);
    if (!n || !p) return '';
    var isSeed = seedNode && id === seedNode.nodeId;
    var isSel = inspected && id === inspected.nodeId;
    var col = KIND_COLOR[n.kind] || '#0F3899';
    var shortLbl = n.label.length > 13 ? n.label.slice(0, 12) + '…' : n.label;
    return '<g class="gnode" data-nid="' + esc(id) + '" style="cursor:pointer;">' +
      '<circle cx="' + p.x + '" cy="' + p.y + '" r="' + (isSeed ? 17 : isSel ? 13 : 9) + '" fill="' + col + '" stroke="' + (isSel ? 'var(--ink)' : 'var(--sheet)') + '" stroke-width="' + (isSel ? 3 : 2) + '" />' +
      '<rect x="' + (p.x - Math.min(82, shortLbl.length * 5.6 + 8)) + '" y="' + (p.y + (isSeed ? 21 : 13)) + '" width="' + (Math.min(82, shortLbl.length * 5.6 + 8) * 2) + '" height="18" rx="3" fill="var(--sheet)" fill-opacity="0.9" stroke="var(--rule)" stroke-width="0.6" />' +
      '<text x="' + p.x + '" y="' + (p.y + (isSeed ? 34 : 26)) + '" text-anchor="middle" font-size="10.5" font-weight="' + (isSeed || isSel ? 800 : 600) + '" fill="var(--ink)">' + esc(shortLbl) + '</text>' +
    '</g>';
  }).join('');

  var neighbors = [];
  if (inspected) {
    g.edges.forEach(function (e) {
      if (e.srcId === inspected.nodeId || e.dstId === inspected.nodeId) {
        var otherId = e.srcId === inspected.nodeId ? e.dstId : e.srcId;
        var other = nodeById.get(otherId);
        if (other && (!state.graphFilter || other.kind === state.graphFilter)) {
          neighbors.push({ edge: e, node: other, dir: e.srcId === inspected.nodeId ? '→' : '←' });
        }
      }
    });
  }

  var presets = ((state.overview && state.overview.cases) || []).map(function (c) { return c.node.nodeId; });
  var kindOptions = ['', 'document', 'claim', 'evidence', 'norm', 'precedent', 'council_item', 'agenda', 'actor', 'finance_tx'];

  box.innerHTML =
    '<section class="sheet">' +
      '<div class="sheet-head"><h2>지식그래프 탐색기</h2><span class="sheet-sub">전체 ' + g.nodes.length + '노드 중 상위 ' + visibleSet.size + '노드 시각 표시</span></div>' +
      '<div class="pill-row">' +
        presets.map(function (pid) {
          return '<button type="button" class="pill' + (state.graphSeed === pid ? ' active' : '') + '" data-gpreset="' + esc(pid) + '">' + esc(caseShortName(pid)) + '</button>';
        }).join('') +
      '</div>' +
      '<div class="filter-bar">' +
        '<select class="ctrl" id="graphFilterSel">' +
          kindOptions.map(function (k) { return '<option value="' + k + '"' + (state.graphFilter === k ? ' selected' : '') + '>' + (k ? KIND_LABEL[k] : '모든 유형') + '</option>'; }).join('') +
        '</select>' +
        '<select class="ctrl" id="hopsSel">' +
          '<option value="1"' + (state.graphHops === 1 ? ' selected' : '') + '>1홉 (직접 연결)</option>' +
          '<option value="2"' + (state.graphHops === 2 ? ' selected' : '') + '>2홉 (확장 연결)</option>' +
        '</select>' +
        '<button type="button" class="btn sm subtle" id="btnResetGraph">중심 초기화</button>' +
      '</div>' +
      '<div class="graph-layout">' +
        '<div>' +
          '<div class="graph-stage"><svg viewBox="0 0 ' + w + ' ' + h + '">' + edgeSvg + nodeSvg + '</svg></div>' +
          '<div class="legend-row">' +
            '<span><i class="legend-dot" style="background:#0F3899;"></i>사안</span>' +
            '<span><i class="legend-dot" style="background:#405BA0;"></i>문서·연표</span>' +
            '<span><i class="legend-dot" style="background:#B42318;"></i>주장·반박·판례</span>' +
            '<span><i class="legend-dot" style="background:#1D6B39;"></i>호증·기관·재정</span>' +
            '<span><i class="legend-dot" style="background:#94530A;"></i>안건·협의회·조치</span>' +
          '</div>' +
        '</div>' +
        '<aside class="graph-inspector">' +
          (inspected ? (
            '<span class="tag cobalt">' + esc(KIND_LABEL[inspected.kind] || inspected.kind) + '</span>' +
            '<h3>' + esc(inspected.label) + '</h3>' +
            '<p style="font-size:0.84rem;color:var(--muted);margin-bottom:10px;">' + esc(inspected.summary || '') + '</p>' +
            '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px;">' +
              '<button type="button" class="btn primary sm" id="inspCenterBtn">이 노드로 중심 이동</button>' +
              (inspected.kind === 'document' ? '<button type="button" class="btn sm" data-open-doc="' + esc(inspected.nodeId) + '">문서 원문</button>' : '') +
              (inspected.props && inspected.props.docId ? '<button type="button" class="btn sm" data-open-doc="' + esc(inspected.props.docId) + '">출처 문서</button>' : '') +
            '</div>' +
            '<div style="font-size:0.82rem;font-weight:800;border-bottom:1px solid var(--rule);padding-bottom:4px;">연결 관계 (' + neighbors.length + '건)</div>' +
            '<div style="max-height:280px;overflow-y:auto;">' +
              neighbors.slice(0, 25).map(function (nb) {
                return '<div class="neighbor-item">' +
                  '<div style="min-width:0;flex:1;"><span class="tag">' + esc(nb.dir + ' ' + (PREDICATE_LABEL[nb.edge.predicate] || nb.edge.predicate)) + '</span> ' +
                    '<strong style="font-size:0.82rem;">' + esc(nb.node.label.slice(0, 28)) + '</strong></div>' +
                  '<button type="button" class="btn sm subtle" data-gnid="' + esc(nb.node.nodeId) + '">선택</button>' +
                '</div>';
              }).join('') +
            '</div>'
          ) : '<div class="empty-box">노드를 선택하세요.</div>') +
        '</aside>' +
      '</div>' +
    '</section>';

  box.querySelectorAll('[data-gpreset]').forEach(function (b) {
    b.addEventListener('click', function () {
      state.graphSeed = b.getAttribute('data-gpreset');
      state.graphSelectedNode = state.graphSeed;
      renderGraph();
    });
  });
  document.getElementById('graphFilterSel').addEventListener('change', function (e) { state.graphFilter = e.target.value; renderGraph(); });
  document.getElementById('hopsSel').addEventListener('change', function (e) { state.graphHops = Number(e.target.value); renderGraph(); });
  document.getElementById('btnResetGraph').addEventListener('click', function () {
    state.graphSeed = state.selectedCase;
    state.graphSelectedNode = state.selectedCase;
    state.graphFilter = '';
    renderGraph();
  });
  box.querySelectorAll('.gnode').forEach(function (el) {
    el.addEventListener('click', function () {
      state.graphSelectedNode = el.getAttribute('data-nid');
      renderGraph();
    });
  });
  box.querySelectorAll('[data-gnid]').forEach(function (el) {
    el.addEventListener('click', function () {
      state.graphSelectedNode = el.getAttribute('data-gnid');
      renderGraph();
    });
  });
  var cb = document.getElementById('inspCenterBtn');
  if (cb && inspected) {
    cb.addEventListener('click', function () {
      state.graphSeed = inspected.nodeId;
      state.graphSelectedNode = inspected.nodeId;
      renderGraph();
    });
  }
  bindDocButtons(box);
}

/* ── Tab 5: 타임라인·공문 체인 ── */
async function renderTimeline() {
  if (!state.caseData || state.caseData.caseNode.nodeId !== state.selectedCase) {
    document.getElementById('tabContent').innerHTML = '<div class="loading-box"><span class="spinner"></span>연표를 불러오는 중…</div>';
    await loadCase(state.selectedCase);
  }
  var cd = state.caseData;
  var actions = cd.alerts.actions.filter(function (a) { return a.caseId === cd.caseNode.nodeId; });

  var box = document.getElementById('tabContent');
  box.innerHTML = renderCasePills() +
    '<section class="sheet">' +
      '<div class="sheet-head"><h2>후속조치 관리 — ' + esc(caseShortName(cd.caseNode.nodeId)) + '</h2><span class="sheet-sub">저장 시 <code>_cases/*.md</code> 정본에 즉시 반영됩니다</span></div>' +
      (actions.length === 0 ? '<div class="empty-box">등록된 후속조치가 없습니다.</div>' : actions.map(function (a) {
        var tone = a.status === 'completed' ? 'green' : a.severity === 'overdue' ? 'crimson' : a.severity === 'due_soon' ? 'ochre' : 'cobalt';
        return '<div class="row-item">' +
          '<div class="row-main">' +
            '<div><span class="tag ' + tone + '">' + esc(ACTION_STATUS_LABEL[a.status] || a.status) + '</span> <span class="tag">' + esc(CLOCK_LABEL[a.clockKind] || a.clockKind) + '</span></div>' +
            '<div class="row-title">' + esc(a.title) + '</div>' +
            '<div class="row-meta">' + esc(a.note) + ' · 기한: ' + esc(a.dueDate || '미지정') + '</div>' +
          '</div>' +
          '<div class="row-side">' +
            '<select class="ctrl act-status-sel" data-act-id="' + esc(a.actionId) + '" data-act-title="' + esc(a.title) + '" data-act-note="' + esc(a.note) + '" data-act-due="' + esc(a.dueDate || '') + '" data-act-clock="' + esc(a.clockKind) + '">' +
              ['open', 'waiting_reply', 'in_progress', 'overdue', 'completed'].map(function (s) {
                return '<option value="' + s + '"' + (s === a.status ? ' selected' : '') + '>' + esc(ACTION_STATUS_LABEL[s]) + '</option>';
              }).join('') +
            '</select>' +
          '</div>' +
        '</div>';
      }).join('')) +
      '<form class="form-grid" id="addActionForm">' +
        '<input type="text" class="ctrl" id="newActTitle" placeholder="새 후속조치 제목 입력…" required>' +
        '<input type="date" class="ctrl" id="newActDue" aria-label="기한">' +
        '<select class="ctrl" id="newActClock" aria-label="기한 유형">' +
          '<option value="reply_wait">회신 기한</option>' +
          '<option value="wage_limitation_3y">3년 소멸시효</option>' +
          '<option value="fair_rep_3m">공정대표 3개월</option>' +
          '<option value="schedule">일정 관리</option>' +
          '<option value="general">일반 점검</option>' +
        '</select>' +
        '<button type="submit" class="btn primary">조치 추가</button>' +
      '</form>' +
    '</section>' +

    '<div class="grid-2">' +
      '<section class="sheet">' +
        '<div class="sheet-head"><h2>수·발신 공문 체인</h2><span class="sheet-sub">' + cd.letterChains.length + '건 연결</span></div>' +
        (cd.letterChains.length === 0 ? '<div class="empty-box">자동 연결된 수·발신 회신 체인이 없습니다.</div>' : cd.letterChains.map(function (lc) {
          return '<div class="chain-card">' +
            '<div class="chain-step"><div><span class="tag cobalt">발신</span> <strong>' + esc(lc.toTitle) + '</strong><div class="muted" style="font-size:0.76rem;">' + esc(lc.toDate || '날짜 미상') + '</div></div>' +
              '<button type="button" class="btn sm" data-open-doc="' + esc(lc.toDocId) + '">보기</button></div>' +
            '<div class="chain-arrow">↳ 회신 연결</div>' +
            '<div class="chain-step"><div><span class="tag green">수신</span> <strong>' + esc(lc.fromTitle) + '</strong><div class="muted" style="font-size:0.76rem;">' + esc(lc.fromDate || '날짜 미상') + '</div></div>' +
              '<button type="button" class="btn sm" data-open-doc="' + esc(lc.fromDocId) + '">보기</button></div>' +
          '</div>';
        }).join('')) +
      '</section>' +

      '<section class="sheet">' +
        '<div class="sheet-head"><h2>사안 문서 연표</h2><span class="sheet-sub">' + cd.documents.length + '건</span></div>' +
        cd.documents.map(function (d) {
          return '<div class="row-item">' +
            '<div class="row-main">' +
              '<div><span class="tag">' + esc(d.props.issuedOn || '날짜 미상') + '</span> <span class="tag logistics">' + esc(DOC_ROLE_LABEL[d.props.docRole] || d.props.docRole) + '</span></div>' +
              '<div class="row-title">' + esc(d.label) + '</div>' +
            '</div>' +
            '<div class="row-side"><button type="button" class="btn sm" data-open-doc="' + esc(d.nodeId) + '">열람</button></div>' +
          '</div>';
        }).join('') +
      '</section>' +
    '</div>';

  bindCasePills(box, function () { renderTimeline(); });
  bindDocButtons(box);
  box.querySelectorAll('.act-status-sel').forEach(function (sel) {
    sel.addEventListener('change', async function () {
      sel.disabled = true;
      try {
        await api('/api/actions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            caseId: state.selectedCase,
            action: {
              actionId: sel.getAttribute('data-act-id'),
              title: sel.getAttribute('data-act-title'),
              status: sel.value,
              clockKind: sel.getAttribute('data-act-clock'),
              dueDate: sel.getAttribute('data-act-due') || null,
              note: sel.getAttribute('data-act-note'),
            },
          }),
        });
        await loadOverview();
        await loadCase(state.selectedCase);
        toast('후속조치 상태를 저장했습니다.');
        renderTimeline();
      } catch (err) {
        sel.disabled = false;
        toast('저장 실패: ' + err.message);
      }
    });
  });
  document.getElementById('addActionForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    var title = document.getElementById('newActTitle').value.trim();
    if (!title) return;
    await api('/api/actions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        caseId: state.selectedCase,
        action: {
          actionId: 'act:' + caseShortName(state.selectedCase) + ':' + Date.now(),
          title: title,
          status: 'open',
          clockKind: document.getElementById('newActClock').value,
          dueDate: document.getElementById('newActDue').value || null,
          note: '상황실 웹에서 등록',
        },
      }),
    });
    await loadOverview();
    await loadCase(state.selectedCase);
    toast('새 후속조치를 추가했습니다.');
    renderTimeline();
  });
}

/* ── Tab 6: 의사결정 브리프 생성기 ── */
async function renderBrief() {
  if (!state.caseData || state.caseData.caseNode.nodeId !== state.selectedCase) {
    await loadCase(state.selectedCase);
  }
  var agendas = (state.caseData && state.caseData.agendas) || [];
  var modes = [
    { id: 'negotiation', title: '교섭 대비', desc: '쟁점·반박·처우 시계열 요약' },
    { id: 'letter', title: '후속 촉구 공문', desc: '미회신·이행촉구 근거팩' },
    { id: 'hearing', title: '심문회의·법리', desc: '판례 극성·호증 대조' },
    { id: 'op_committee', title: '운영위 상정', desc: '과반 정족수·배석 수 포함' },
  ];

  var box = document.getElementById('tabContent');
  box.innerHTML = renderCasePills() +
    '<section class="sheet">' +
      '<div class="sheet-head"><h2>의사결정 브리프·근거팩 생성기</h2><span class="sheet-sub">목적에 맞춰 근거·판례·호증·정족수를 자동 조립합니다</span></div>' +
      '<div class="mode-grid">' +
        modes.map(function (m) {
          return '<button type="button" class="mode-btn' + (state.briefMode === m.id ? ' active' : '') + '" data-bmode="' + m.id + '">' +
            '<strong>' + m.title + '</strong><span>' + m.desc + '</span></button>';
        }).join('') +
      '</div>' +
      '<div class="filter-bar">' +
        (agendas.length > 0 ? '<select class="ctrl" id="briefAgendaSel"><option value="">전체 사안 기준</option>' +
          agendas.map(function (a) { return '<option value="' + esc(a.nodeId) + '"' + (state.briefAgendaId === a.nodeId ? ' selected' : '') + '>' + esc(a.label) + '</option>'; }).join('') +
        '</select>' : '') +
        '<label class="check-pill"><input type="checkbox" id="briefRedact" checked> 외부 공유용 비식별 (실명·연락처 마스킹)</label>' +
        '<button type="button" class="btn primary" id="btnGenBrief">브리프 생성</button>' +
        (IS_CLOUD ? '' : '<button type="button" class="btn" id="btnSaveBrief">파일 저장</button>') +
        '<button type="button" class="btn subtle" id="btnCopyBrief">복사</button>' +
        '<button type="button" class="btn subtle" id="btnPrintBrief">인쇄</button>' +
      '</div>' +
      (state.lastBrief ?
        '<div class="seg-tabs no-print" style="margin-top:8px;">' +
          '<button type="button" id="bvPreview" class="' + (state.briefView === 'preview' ? 'active' : '') + '">서식 미리보기</button>' +
          '<button type="button" id="bvRaw" class="' + (state.briefView === 'raw' ? 'active' : '') + '">마크다운 원문</button>' +
        '</div>' : '') +
      '<div id="briefArea">' +
        (state.lastBrief
          ? (state.briefView === 'raw'
              ? '<div class="brief-raw">' + esc(state.lastBrief.markdown) + '</div>'
              : '<div class="brief-paper">' + renderMarkdownSafe(state.lastBrief.markdown) + '</div>')
          : '<div class="empty-box">사안과 목적을 선택한 뒤 <strong>[브리프 생성]</strong>을 누르세요.</div>') +
      '</div>' +
    '</section>';

  bindCasePills(box, function () { state.briefAgendaId = ''; renderBrief(); });
  box.querySelectorAll('[data-bmode]').forEach(function (btn) {
    btn.addEventListener('click', function () { state.briefMode = btn.getAttribute('data-bmode'); renderBrief(); });
  });
  var agSel = document.getElementById('briefAgendaSel');
  if (agSel) agSel.addEventListener('change', function (e) { state.briefAgendaId = e.target.value; });

  var runBrief = async function (save) {
    var genBtn = document.getElementById(save ? 'btnSaveBrief' : 'btnGenBrief');
    var orig = genBtn.innerHTML;
    setBusy(genBtn, true, '생성 중…', orig);
    try {
      var res = await api('/api/brief', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          caseId: state.selectedCase,
          agendaId: state.briefAgendaId || undefined,
          mode: state.briefMode,
          redactPii: document.getElementById('briefRedact').checked,
          save: save,
        }),
      });
      state.lastBrief = res;
      toast(save ? ('reports/decision/ 저장 완료') : '브리프를 생성했습니다.');
      renderBrief();
    } catch (err) {
      setBusy(genBtn, false, '', orig);
      toast('오류: ' + err.message);
    }
  };
  document.getElementById('btnGenBrief').addEventListener('click', function () { runBrief(false); });
  var saveBriefBtn = document.getElementById('btnSaveBrief');
  if (saveBriefBtn) saveBriefBtn.addEventListener('click', function () { runBrief(true); });
  document.getElementById('btnCopyBrief').addEventListener('click', async function () {
    if (!state.lastBrief) return toast('먼저 브리프를 생성하세요.');
    await navigator.clipboard.writeText(state.lastBrief.markdown);
    toast('마크다운을 클립보드에 복사했습니다.');
  });
  document.getElementById('btnPrintBrief').addEventListener('click', function () {
    if (!state.lastBrief) return toast('먼저 브리프를 생성하세요.');
    state.briefView = 'preview';
    renderBrief();
    setTimeout(function () { window.print(); }, 60);
  });
  var bp = document.getElementById('bvPreview');
  var br = document.getElementById('bvRaw');
  if (bp) bp.addEventListener('click', function () { state.briefView = 'preview'; renderBrief(); });
  if (br) br.addEventListener('click', function () { state.briefView = 'raw'; renderBrief(); });
}

/* ── Navigation & Global Actions ── */
async function switchTab(tab) {
  state.tab = tab;
  document.querySelectorAll('[data-tab]').forEach(function (b) {
    b.classList.toggle('active', b.getAttribute('data-tab') === tab);
  });
  window.scrollTo({ top: 0, behavior: 'auto' });
  try {
    if (tab === 'overview') renderOverview();
    else if (tab === 'rebuttals') await renderRebuttals();
    else if (tab === 'norms') await renderNorms();
    else if (tab === 'graph') await renderGraph();
    else if (tab === 'timeline') await renderTimeline();
    else if (tab === 'brief') await renderBrief();
  } catch (err) {
    document.getElementById('tabContent').innerHTML = '<section class="sheet"><div class="empty-box">불러오기 오류: ' + esc(err.message) + '</div></section>';
  }
}

document.querySelectorAll('#topTabs button, #bottomTabs button').forEach(function (b) {
  b.addEventListener('click', function () { switchTab(b.getAttribute('data-tab')); });
});

var btnSyncEl = document.getElementById('btnSync');
if (btnSyncEl) {
  btnSyncEl.addEventListener('click', async function () {
    var btn = btnSyncEl;
    var orig = btn.innerHTML;
    setBusy(btn, true, '동기화…', orig);
    try {
      var st = await api('/api/sync', { method: 'POST' });
      await loadOverview();
      state.caseData = null;
      toast('동기화 완료: 노드 ' + st.nodesCount.toLocaleString('ko-KR') + ', 관계 ' + st.edgesCount.toLocaleString('ko-KR'));
      await switchTab(state.tab);
    } catch (err) {
      toast('동기화 실패: ' + err.message);
    } finally {
      setBusy(btn, false, '', orig);
    }
  });
}

var btnDistillEl = document.getElementById('btnDistill');
if (btnDistillEl) {
  btnDistillEl.addEventListener('click', async function () {
    var btn = btnDistillEl;
    var orig = btn.innerHTML;
    setBusy(btn, true, '갱신 중…', orig);
    try {
      var res = await api('/api/distill', { method: 'POST' });
      toast('MD 갱신 완료: ' + res.docsWritten + '건 작성 (수기보호 ' + res.docsSkippedCurated + '건)');
    } catch (err) {
      toast('갱신 실패: ' + err.message);
    } finally {
      setBusy(btn, false, '', orig);
    }
  });
}

var btnLogoutEl = document.getElementById('btnLogout');
if (btnLogoutEl) {
  btnLogoutEl.addEventListener('click', async function () {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch (e) {}
    state.overview = null;
    state.caseData = null;
    state.graphData = null;
    state.lastBrief = null;
    state.drawerDoc = null;
    document.getElementById('passcodeInput').value = '';
    document.getElementById('tabContent').innerHTML = '';
    document.getElementById('syncInfo').textContent = '잠금됨';
    showAuthGate('');
  });
}

var authFormEl = document.getElementById('authForm');
if (authFormEl) {
  authFormEl.addEventListener('submit', async function (e) {
    e.preventDefault();
    var inp = document.getElementById('passcodeInput');
    var btn = document.getElementById('authSubmitBtn');
    var errEl = document.getElementById('authError');
    var passcode = inp.value;
    if (!passcode) return;
    var orig = btn.innerHTML;
    setBusy(btn, true, '확인 중…', orig);
    errEl.classList.add('hidden');
    try {
      var res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: passcode }),
      });
      var data = await res.json().catch(function () { return {}; });
      if (!res.ok) {
        errEl.textContent = data.error || '패스코드가 올바르지 않습니다.';
        errEl.classList.remove('hidden');
        inp.value = '';
        inp.focus();
        return;
      }
      inp.value = '';
      hideAuthGate();
      await loadOverview();
      renderOverview();
      toast('잠금이 해제되었습니다.');
    } catch (err) {
      errEl.textContent = '연결 오류: ' + err.message;
      errEl.classList.remove('hidden');
    } finally {
      setBusy(btn, false, '', orig);
    }
  });
}

document.getElementById('btnClearSearch').addEventListener('click', function () {
  document.getElementById('globalQuery').value = '';
  document.getElementById('searchResultsBox').style.display = 'none';
  document.getElementById('btnClearSearch').style.display = 'none';
});

document.getElementById('globalSearchForm').addEventListener('submit', async function (e) {
  e.preventDefault();
  var q = document.getElementById('globalQuery').value.trim();
  var caseId = document.getElementById('globalCaseFilter').value;
  var box = document.getElementById('searchResultsBox');
  if (!q) {
    box.style.display = 'none';
    document.getElementById('btnClearSearch').style.display = 'none';
    return;
  }
  document.getElementById('btnClearSearch').style.display = 'inline-flex';
  box.style.display = 'block';
  box.innerHTML = '<div class="loading-box"><span class="spinner"></span>통합 검색 중…</div>';
  try {
    var data = await api('/api/search?q=' + encodeURIComponent(q) + '&case=' + encodeURIComponent(caseId));
    box.innerHTML =
      '<div class="sheet-head"><h2>검색 결과: "' + esc(q) + '"</h2><button type="button" class="btn sm subtle" id="closeSearch">닫기</button></div>' +
      '<div class="sheet-sub" style="margin-bottom:10px;">노드 <strong>' + data.nodes.length + '건</strong> · 원문 발췌 <strong>' + data.chunks.length + '건</strong></div>' +
      (data.nodes.length === 0 && data.chunks.length === 0 ? '<div class="empty-box">일치하는 결과가 없습니다.</div>' : '') +
      data.nodes.slice(0, 8).map(function (n) {
        return '<div class="row-item"><div class="row-main"><span class="tag cobalt">' + esc(KIND_LABEL[n.kind] || n.kind) + '</span> <strong style="font-size:0.9rem;">' + esc(n.label) + '</strong></div>' +
          '<div class="row-side"><button type="button" class="btn sm subtle" data-gseed="' + esc(n.nodeId) + '">그래프</button></div></div>';
      }).join('') +
      data.chunks.slice(0, 12).map(function (c) {
        return '<div class="row-item"><div class="row-main"><span class="tag green">' + esc(c.pageNo ? c.pageNo + '면' : '본문') + '</span> <strong style="font-size:0.88rem;">' + esc(c.headingPath) + '</strong>' +
          '<div class="row-meta">' + formatSnippet(c.snippet) + '</div></div>' +
          '<div class="row-side"><button type="button" class="btn sm" data-open-doc="' + esc(c.docNodeId) + '">열람</button></div></div>';
      }).join('');
    document.getElementById('closeSearch').addEventListener('click', function () { box.style.display = 'none'; });
    bindDocButtons(box);
    box.querySelectorAll('[data-gseed]').forEach(function (el) {
      el.addEventListener('click', function () {
        state.graphSeed = el.getAttribute('data-gseed');
        state.graphSelectedNode = state.graphSeed;
        switchTab('graph');
      });
    });
  } catch (err) {
    box.innerHTML = '<div class="empty-box">검색 오류: ' + esc(err.message) + '</div>';
  }
});

(async function init() {
  try {
    if (IS_CLOUD) {
      var meRes = await fetch('/api/auth/me');
      var me = await meRes.json().catch(function () { return {}; });
      if (!meRes.ok || !me.authenticated) {
        document.getElementById('syncInfo').textContent = '잠금됨';
        showAuthGate('');
        return;
      }
      hideAuthGate();
    }
    await loadOverview();
    renderOverview();
  } catch (err) {
    if (IS_CLOUD) {
      showAuthGate('초기화 오류: ' + err.message);
    } else {
      document.getElementById('tabContent').innerHTML = '<section class="sheet"><div class="empty-box">초기화 오류: ' + esc(err.message) + '</div></section>';
    }
  }
})();
</script>
</body>
</html>`;
}
