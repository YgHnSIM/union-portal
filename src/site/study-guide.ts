import path from 'node:path';
import type { ContentGraph } from '../domain/content-graph.js';
import {
  STUDY_PRESET_MODES,
  type StudyGuidePreset,
  type StudyGuideSourceItem,
  type StudyGuideTocItem,
} from '../domain/study-guide.js';
import type { DocumentRecordV3 } from '../domain/types.js';
import { loadStudyGuides } from '../storage/content-source.js';
import {
  type AssetManifest,
  SITE_BASE_URL,
  assetHref,
  canonicalUrlForRoute,
  computePrefixForRoute,
  escapeAttr,
  escapeHtml,
  renderUnionEmblemSvg,
} from './shell.js';
import { writeOutFile } from './site-context.js';

export interface BuildStudyGuidesResult {
  pagesWritten: number;
  publicSitemapRoutes: string[];
  guides: StudyGuideSourceItem[];
}

function escapeJsonForScript(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

function renderTocListHtml(
  toc: StudyGuideTocItem[],
  glossaryTocLabel: string,
  preset: StudyGuidePreset,
): string {
  const items = toc.map((item) => {
    const liCls =
      preset === 'commentary' && item.isSupplementary ? ' class="toc-item--supp"' : '';
    const childrenHtml =
      item.children.length > 0
        ? `\n            <ul class="toc-list toc-list--nested">\n${item.children
            .map(
              (child) =>
                `              <li><a class="toc-link is-sub" href="#${escapeAttr(child.id)}">${escapeHtml(child.label)}</a></li>`,
            )
            .join('\n')}\n            </ul>`
        : '';
    return `          <li${liCls}><a class="toc-link" href="#${escapeAttr(item.id)}">${escapeHtml(item.label)}</a>${childrenHtml}</li>`;
  });

  const glossaryLiCls =
    preset === 'commentary' ? ' class="toc-item--glossary toc-item--supp"' : ' class="toc-item--glossary"';
  items.push(
    `          <li${glossaryLiCls}><a class="toc-link" href="#part-glossary">${escapeHtml(glossaryTocLabel)}</a></li>`,
  );

  return `<ul class="toc-list">\n${items.join('\n')}\n        </ul>`;
}

function renderTocLegendHtml(preset: StudyGuidePreset): string {
  if (preset === 'commentary') {
    return `<div class="toc-legend toc-item--supp" aria-label="학습 레이어 색상 범례">
        <p class="toc-legend__title">학습 레이어 안내</p>
        <div class="legend-item"><span class="legend-dot" style="background:var(--border-strong)"></span><span>원문 전문 (수정 없음)</span></div>
        <div class="legend-item"><span class="legend-dot" style="background:var(--accent-navy)"></span><span>기초 개념 · 쉬운 풀이</span></div>
        <div class="legend-item"><span class="legend-dot" style="background:var(--accent-sage)"></span><span>관련 법령 · 판례 요지</span></div>
        <div class="legend-item"><span class="legend-dot" style="background:var(--accent-terra)"></span><span>심화 법리 · 학술 쟁점</span></div>
      </div>`;
  }
  return `<div class="toc-legend" aria-label="학습 레이어 색상 범례">
        <p class="toc-legend__title">학습 레이어 안내</p>
        <div class="legend-item"><span class="legend-dot" style="background:var(--accent-amber)"></span><span>핵심 요약 · 현장 브리핑</span></div>
        <div class="legend-item"><span class="legend-dot" style="background:var(--border-strong)"></span><span>핵심 본문 해설</span></div>
        <div class="legend-item"><span class="legend-dot" style="background:var(--accent-navy)"></span><span>기초 개념 · 조합원 쉬운 풀이</span></div>
        <div class="legend-item"><span class="legend-dot" style="background:var(--accent-sage)"></span><span>관련 법령 · 판례 원문</span></div>
        <div class="legend-item"><span class="legend-dot" style="background:var(--accent-terra)"></span><span>간부 심화 · 학술 · 교섭안</span></div>
      </div>`;
}

function renderInitialGlossaryDirectoryHtml(item: StudyGuideSourceItem): string {
  const { manifest } = item;
  const groupsHtml: string[] = [];

  for (const cat of manifest.glossarySection.categories) {
    const entries = Object.entries(manifest.glossary).filter(([, v]) => v.category === cat);
    if (entries.length === 0) continue;

    const cards = entries
      .map(([key, entry]) => {
        const hanjaSpan = entry.hanja ? `<span>${escapeHtml(entry.hanja)}</span>` : '';
        const detailHtml = entry.detail
          ? `<div class="glossary-item__note">${escapeHtml(entry.detail)}</div>`
          : '';
        return `<div class="glossary-item" id="term-${escapeAttr(key)}">
              <dt>${escapeHtml(entry.term)}${hanjaSpan}</dt>
              <dd>${escapeHtml(entry.short)}${detailHtml}</dd>
            </div>`;
      })
      .join('\n            ');

    groupsHtml.push(`<div class="glossary-group">
          <h3 class="glossary-group__title">${escapeHtml(cat)}</h3>
          <dl class="glossary-list">
            ${cards}
          </dl>
        </div>`);
  }

  return groupsHtml.join('\n        ');
}

function renderReferenceIndexHtml(item: StudyGuideSourceItem): string {
  const ref = item.manifest.referenceIndex;
  if (!ref) return '';

  const groupsHtml = ref.groups
    .map((group, idx) => {
      const marginStyle = idx > 0 ? ' style="margin-top:12px;"' : '';
      const lis = group.items.map((line) => `<li>${escapeHtml(line)}</li>`).join('\n                ');
      return `<p${marginStyle}><strong>${escapeHtml(group.heading)}</strong></p>
              <ul class="ref-list">
                ${lis}
              </ul>`;
    })
    .join('\n              ');

  return `<div class="study-stack" style="margin-top:26px;">
          <details class="study-card study-card--law">
            <summary><span class="card-badge badge--law">${escapeHtml(ref.badge)}</span>${escapeHtml(ref.title)}</summary>
            <div class="study-card__body">
              ${groupsHtml}
            </div>
          </details>
        </div>`;
}

export function renderStudyGuideHtml(params: {
  item: StudyGuideSourceItem;
  parentDoc: DocumentRecordV3 | undefined;
  assets: AssetManifest;
  baseUrl?: string;
}): string {
  const { item, parentDoc, assets } = params;
  const { manifest } = item;
  const baseUrl = (params.baseUrl ?? SITE_BASE_URL).replace(/\/+$/, '');
  const prefix = computePrefixForRoute(manifest.route);
  const canonical = canonicalUrlForRoute(manifest.route, baseUrl);
  const ogImage = `${baseUrl}/assets/social-card.png`;
  const studyCssHref = assetHref(prefix, 'study-guide.css', assets);
  const studyJsHref = assetHref(prefix, 'study-guide.js', assets);
  const fav32 = assetHref(prefix, 'favicon-32.png', assets);
  const fav192 = assetHref(prefix, 'favicon-192.png', assets);

  const parentHref = parentDoc
    ? `${prefix}${parentDoc.route}`
    : `${prefix}archive/knowledge/index.html`;
  const parentTitle = parentDoc?.title ?? '지식 자료실';

  const modeSpecs = STUDY_PRESET_MODES[manifest.preset];
  const validModesJson = JSON.stringify(modeSpecs.map((m) => m.key));
  const modeDescriptions: Record<string, string> = {};
  for (const m of modeSpecs) {
    modeDescriptions[m.key] = m.bannerHtml;
  }
  const defaultModeSpec = modeSpecs.find((m) => m.key === 'standard') ?? modeSpecs[0]!;

  const modeButtonsHtml = modeSpecs
    .map(
      (m) =>
        `<button type="button" data-mode-btn="${escapeAttr(m.key)}" aria-pressed="${m.key === 'standard' ? 'true' : 'false'}">${escapeHtml(m.label)}</button>`,
    )
    .join('\n        ');

  const metaItemsHtml = manifest.metaItems
    .map((text) => `<span>${escapeHtml(text)}</span>`)
    .join('\n          ');

  const filterChipsHtml = [
    '<button type="button" class="filter-chip" data-filter="all" aria-pressed="true">전체</button>',
    ...manifest.glossarySection.categories.map(
      (cat) =>
        `<button type="button" class="filter-chip" data-filter="${escapeAttr(cat)}" aria-pressed="false">${escapeHtml(cat)}</button>`,
    ),
  ].join('\n            ');

  const tocHtml = renderTocListHtml(item.toc, manifest.glossarySection.tocLabel, manifest.preset);
  const legendHtml = renderTocLegendHtml(manifest.preset);
  const initialGlossaryHtml = renderInitialGlossaryDirectoryHtml(item);
  const referenceIndexHtml = renderReferenceIndexHtml(item);

  const metaRobots = manifest.robots
    ? `\n  <meta name="robots" content="${escapeAttr(manifest.robots)}">`
    : '';

  const foucScript = `<script>
    (function(){
      try {
        var scheme = localStorage.getItem("color-scheme");
        var meta = document.querySelector('meta[name="color-scheme"]');
        if (scheme === "light" || scheme === "dark") {
          if (meta) meta.content = scheme;
          document.documentElement.dataset.theme = scheme;
        } else {
          if (meta) meta.content = "light dark";
          var sysDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
          document.documentElement.dataset.theme = sysDark ? "dark" : "light";
        }
        var savedMode = localStorage.getItem("study-view-mode:${manifest.preset}");
        var allowed = ${validModesJson};
        if (savedMode && allowed.indexOf(savedMode) !== -1) {
          document.documentElement.dataset.mode = savedMode;
        }
        var savedFont = localStorage.getItem("study-font-size");
        if (savedFont === "md" || savedFont === "lg" || savedFont === "xl") {
          document.documentElement.dataset.fontSize = savedFont;
        }
      } catch (_) {}
    })();
  </script>`;

  const configPayload = {
    slug: manifest.slug,
    preset: manifest.preset,
    modes: modeSpecs.map((m) => m.key),
    modeDescriptions,
    glossaryCategories: manifest.glossarySection.categories,
    glossary: manifest.glossary,
  };

  return `<!DOCTYPE html>
<html lang="ko" data-mode="standard" data-font-size="md" data-preset="${escapeAttr(manifest.preset)}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="light dark">${metaRobots}
  <meta name="description" content="${escapeAttr(manifest.subtitle)}">
  <link rel="canonical" href="${escapeAttr(canonical)}">
  <meta property="og:type" content="article">
  <meta property="og:locale" content="ko_KR">
  <meta property="og:site_name" content="우체국물류지원단 물류노동조합">
  <meta property="og:title" content="${escapeAttr(manifest.title)}">
  <meta property="og:description" content="${escapeAttr(manifest.subtitle)}">
  <meta property="og:url" content="${escapeAttr(canonical)}">
  <meta property="og:image" content="${escapeAttr(ogImage)}">
  <link rel="icon" type="image/png" sizes="32x32" href="${escapeAttr(fav32)}">
  <link rel="icon" type="image/png" sizes="192x192" href="${escapeAttr(fav192)}">
  ${foucScript}
  <title>${escapeHtml(manifest.title)} · 우체국물류지원단 물류노동조합 학습자료</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link rel="preconnect" href="https://cdn.jsdelivr.net" crossorigin>
  <link href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css" rel="stylesheet">
  <link href="https://fonts.googleapis.com/css2?family=Noto+Serif+KR:wght@500;600;700&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="${escapeAttr(studyCssHref)}">
</head>
<body>
  <a class="skip-link" href="#main-content">본문으로 바로가기</a>

  <div class="reading-progress" aria-hidden="true">
    <div class="reading-progress__bar" id="progress-bar"></div>
  </div>

  <header class="toolbar" aria-label="읽기 도구 모음">
    <div class="toolbar__left">
      <button type="button" class="icon-btn toc-toggle-btn" id="toc-open-btn" aria-controls="toc-drawer" aria-expanded="false">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>
        <span>목차</span>
      </button>
      <a class="toolbar__back" href="${escapeAttr(parentHref)}" title="${escapeAttr(`${parentTitle} 요약 해설로 돌아가기`)}" aria-label="${escapeAttr(`${parentTitle} 지식 해설로 돌아가기`)}">
        ${renderUnionEmblemSvg('toolbar__emblem', false)}
        <span class="toolbar__back-label">← 지식 해설</span>
      </a>
      <span class="toolbar__brand">${escapeHtml(manifest.toolbarBrand)}</span>
      <div class="segmented" role="group" aria-label="학습 보기 모드 선택">
        ${modeButtonsHtml}
      </div>
    </div>

    <div class="toolbar__right">
      <div class="segmented" role="group" aria-label="글자 크기 조절">
        <button type="button" data-font-btn="md" aria-pressed="true" title="보통 글자">가</button>
        <button type="button" data-font-btn="lg" aria-pressed="false" title="큰 글자">가+</button>
        <button type="button" data-font-btn="xl" aria-pressed="false" title="매우 큰 글자">가++</button>
      </div>
      <button type="button" class="icon-btn theme-btn" id="theme-toggle-btn" aria-label="다크 모드로 전환">
        <span class="theme-option to-dark">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>
          <span>다크</span>
        </span>
        <span class="theme-option to-light">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>
          <span>라이트</span>
        </span>
      </button>
      <button type="button" class="icon-btn" id="print-btn" title="현재 보기 모드 그대로 인쇄 또는 PDF 저장">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>
        <span>PDF·인쇄</span>
      </button>
    </div>
  </header>

  <div class="toc-backdrop" id="toc-backdrop" aria-hidden="true"></div>
  <aside class="toc-drawer" id="toc-drawer" aria-label="모바일 목차" aria-hidden="true">
    <div class="toc-drawer__head">
      <strong>문서 목차</strong>
      <button type="button" class="icon-btn" id="toc-close-btn" aria-label="목차 닫기">닫기 ✕</button>
    </div>
    <nav id="toc-mobile-nav"></nav>
    <div class="toc-portal-links">
      <a class="toc-portal-link" href="${escapeAttr(parentHref)}">← 지식 해설 요약으로 돌아가기</a>
      <a class="toc-portal-link" href="${escapeAttr(`${prefix}archive/knowledge/index.html`)}">지식 자료실 전체 보기</a>
    </div>
  </aside>

  <div class="page-shell">
    <aside class="toc-sidebar" aria-label="문서 목차">
      <details class="toc-disclosure" open>
        <summary class="toc-heading toc-disclosure__summary">목차 Contents</summary>
        <nav id="toc-desktop-nav">
          ${tocHtml}
        </nav>
      </details>

      ${legendHtml}

      <div class="toc-portal-links">
        <a class="toc-portal-link" href="${escapeAttr(parentHref)}">← 지식 해설 요약으로</a>
        <a class="toc-portal-link" href="${escapeAttr(`${prefix}archive/knowledge/index.html`)}">공개 자료실 · 지식</a>
      </div>
    </aside>

    <main class="main-column" id="main-content">
      <header class="doc-header">
        <span class="doc-header__eyebrow">${escapeHtml(manifest.eyebrow)}</span>
        <h1 class="doc-header__title">${escapeHtml(manifest.title)}</h1>
        <p class="doc-header__subtitle">${escapeHtml(manifest.subtitle)}</p>
        <div class="doc-meta">
          ${metaItemsHtml}
        </div>
        <div class="mode-banner" id="mode-banner" aria-live="polite">
          ${defaultModeSpec.bannerHtml}
        </div>
      </header>

${item.bodyHtml.trim()}

      <section class="chapter" id="part-glossary" data-layer="glossary" aria-labelledby="part-glossary-heading">
        <h2 class="chapter-title" id="part-glossary-heading">${escapeHtml(manifest.glossarySection.title)}</h2>
        <p class="glossary-intro">${escapeHtml(manifest.glossarySection.intro)}</p>

        <div class="glossary-controls" aria-label="용어사전 검색 및 필터">
          <label for="glossary-search-input" class="sr-only">용어 검색</label>
          <input type="search" id="glossary-search-input" class="glossary-search" placeholder="${escapeAttr(manifest.glossarySection.searchPlaceholder)}">
          <div class="glossary-filters" role="group" aria-label="카테고리 필터">
            ${filterChipsHtml}
          </div>
        </div>

        <div id="glossary-directory">
          ${initialGlossaryHtml}
        </div>
        ${referenceIndexHtml}
      </section>
    </main>
  </div>

  <div id="term-popover" popover="auto" role="dialog" aria-modal="false" aria-labelledby="popover-term-title">
    <span class="popover-badge" id="popover-category"></span>
    <div class="popover-head">
      <h3 class="popover-title" id="popover-term-title"></h3>
      <button type="button" class="popover-close" id="popover-close-btn" aria-label="용어 설명 닫기">✕</button>
    </div>
    <p class="popover-body" id="popover-short"></p>
    <p class="popover-note" id="popover-detail"></p>
    <div class="popover-footer">
      <a href="#part-glossary" id="popover-jump-link">통합 용어사전에서 자세히 보기 →</a>
    </div>
  </div>

  <script type="application/json" id="study-guide-config">${escapeJsonForScript(configPayload)}</script>
  <script src="${escapeAttr(studyJsHref)}" defer></script>
</body>
</html>
`;
}

export function buildStudyGuidePages(
  projectRoot: string,
  outDir: string,
  graph: ContentGraph,
  assets: AssetManifest,
  baseUrl: string,
  preloadedGuides?: StudyGuideSourceItem[],
): BuildStudyGuidesResult {
  const guides = preloadedGuides ?? loadStudyGuides(path.resolve(projectRoot), graph);
  const publicSitemapRoutes: string[] = [];

  for (const item of guides) {
    const parentDoc = graph.documentsById.get(item.manifest.parentKnowledgeId);
    if (parentDoc?.workflow.visibility === 'internal_only') continue;

    const html = renderStudyGuideHtml({
      item,
      parentDoc,
      assets,
      baseUrl,
    });
    writeOutFile(outDir, item.manifest.route, html);

    const robots = (item.manifest.robots ?? '').toLowerCase();
    if (!robots.includes('noindex') && parentDoc?.workflow.visibility !== 'unlisted') {
      publicSitemapRoutes.push(item.manifest.route);
    }
  }

  return {
    pagesWritten: guides.length,
    publicSitemapRoutes,
    guides,
  };
}
