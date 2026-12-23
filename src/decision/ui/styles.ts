/**
 * Self-contained "Broadsheet & Ledger" CSS for the Decision Support Workbench.
 * Zero CDN dependencies; responsive mobile-first layout (<= 760px breakpoints).
 */
export function renderDecisionStyles(): string {
  return `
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
    --crimson: #B42318;
    --crimson-soft: #FCEAE8;
    --green: #1D6B39;
    --green-soft: #E4F2E8;
    --ochre: #94530A;
    --ochre-soft: #F9EFE0;
    --backdrop: rgba(11, 5, 26, 0.56);
    --shadow-drawer: -10px 0 32px rgba(11, 5, 26, 0.18);
    --font-sans: "Pretendard Variable","Pretendard","SUIT","Apple SD Gothic Neo","Malgun Gothic",system-ui,sans-serif;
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
    margin: 0; padding: 0; background: var(--canvas); color: var(--ink-2);
    font-family: var(--font-sans); font-size: 16px; line-height: 1.52;
    word-break: keep-all; overflow-wrap: anywhere;
    font-variant-numeric: tabular-nums lining-nums; -webkit-text-size-adjust: 100%;
  }
  body { overflow-x: hidden; }
  h1, h2, h3, h4, p, ul, ol { margin: 0; }
  button, input, select, textarea { font: inherit; color: inherit; }
  button { cursor: pointer; }
  code { background: var(--well); padding: 1px 5px; border-radius: var(--r-sharp); font-size: 0.85em; }
  mark { background: var(--ochre-soft); color: var(--ink); font-weight: 700; padding: 0 2px; border-radius: 2px; }
  .hidden { display: none !important; }
  .muted { color: var(--muted); }
  .small { font-size: 0.82rem; }
  .show-sm { display: none; }

  header.topbar {
    position: sticky; top: 0; z-index: 25;
    background: var(--header-bg); backdrop-filter: blur(8px);
    border-top: 3px solid var(--rule-strong); border-bottom: 1px solid var(--rule);
  }
  .topbar-inner {
    max-width: 1200px; margin: 0 auto; padding: 10px clamp(0.8rem, 3vw, 1.6rem);
    display: flex; align-items: center; justify-content: space-between; gap: 10px;
  }
  .brand { display: flex; align-items: center; gap: 10px; min-width: 0; flex: 1 1 auto; }
  .emblem { flex-shrink: 0; width: 30px; height: 30px; display: block; }
  .brand-text { min-width: 0; }
  .brand h1 {
    font-size: 1.05rem; font-weight: 800; color: var(--ink); letter-spacing: -0.02em;
    line-height: 1.2; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .brand-sub {
    display: flex; align-items: center; gap: 7px; margin-top: 2px;
    font-size: 0.76rem; color: var(--muted); flex-wrap: nowrap;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    min-width: 0; max-width: 100%;
  }
  #syncInfo { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .scope-pill, .badge {
    display: inline-flex; align-items: center; padding: 1px 7px;
    border-radius: var(--r-sharp); font-weight: 700; font-size: 0.72rem;
    background: var(--well); color: var(--ink-2); white-space: nowrap; flex-shrink: 0;
  }
  .scope-pill { background: var(--green-soft); color: var(--green); }
  .badge.cobalt { background: var(--cobalt-soft); color: var(--cobalt-soft-ink); }
  .badge.crimson { background: var(--crimson-soft); color: var(--crimson); }
  .badge.ochre { background: var(--ochre-soft); color: var(--ochre); }
  .badge.green { background: var(--green-soft); color: var(--green); }
  .header-actions { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }

  .btn {
    display: inline-flex; align-items: center; justify-content: center; gap: 4px;
    border: 1px solid var(--rule-ui); background: var(--sheet); color: var(--ink);
    padding: 6px 11px; min-height: 36px; border-radius: var(--r-ctrl);
    font-size: 0.84rem; font-weight: 600; white-space: nowrap; max-width: 100%;
    transition: background 0.12s ease, border-color 0.12s ease;
  }
  .pill-row .btn, .item-actions .btn {
    white-space: normal; text-align: left; line-height: 1.3; overflow-wrap: anywhere;
  }
  .btn:hover:not(:disabled) { background: var(--well); border-color: var(--rule-strong); }
  .btn:disabled { opacity: 0.55; cursor: not-allowed; }
  .btn.primary { background: var(--cobalt); border-color: var(--cobalt); color: var(--cobalt-ink); }
  .btn.primary:hover:not(:disabled) { opacity: 0.92; background: var(--cobalt); }
  .btn.subtle { border-color: var(--rule); background: var(--canvas); color: var(--ink-2); }
  .btn.danger { border-color: var(--crimson); color: var(--crimson); background: var(--crimson-soft); }
  .btn.sm { padding: 4px 8px; min-height: 32px; font-size: 0.78rem; }
  .btn.icon-only { padding: 6px 9px; min-width: 36px; }
  .btn.active { background: var(--cobalt-soft); border-color: var(--cobalt); color: var(--cobalt-soft-ink); }

  nav.tabs-top { background: var(--sheet); border-bottom: 2px solid var(--rule-strong); }
  .tabs-top-inner {
    max-width: 1200px; margin: 0 auto; padding: 0 clamp(0.8rem, 3vw, 1.6rem);
    display: grid; grid-template-columns: repeat(4, max-content); gap: 4px;
  }
  .tabs-top button {
    border: none; background: transparent; padding: 11px 16px 9px; min-height: 44px;
    font-size: 0.9rem; font-weight: 700; color: var(--muted);
    border-bottom: 3px solid transparent; white-space: nowrap;
  }
  .tabs-top button:hover { color: var(--ink); }
  .tabs-top button.active { color: var(--cobalt); border-bottom-color: var(--cobalt); }

  nav.tabs-bottom {
    display: none; position: fixed; left: 0; right: 0; bottom: 0; z-index: 30;
    background: var(--header-bg); backdrop-filter: blur(10px);
    border-top: 2px solid var(--rule-strong);
    padding: 4px 4px calc(4px + env(safe-area-inset-bottom, 0px));
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
  nav.tabs-bottom button {
    border: none; background: transparent; display: flex; flex-direction: column;
    align-items: center; justify-content: center; gap: 2px; padding: 5px 2px;
    min-height: 48px; font-size: 0.72rem; font-weight: 700; color: var(--muted);
    border-radius: var(--r-ctrl);
  }
  nav.tabs-bottom button svg { width: 20px; height: 20px; stroke-width: 1.9; }
  nav.tabs-bottom button.active { color: var(--cobalt); background: var(--cobalt-soft); }

  .container { max-width: 1200px; margin: 0 auto; padding: 14px clamp(0.8rem, 3vw, 1.6rem) 56px; }

  .search-shell {
    background: var(--sheet); border: 1px solid var(--rule); border-top: 2px solid var(--rule-strong);
    padding: 9px 11px; margin-bottom: 14px; display: flex; gap: 8px; align-items: center; flex-wrap: wrap;
  }
  .ctrl {
    padding: 7px 10px; min-height: 38px; border: 1px solid var(--rule);
    border-radius: var(--r-ctrl); background: var(--canvas); font-size: 0.9rem;
    max-width: 100%; min-width: 0;
  }
  .search-shell input[type="search"] { flex: 1 1 220px; min-width: 0; }
  .search-shell select { max-width: 210px; }
  .ctrl:focus { outline: 2px solid var(--cobalt); outline-offset: 1px; border-color: var(--cobalt); }

  section.sheet {
    background: var(--sheet); border: 1px solid var(--rule);
    border-top: 2px solid var(--rule-strong); padding: 14px 16px; margin-bottom: 14px;
    max-width: 100%; min-width: 0;
  }
  .sheet-head {
    display: flex; align-items: center; justify-content: space-between;
    gap: 10px; flex-wrap: wrap; margin-bottom: 10px; padding-bottom: 8px;
    border-bottom: 1px solid var(--rule);
  }
  .sheet-head h2 { font-size: 1.02rem; font-weight: 800; color: var(--ink); }

  .kpi-strip {
    display: grid; grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 1px; background: var(--rule); border: 1px solid var(--rule); margin-bottom: 14px;
  }
  .kpi { background: var(--sheet); padding: 12px 14px; }
  .kpi-label { font-size: 0.76rem; color: var(--muted); font-weight: 700; }
  .kpi-value { font-size: 1.4rem; font-weight: 800; color: var(--ink); margin-top: 2px; }
  .kpi-sub { font-size: 0.74rem; color: var(--muted); margin-top: 2px; }

  .case-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr)); gap: 12px; }
  .case-card {
    background: var(--canvas); border: 1px solid var(--rule); border-top: 3px solid var(--cobalt);
    padding: 12px 14px; display: flex; flex-direction: column; gap: 8px;
    min-width: 0; max-width: 100%;
  }
  .case-card-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; }
  .case-card h3 { font-size: 0.98rem; font-weight: 800; color: var(--ink); line-height: 1.3; }
  .summary-3lines {
    display: grid; gap: 4px; background: var(--sheet); border: 1px solid var(--rule);
    padding: 8px 10px; font-size: 0.83rem;
  }
  .summary-3lines div { display: flex; gap: 8px; align-items: baseline; }
  .summary-3lines div > span { min-width: 0; flex: 1 1 auto; }
  .summary-3lines strong { color: var(--muted); min-width: 58px; flex-shrink: 0; font-size: 0.76rem; }
  .pill-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .case-picker { gap: 6px; }
  .case-picker .btn { text-align: center; }
  .case-active-head {
    display: flex; align-items: flex-start; justify-content: space-between;
    gap: 8px; flex-wrap: wrap; margin: 10px 0 8px; padding-top: 10px;
    border-top: 1px solid var(--rule);
  }
  .case-active-head h2 {
    font-size: 1rem; font-weight: 800; color: var(--ink);
    line-height: 1.35; min-width: 0; flex: 1 1 200px;
  }

  .jump-bar {
    position: sticky; top: 64px; z-index: 10; background: var(--sheet);
    border: 1px solid var(--rule); padding: 7px 10px; margin-bottom: 12px;
    display: flex; gap: 8px; align-items: center; justify-content: space-between; flex-wrap: wrap;
  }
  .jump-links { display: flex; gap: 6px; flex-wrap: wrap; }
  .jump-links a {
    text-decoration: none; font-size: 0.8rem; font-weight: 700; color: var(--cobalt-soft-ink);
    background: var(--cobalt-soft); padding: 4px 9px; border-radius: var(--r-ctrl);
  }

  .timeline-list, .next-list, .search-list { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; }
  .item-card {
    background: var(--canvas); border: 1px solid var(--rule);
    padding: 10px 12px; display: flex; flex-direction: column; gap: 5px;
    min-width: 0; max-width: 100%;
  }
  .item-card.unanswered { border-left: 4px solid var(--crimson); }
  .item-card.conflict { border-left: 4px solid var(--ochre); background: var(--ochre-soft); }
  .item-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; flex-wrap: wrap; }
  .item-title { font-weight: 700; color: var(--ink); font-size: 0.92rem; }
  .item-actions { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; margin-top: 2px; }

  .now-grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; }
  .conflict-pair {
    display: grid; grid-template-columns: 1fr auto 1fr; gap: 8px; align-items: stretch;
    background: var(--sheet); border: 1px solid var(--ochre); padding: 9px 10px;
  }
  .conflict-arrow { display: flex; align-items: center; font-weight: 800; color: var(--ochre); }
  .trace-box {
    margin-top: 4px; background: var(--well); border: 1px dashed var(--rule-ui);
    padding: 6px 8px; font-size: 0.78rem; color: var(--muted);
  }
  details.inline-details > summary { cursor: pointer; font-size: 0.8rem; font-weight: 700; color: var(--cobalt); }

  .undated-bar {
    margin-top: 10px; background: var(--well); border: 1px solid var(--rule);
    padding: 8px 11px; border-radius: var(--r-ctrl);
  }
  .archive-chip-bar {
    background: var(--well); border: 1px solid var(--rule); padding: 10px 12px;
    display: flex; flex-wrap: wrap; gap: 8px; align-items: center; justify-content: space-between;
  }

  .table-wrap { overflow-x: auto; border: 1px solid var(--rule); }
  table.ledger { width: 100%; border-collapse: collapse; font-size: 0.82rem; background: var(--sheet); }
  table.ledger th, table.ledger td {
    border-bottom: 1px solid var(--rule); padding: 7px 9px; text-align: left; vertical-align: top;
  }
  table.ledger th { background: var(--well); color: var(--ink); font-weight: 800; }

  .graph-shell { display: grid; grid-template-columns: 1fr 260px; gap: 10px; }
  .graph-stage { background: var(--canvas); border: 1px solid var(--rule); min-height: 290px; overflow: hidden; }
  .graph-stage svg { width: 100%; height: 290px; display: block; }
  .node-inspector { background: var(--canvas); border: 1px solid var(--rule); padding: 10px; font-size: 0.82rem; display: flex; flex-direction: column; gap: 6px; }

  .mode-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; margin-bottom: 12px; }
  .mode-card {
    border: 1px solid var(--rule); background: var(--canvas); padding: 10px;
    border-radius: var(--r-ctrl); text-align: left; display: flex; flex-direction: column; gap: 3px;
  }
  .mode-card.active { border-color: var(--cobalt); background: var(--cobalt-soft); color: var(--cobalt-soft-ink); }
  .brief-paper {
    background: var(--sheet); border: 1px solid var(--rule); border-top: 3px solid var(--rule-strong);
    padding: 18px 20px; max-height: 70vh; overflow-y: auto; line-height: 1.62;
  }
  .brief-paper h1 { font-size: 1.25rem; margin-bottom: 10px; color: var(--ink); }
  .brief-paper h2 { font-size: 1.02rem; margin: 16px 0 6px; padding-top: 8px; border-top: 1px solid var(--rule); color: var(--cobalt); }
  .brief-paper h3 { font-size: 0.94rem; margin: 10px 0 4px; }
  .brief-paper ul { padding-left: 20px; margin: 4px 0; }
  .md-table-wrap { overflow-x: auto; margin: 8px 0; }
  .brief-paper table, .drawer-body table { width: 100%; border-collapse: collapse; font-size: 0.82rem; }
  .brief-paper th, .brief-paper td, .drawer-body th, .drawer-body td {
    border: 1px solid var(--rule); padding: 6px 8px; text-align: left; vertical-align: top;
  }
  .brief-paper th, .drawer-body th { background: var(--well); font-weight: 700; }
  .page-sep {
    margin: 10px 0 6px; padding: 2px 8px; background: var(--well);
    font-size: 0.74rem; font-weight: 700; color: var(--muted); display: inline-block;
  }

  .drawer-backdrop, .modal-backdrop { position: fixed; inset: 0; background: var(--backdrop); z-index: 40; }
  aside.drawer {
    position: fixed; top: 0; right: 0; bottom: 0; width: min(640px, 100vw);
    background: var(--sheet); z-index: 45; box-shadow: var(--shadow-drawer);
    display: flex; flex-direction: column;
  }
  .drawer-head { padding: 12px 14px; border-bottom: 1px solid var(--rule); display: flex; gap: 8px; align-items: center; }
  .drawer-head-main { flex: 1; min-width: 0; }
  .drawer-head h3 { font-size: 0.96rem; color: var(--ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .drawer-meta { padding: 8px 14px; background: var(--well); font-size: 0.78rem; display: flex; flex-wrap: wrap; gap: 6px; }
  .drawer-body { flex: 1; overflow-y: auto; padding: 14px; font-size: 0.9rem; line-height: 1.62; }
  .drawer-body pre { white-space: pre-wrap; word-break: break-word; background: var(--canvas); padding: 10px; border: 1px solid var(--rule); font-size: 0.82rem; }

  .modal-card {
    position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%);
    width: min(680px, 94vw); max-height: 86vh; background: var(--sheet);
    border: 1px solid var(--rule); border-top: 3px solid var(--cobalt);
    z-index: 46; display: flex; flex-direction: column;
  }
  .modal-body { padding: 12px 14px; overflow-y: auto; display: grid; gap: 10px; }

  .toast {
    position: fixed; bottom: 72px; left: 50%; transform: translateX(-50%);
    z-index: 60; background: var(--ink); color: var(--canvas);
    padding: 9px 15px; border-radius: var(--r-ctrl); font-size: 0.85rem; font-weight: 600;
  }
  .auth-gate {
    position: fixed; inset: 0; z-index: 80; background: var(--canvas);
    display: flex; align-items: center; justify-content: center; padding: 16px;
  }
  .auth-card {
    width: min(390px, 100%); background: var(--sheet); border: 1px solid var(--rule);
    border-top: 4px solid var(--cobalt); padding: 24px 22px; display: grid; gap: 12px;
  }
  .auth-card h2 { font-size: 1.15rem; color: var(--ink); }
  .auth-card p { font-size: 0.86rem; color: var(--muted); }
  .auth-card input { padding: 10px 12px; border: 1px solid var(--rule-ui); border-radius: var(--r-ctrl); background: var(--canvas); font-size: 16px; }
  .auth-err { color: var(--crimson); background: var(--crimson-soft); padding: 8px 10px; font-size: 0.82rem; font-weight: 600; }

  .loading-box { padding: 28px; text-align: center; color: var(--muted); font-size: 0.9rem; }
  .spinner {
    display: inline-block; width: 15px; height: 15px; margin-right: 7px; vertical-align: -2px;
    border: 2px solid var(--rule); border-top-color: var(--cobalt); border-radius: 50%;
    animation: spin 0.7s linear infinite;
  }
  @keyframes spin { to { transform: rotate(360deg); } }

  @media (max-width: 760px) {
    .hide-sm { display: none !important; }
    .show-sm { display: inline !important; }
    nav.tabs-top { display: none; }
    nav.tabs-bottom { display: grid; }
    .container { padding-bottom: 84px; }
    .brand h1 { font-size: 0.94rem; }
    .brand-sub { gap: 5px; font-size: 0.74rem; }
    .kpi-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .mode-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .graph-shell { grid-template-columns: 1fr; }
    .conflict-pair { grid-template-columns: minmax(0, 1fr); }
    .conflict-arrow { justify-content: center; }
    .search-shell input[type="search"], .search-shell select, .ctrl, .btn { font-size: 16px; min-height: 40px; }
    .search-shell select { flex: 1 1 160px; max-width: 100%; }
    #briefCase { flex: 1 1 100%; width: 100%; }
    .btn.sm { min-height: 36px; font-size: 0.82rem; }
    nav.tabs-bottom button { min-height: 46px; padding: 4px 2px; gap: 2px; line-height: 1.1; }
    nav.tabs-bottom button svg { width: 19px; height: 19px; flex-shrink: 0; }
    .jump-bar { top: 56px; }
    .table-wrap { border: none; overflow: visible; }
    table.ledger, table.ledger tbody, table.ledger tr, table.ledger td { display: block; width: 100%; }
    table.ledger thead { display: none; }
    table.ledger tr {
      background: var(--canvas); border: 1px solid var(--rule);
      border-top: 2px solid var(--rule-ui); margin-bottom: 10px; padding: 9px 11px;
    }
    table.ledger td { border: none; padding: 3px 0; text-align: left !important; }
    table.ledger td::before {
      content: attr(data-label); display: block; font-size: 0.72rem;
      font-weight: 800; color: var(--muted); margin-bottom: 1px;
    }
  }
  @media print {
    :root, :root[data-theme="dark"] {
      --canvas: #FFFFFF; --sheet: #FFFFFF; --ink: #111111; --ink-2: #111111; --rule: #CCCCCC;
    }
    header.topbar, nav.tabs-top, nav.tabs-bottom, .search-shell, .jump-bar,
    .mode-grid, .drawer-backdrop, aside.drawer, .modal-backdrop, .modal-card, .toast, .no-print { display: none !important; }
    .container { max-width: none; padding: 0; }
    section.sheet, .brief-paper { border: none; max-height: none; overflow: visible; padding: 0; }
  }`;
}
