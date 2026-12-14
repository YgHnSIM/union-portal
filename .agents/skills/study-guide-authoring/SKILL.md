---
name: study-guide-authoring
description: Author or update interactive union study guides (`_source/study/<slug>/`) and their companion knowledge digest pages (`_source/knowledge/<slug>.html`) in `union-portal`. Use when creating a new long-form study guide, migrating an HTML study page into the shared reader pipeline, or linking a study guide from the archive knowledge section.
---

Create and link interactive study guides in `union-portal` so every guide shares one reader shell (`web/assets/study-guide.css`, `web/assets/study-guide.js`, `src/site/study-guide.ts`), passes all five build/validation gates, and pairs with a compact digest document in `/archive/knowledge/`.

## Procedure

1. **Choose slug, preset, and visibility**:
   - Pick one kebab-case `<slug>` (`^[a-z0-9]+(?:-[a-z0-9]+)*$`) shared by `_source/study/<slug>/`, `archive/study/<slug>.html`, and `knowledge:<slug>`.
   - Select `preset`: `"commentary"` for verbatim primary-text analysis (`원문만 | 기초 해설 | 표준 학습 | 심화·판례`) or `"guide"` for union synthesis/bargaining guides (`핵심요약 | 조합원 입문 | 표준 학습 | 간부·심화`).
   - Set `"robots": "noindex,nofollow"` in `study.json` whenever the guide includes verbatim external commentary that should stay out of search indices and `sitemap.xml`; omit `robots` for publicly indexed union guides.
   - *Done when*: slug, preset, `robots`, and `topicIds` are fixed.

2. **Author `_source/study/<slug>/study.json` and `body.html`**:
   - Conform `study.json` to [`_source/schemas/study-guide.schema.json`](../../../_source/schemas/study-guide.schema.json).
   - Write `body.html` as a pure sequence of `<section class="chapter" id="part-...">` fragments (zero outer `<html>`, `<head>`, `<body>`, `<style>`, `<script>`, toolbar, TOC, header, or glossary section — `src/site/study-guide.ts` assembles all chrome and `#part-glossary` at build time).
   - Start with `<section class="chapter" id="part-0" data-layer="briefing" data-toc="0. 읽기 전 배경 브리핑">`.
   - Attach concise `data-toc` labels to every `<section class="chapter">` and every navigable `<h3 class="sub-title" id="part-...">`.
   - Keep real member/external names, phones, and personal emails out of all files (`AGENTS.md`). Cite external journals/issues or use `필자` instead of personal names.
   - *Done when*: every inline `button.term-btn[data-term]` key exists in `study.json` `glossary`, and every `.data-table` declares `--col-2` through `--col-N` matching its `<thead>` column count.

3. **Create the companion knowledge digest and register metadata**:
   - Add any needed topics to `_source/topics.json`.
   - Register `knowledge:<slug>` in `_source/catalog.json` (`category: "knowledge"`, `route: "archive/knowledge/<slug>.html"`, `workflow.visibility: "public"` so it appears in `/archive/knowledge/`). Omit `dates.eventOn` unless intentionally backdating card sort order (`primaryDateOf` prioritizes `eventOn`).
   - Create `_source/knowledge/<slug>.html` using the 4-section compact digest structure below and link `href="../study/<slug>.html"` in Section 1 (`.study-launch-callout`) and Section 4.
   - *Done when*: both files exist and point to each other (`parentKnowledgeId` ↔ `../study/<slug>.html`).

4. **Run the verification gate**:
   - Execute `npm.cmd run check:local` (`typecheck`, `test`, `audit:privacy`, `build:site`, `validate:site`).
   - Inspect the built `_site/archive/knowledge/<slug>.html` and `_site/archive/study/<slug>.html` in a browser on desktop (`1280×800`) and mobile (`390×844`) for mode switching, dark-mode sync (`"color-scheme"`), glossary search/popover, and table responsiveness.
   - *Done when*: `npm.cmd run check:local` exits `0` with zero errors and live desktop/mobile checks pass.

---

## Presets and `data-layer` Semantics

| `data-layer` | `commentary` (`original` mode) | `guide` (`summary` mode) | `basic` mode | `standard` mode | `deep` mode | Purpose |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `briefing` | hidden | visible | visible | visible | visible | `#part-0` pre-reading hero |
| `core` | visible | hidden | visible | visible | visible | Main explanatory prose (`.core-block`) |
| `basic` | hidden | hidden | visible (open) | visible (open) | visible (open) | Member-friendly intro cards |
| `law` | hidden | hidden | hidden | visible (closed) | visible (open) | Statute / precedent primary quotes |
| `deep` | hidden | hidden | hidden | visible (closed) | visible (open) | Officer / academic / bargaining deep dives |
| `diagram` | hidden | visible | visible | visible | visible | Inline SVG `.diagram-card` |
| `summary-table` | visible | visible | visible | visible | visible | Core tables retained in `summary` mode |

Elements without `data-layer` (chapter titles, `.original-block`, `.part-takeaway`) remain visible across modes.

---

## Automated Validation Gates (`src/domain/study-guide.ts` · `validate-site.ts`)

1. **Manifest & Bidirectional Link**: `study.json` matches `study-guide.schema.json`, `slug` matches directory name, `route === "archive/study/<slug>.html"`, `parentKnowledgeId` resolves to a `knowledge` document in `catalog.json`, and that parent HTML links to `../study/<slug>.html`.
2. **Fragment & ID Hygiene**: `body.html` contains only `<section class="chapter" id="part-...">` top-level elements starting with `#part-0[data-layer="briefing"]`, uses only allowed `data-layer` values, and has zero duplicate or reserved shell IDs (`part-glossary`, `term-popover`, `main-content`, etc.).
3. **Glossary Integrity**: Every `button.term-btn[data-term="<key>"]` exists in `study.json` `glossary`, and every `glossary[key].category` is listed in `glossarySection.categories`.
4. **Responsive Table Labels**: Every `table.data-table` with `N >= 2` columns declares `--col-2` through `--col-N` in `style` (on `<table>` or enclosing `.table-wrapper`) so `@container` stacked mobile cards never drop a label.
5. **Portal Privacy & Indexing**: Relative links resolve inside `_site/`, `robots` matches `sitemap.xml` exclusion/inclusion, and `audit:privacy` + `validate:site` report zero PII hits.

---

## Canonical Component Snippets (`body.html`)

### Verbatim Text (`commentary`) or Core Prose (`guide`)
```html
<div class="original-block">
  <span class="original-block__tag">원문 전문</span>
  <p>본문 중 <button type="button" class="term-btn" data-term="term-key">용어</button>를 설명합니다.</p>
</div>
```

### Layered Accordion Card (`basic` / `law` / `deep`)
```html
<div class="study-stack">
  <details class="study-card study-card--basic" data-layer="basic" open>
    <summary><span class="card-badge badge--basic">기초 풀이</span>카드 제목</summary>
    <div class="study-card__body"><p>해설 본문</p></div>
  </details>
</div>
```

### Responsive Data Table (standard & 7-column schedule variant)
```html
<div tabindex="0" role="region" aria-labelledby="tbl-id" class="table-wrapper">
  <table class="data-table" style="--col-2:'열2'; --col-3:'열3';">
    <caption id="tbl-id">표 제목</caption>
    <thead><tr><th scope="col">구분</th><th scope="col">열2</th><th scope="col">열3</th></tr></thead>
    <tbody><tr><th scope="row">항목</th><td>값</td><td>값</td></tr></tbody>
  </table>
</div>
```
For 7-column timetable/schedule tables, add `.table-wrapper--schedule` and `.data-table--schedule` with `<colgroup>`, `.col-time`, `.time-main`, `.cell-note`, and `.row-group-start`.

### Accessible Tabs (`hidden="until-found"` searchable)
```html
<div class="study-tabs">
  <div class="study-tablist" role="tablist" aria-label="탭 묶음 이름">
    <button type="button" class="study-tab" role="tab" id="tab-a" aria-selected="true" tabindex="0">안 A</button>
    <button type="button" class="study-tab" role="tab" id="tab-b" aria-selected="false" tabindex="-1">안 B</button>
  </div>
  <div class="study-panel" role="tabpanel" id="panel-a" aria-labelledby="tab-a" tabindex="0">
    <div class="study-panel__inner"><!-- put border/padding on __inner, never on .study-panel --></div>
  </div>
  <div class="study-panel" role="tabpanel" id="panel-b" aria-labelledby="tab-b" hidden="until-found">
    <div class="study-panel__inner">...</div>
  </div>
</div>
```

### Copyable Form Card
```html
<div class="form-card">
  <div class="form-card__head">
    <span class="form-card__title">서식 제목</span>
    <span class="copy-wrap">
      <button type="button" class="copy-btn" command="--copy" commandfor="form-body-1">
        <span class="icon-copy" aria-hidden="true">복사</span>
        <span class="icon-check" aria-hidden="true">✓</span>
        <span>서식 복사</span>
      </button>
      <span class="copy-tip" role="status"></span>
    </span>
  </div>
  <pre class="form-card__body" id="form-body-1">서식 본문</pre>
</div>
```

---

## Companion Knowledge Digest Formula (`_source/knowledge/<slug>.html`)

Match [`_source/knowledge/fixed-term-priority-hiring-analysis.html`](../../../_source/knowledge/fixed-term-priority-hiring-analysis.html) (`<main class="archive-container document-article" data-document-category="지식">` → `<header class="document-header">` → `<aside class="document-facts">` → `<article class="post-article" data-copy-body>` → `<aside class="related-documents">`) with exactly 4 compact `<section class="post-summary">` blocks:

1. **`1. 학습자료 안내`**: 2–3 concise context paragraphs + `.study-launch-callout` linking `href="../study/<slug>.html"` via `<a class="study-launch-btn">인터랙티브 학습자료 열기 →</a>`.
2. **`2. 핵심 쟁점 한눈에 보기`**: 4-card `2×2 .insight-grid` distilling core takeaways.
3. **`3. 주요 내용 구성`**: `.chapter-list` mapping Parts 0–7 plus at most one concise `.post-table` comparison (keep full prose and SVG diagrams inside the study guide). When the guide is a union-authored bargaining proposal or draft clause (e.g., CBA amendment text), you may insert a dedicated draft section before **`근거와 참고`** so readers landing on `/archive/knowledge/` can inspect the draft text directly.
4. **`4. 근거와 참고`** (or `5.` when a draft section is inserted): `.source-list` + `.study-launch-inline` secondary button linking `href="../study/<slug>.html"`.
