import { createRequire } from 'node:module';
import * as parse5 from 'parse5';
import type { DefaultTreeAdapterTypes } from 'parse5';
import type { ContentGraph } from './content-graph.js';

const require = createRequire(import.meta.url);

export type StudyGuidePreset = 'commentary' | 'guide';

export type StudyGuideModeKey = 'original' | 'summary' | 'basic' | 'standard' | 'deep';

export interface StudyGuideModeSpec {
  key: StudyGuideModeKey;
  label: string;
  bannerHtml: string;
}

export const STUDY_PRESET_MODES: Record<StudyGuidePreset, readonly StudyGuideModeSpec[]> = {
  commentary: [
    {
      key: 'original',
      label: '원문만',
      bannerHtml:
        '<strong>원문만 보기:</strong> 평석 원문 전문만 집중해서 읽습니다. 해설 카드·도식·용어사전은 숨겨집니다.',
    },
    {
      key: 'basic',
      label: '기초 해설',
      bannerHtml:
        '<strong>기초 해설 모드:</strong> 평석 원문과 조합원 기초 개념 풀이·도식이 펼쳐져 있습니다. 심화 법리와 법령·판례 원문은 숨겨집니다.',
    },
    {
      key: 'standard',
      label: '표준 학습',
      bannerHtml:
        '<strong>표준 학습 모드:</strong> 평석 원문·기초 해설·도식이 펼쳐져 있으며, 법령·판례 원문과 심화 법리는 접힌 카드로 제공됩니다. 점선 밑줄 용어를 누르면 바로 뜻풀이가 열립니다.',
    },
    {
      key: 'deep',
      label: '심화·판례',
      bannerHtml:
        '<strong>심화·판례 모드:</strong> 원문과 기초 해설, 관련 법령·판례 원문, 심화 법리 카드가 모두 펼쳐져 있습니다.',
    },
  ],
  guide: [
    {
      key: 'summary',
      label: '핵심요약',
      bannerHtml:
        '<strong>핵심요약 모드:</strong> 읽기 전 배경 브리핑, 인포그래픽 도식, 핵심 비교표만 빠르게 훑어봅니다.',
    },
    {
      key: 'basic',
      label: '조합원 입문',
      bannerHtml:
        '<strong>조합원 입문 모드:</strong> 핵심 본문과 쉬운 풀이·도식이 펼쳐져 있습니다. 법령 원문과 간부 심화 내용은 숨겨집니다.',
    },
    {
      key: 'standard',
      label: '표준 학습',
      bannerHtml:
        '<strong>표준 학습 모드:</strong> 핵심 본문과 조합원 기초 풀이가 펼쳐져 있으며, 법령·판례 원문과 간부 심화·조문안은 접힌 카드로 제공됩니다.',
    },
    {
      key: 'deep',
      label: '간부·심화',
      bannerHtml:
        '<strong>간부·심화 모드:</strong> 핵심 본문, 기초 풀이, 관련 법령·판례 원문, 간부 심화·교섭 전략 카드가 모두 펼쳐져 있습니다.',
    },
  ],
};

export const ALLOWED_STUDY_DATA_LAYERS = new Set<string>([
  'briefing',
  'core',
  'basic',
  'law',
  'deep',
  'diagram',
  'summary-table',
]);

export const RESERVED_STUDY_SHELL_IDS = new Set<string>([
  'part-glossary',
  'part-glossary-heading',
  'glossary-directory',
  'glossary-search-input',
  'term-popover',
  'popover-category',
  'popover-term-title',
  'popover-short',
  'popover-detail',
  'popover-jump-link',
  'popover-close-btn',
  'toc-drawer',
  'toc-backdrop',
  'toc-open-btn',
  'toc-close-btn',
  'toc-desktop-nav',
  'toc-mobile-nav',
  'main-content',
  'mode-banner',
  'theme-toggle-btn',
  'print-btn',
  'progress-bar',
  'study-guide-config',
]);

const FORBIDDEN_FRAGMENT_TAGS = new Set<string>(['html', 'head', 'body', 'style', 'script']);

export interface StudyGlossaryEntry {
  category: string;
  term: string;
  hanja?: string;
  short: string;
  detail?: string;
}

export interface StudyGlossarySectionConfig {
  title: string;
  intro: string;
  tocLabel: string;
  searchPlaceholder: string;
  categories: string[];
}

export interface StudyReferenceIndexGroup {
  heading: string;
  items: string[];
}

export interface StudyReferenceIndex {
  badge: string;
  title: string;
  groups: StudyReferenceIndexGroup[];
}

export interface StudyGuideManifest {
  slug: string;
  route: string;
  parentKnowledgeId: string;
  preset: StudyGuidePreset;
  robots?: 'noindex,nofollow' | 'noindex,follow';
  toolbarBrand: string;
  eyebrow: string;
  title: string;
  subtitle: string;
  metaItems: string[];
  glossarySection: StudyGlossarySectionConfig;
  glossary: Record<string, StudyGlossaryEntry>;
  referenceIndex?: StudyReferenceIndex;
}

export interface StudyGuideTocChild {
  id: string;
  label: string;
}

export interface StudyGuideTocItem {
  id: string;
  label: string;
  isSupplementary: boolean;
  children: StudyGuideTocChild[];
}

export interface StudyGuideSourceItem {
  manifest: StudyGuideManifest;
  bodyHtml: string;
  manifestPath: string;
  bodyPath: string;
  toc: StudyGuideTocItem[];
}

export interface StudyGuideValidationResult {
  success: boolean;
  data?: StudyGuideSourceItem;
  errors: string[];
  warnings: string[];
}

interface AjvValidator<T> {
  (data: unknown): data is T;
  errors?: Array<{ instancePath?: string; message?: string }> | null;
}

interface AjvInstance {
  compile<T>(schema: object): AjvValidator<T>;
}

function isElement(node: DefaultTreeAdapterTypes.Node): node is DefaultTreeAdapterTypes.Element {
  return 'tagName' in node && typeof node.tagName === 'string';
}

function getAttr(el: DefaultTreeAdapterTypes.Element, name: string): string | undefined {
  return el.attrs.find((a) => a.name.toLowerCase() === name.toLowerCase())?.value;
}

function hasClass(el: DefaultTreeAdapterTypes.Element, className: string): boolean {
  const raw = getAttr(el, 'class') ?? '';
  return raw.split(/\s+/).includes(className);
}

function extractTextContent(node: DefaultTreeAdapterTypes.Node): string {
  if ('value' in node && node.nodeName === '#text') {
    return String(node.value ?? '');
  }
  if ('childNodes' in node && Array.isArray(node.childNodes)) {
    return node.childNodes.map((c) => extractTextContent(c)).join('');
  }
  return '';
}

function visitAll(
  node: DefaultTreeAdapterTypes.Node,
  visitor: (
    node: DefaultTreeAdapterTypes.Node,
    ancestors: DefaultTreeAdapterTypes.Element[],
  ) => void,
  ancestors: DefaultTreeAdapterTypes.Element[] = [],
): void {
  visitor(node, ancestors);
  const nextAncestors = isElement(node) ? [...ancestors, node] : ancestors;
  if ('childNodes' in node && Array.isArray(node.childNodes)) {
    for (const child of node.childNodes) {
      visitAll(child, visitor, nextAncestors);
    }
  }
}

function countTableColumns(tableEl: DefaultTreeAdapterTypes.Element): number {
  let thead: DefaultTreeAdapterTypes.Element | undefined;
  visitAll(tableEl, (n) => {
    if (!thead && isElement(n) && n.tagName.toLowerCase() === 'thead') {
      thead = n;
    }
  });
  if (!thead) return 0;

  let firstTr: DefaultTreeAdapterTypes.Element | undefined;
  visitAll(thead, (n) => {
    if (!firstTr && isElement(n) && n.tagName.toLowerCase() === 'tr') {
      firstTr = n;
    }
  });
  if (!firstTr) return 0;

  let count = 0;
  for (const child of firstTr.childNodes) {
    if (isElement(child)) {
      const tag = child.tagName.toLowerCase();
      if (tag === 'th' || tag === 'td') {
        const spanRaw = Number(getAttr(child, 'colspan') ?? '1');
        count += Number.isFinite(spanRaw) && spanRaw >= 1 ? Math.floor(spanRaw) : 1;
      }
    }
  }
  return count;
}

function extractParentHrefs(parentHtml: string): Set<string> {
  const hrefs = new Set<string>();
  const ast = parse5.parse(parentHtml);
  visitAll(ast, (node) => {
    if (isElement(node) && node.tagName.toLowerCase() === 'a') {
      const href = getAttr(node, 'href');
      if (href) hrefs.add(href.trim());
    }
  });
  return hrefs;
}

export function compileStudyGuideSchemaValidator(
  schema: Record<string, unknown>,
): AjvValidator<StudyGuideManifest> {
  const Ajv2020 = require('ajv/dist/2020') as new (
    opts: Record<string, unknown>,
  ) => AjvInstance;
  const addFormats = require('ajv-formats') as (ajv: AjvInstance) => void;
  const ajv = new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true });
  addFormats(ajv);
  return ajv.compile<StudyGuideManifest>(schema);
}

export function validateStudyGuideEntry(params: {
  slugDirName: string;
  manifestRaw: unknown;
  bodyHtml: string;
  manifestPath: string;
  bodyPath: string;
  schema: Record<string, unknown>;
  graph?: ContentGraph;
  parentHtml?: string;
}): StudyGuideValidationResult {
  const {
    slugDirName,
    manifestRaw,
    bodyHtml,
    manifestPath,
    bodyPath,
    schema,
    graph,
    parentHtml,
  } = params;
  const errors: string[] = [];
  const warnings: string[] = [];
  const label = `_source/study/${slugDirName}`;

  let validateSchema: AjvValidator<StudyGuideManifest>;
  try {
    validateSchema = compileStudyGuideSchemaValidator(schema);
  } catch (err) {
    return {
      success: false,
      errors: [`study-guide.schema.json compile error: ${(err as Error).message}`],
      warnings,
    };
  }

  if (!validateSchema(manifestRaw)) {
    for (const err of validateSchema.errors ?? []) {
      const ptr = err.instancePath || '/';
      errors.push(`${label}/study.json${ptr === '/' ? '' : ptr}: ${err.message}`);
    }
    return { success: false, errors, warnings };
  }

  const manifest = manifestRaw;

  if (manifest.slug !== slugDirName) {
    errors.push(
      `${label}/study.json: slug("${manifest.slug}") must match directory name("${slugDirName}")`,
    );
  }

  const expectedRoute = `archive/study/${manifest.slug}.html`;
  if (manifest.route !== expectedRoute) {
    errors.push(
      `${label}/study.json: route("${manifest.route}") must be "${expectedRoute}"`,
    );
  }

  const allowedCategories = new Set(manifest.glossarySection.categories);
  for (const [termKey, entry] of Object.entries(manifest.glossary)) {
    if (!allowedCategories.has(entry.category)) {
      errors.push(
        `${label}/study.json: glossary.${termKey}.category("${entry.category}") is not listed in glossarySection.categories`,
      );
    }
  }

  if (graph) {
    const parentDoc = graph.documentsById.get(manifest.parentKnowledgeId);
    if (!parentDoc) {
      errors.push(
        `${label}/study.json: parentKnowledgeId("${manifest.parentKnowledgeId}") does not exist in catalog`,
      );
    } else if (parentDoc.category !== 'knowledge') {
      errors.push(
        `${label}/study.json: parentKnowledgeId("${manifest.parentKnowledgeId}") must have category "knowledge"`,
      );
    }
    if (parentDoc && parentHtml !== undefined) {
      const expectedHref = `../study/${manifest.slug}.html`;
      const hrefs = extractParentHrefs(parentHtml);
      const hasLink = [...hrefs].some(
        (href) => href === expectedHref || href.startsWith(`${expectedHref}#`) || href.startsWith(`${expectedHref}?`),
      );
      if (!hasLink) {
        errors.push(
          `${label}: parent knowledge document (${manifest.parentKnowledgeId}) must link to "${expectedHref}"`,
        );
      }
    }
  }

  // Detect raw forbidden outer tags even when parseFragment strips html/head/body
  const forbiddenTagMatch = bodyHtml.match(/<\s*(html|head|body|style|script)\b/i);
  if (forbiddenTagMatch) {
    errors.push(
      `${label}/body.html: forbidden <${forbiddenTagMatch[1]!.toLowerCase()}> tag found; body.html must be a pure chapter fragment`,
    );
  }

  const fragment = parse5.parseFragment(bodyHtml, { sourceCodeLocationInfo: true });

  // Validate top-level sections & extract TOC
  const topElements = fragment.childNodes.filter(isElement);
  let hasPart0 = false;
  const toc: StudyGuideTocItem[] = [];

  for (const el of topElements) {
    const tag = el.tagName.toLowerCase();
    const id = getAttr(el, 'id') ?? '';
    if (tag !== 'section' || !hasClass(el, 'chapter') || !/^part-[a-z0-9-]+$/.test(id)) {
      errors.push(
        `${label}/body.html: top-level element must be <section class="chapter" id="part-..."> (found <${tag} id="${id}">)`,
      );
      continue;
    }

    if (id === 'part-0') {
      hasPart0 = true;
      const layer = getAttr(el, 'data-layer');
      if (layer !== 'briefing') {
        errors.push(
          `${label}/body.html: #part-0 must declare data-layer="briefing" (found "${layer ?? ''}")`,
        );
      }
    }

    let headingText = '';
    visitAll(el, (n) => {
      if (!headingText && isElement(n) && n.tagName.toLowerCase() === 'h2') {
        headingText = extractTextContent(n).replace(/\s+/g, ' ').trim();
      }
    });
    const tocLabel = (getAttr(el, 'data-toc') ?? headingText).trim() || id;

    const children: StudyGuideTocChild[] = [];
    visitAll(el, (n) => {
      if (!isElement(n) || n.tagName.toLowerCase() !== 'h3') return;
      const subId = getAttr(n, 'id');
      if (!subId) return;
      if (getAttr(n, 'data-toc-skip') === 'true') return;
      const explicitToc = getAttr(n, 'data-toc');
      if (!explicitToc && !hasClass(n, 'sub-title')) return;
      const subText = extractTextContent(n).replace(/\s+/g, ' ').trim();
      children.push({
        id: subId,
        label: (explicitToc ?? subText).trim() || subId,
      });
    });

    toc.push({
      id,
      label: tocLabel,
      isSupplementary: id === 'part-0',
      children,
    });
  }

  if (!hasPart0) {
    errors.push(
      `${label}/body.html: required <section class="chapter" id="part-0" data-layer="briefing"> is missing`,
    );
  }

  // AST-wide checks: forbidden tags, duplicate/reserved IDs, data-layer, data-term, data-table --col-*
  const seenIds = new Set<string>();
  const usedTerms = new Set<string>();
  const glossaryKeys = new Set(Object.keys(manifest.glossary));

  visitAll(fragment, (node, ancestors) => {
    if (!isElement(node)) return;
    const tag = node.tagName.toLowerCase();

    if (FORBIDDEN_FRAGMENT_TAGS.has(tag)) {
      errors.push(`${label}/body.html: forbidden <${tag}> element in fragment`);
    }

    const id = getAttr(node, 'id');
    if (id !== undefined) {
      if (!id.trim()) {
        errors.push(`${label}/body.html: empty id attribute on <${tag}>`);
      } else {
        if (RESERVED_STUDY_SHELL_IDS.has(id)) {
          errors.push(
            `${label}/body.html: id="${id}" collides with reserved study reader shell ID`,
          );
        }
        if (seenIds.has(id)) {
          errors.push(`${label}/body.html: duplicate id="${id}"`);
        } else {
          seenIds.add(id);
        }
      }
    }

    const layer = getAttr(node, 'data-layer');
    if (layer !== undefined && !ALLOWED_STUDY_DATA_LAYERS.has(layer)) {
      errors.push(
        `${label}/body.html: unsupported data-layer="${layer}" on <${tag}> (allowed: ${[...ALLOWED_STUDY_DATA_LAYERS].join(', ')})`,
      );
    }

    if (tag === 'button' && hasClass(node, 'term-btn')) {
      const termKey = getAttr(node, 'data-term')?.trim() ?? '';
      if (!termKey) {
        errors.push(`${label}/body.html: button.term-btn is missing data-term attribute`);
      } else {
        usedTerms.add(termKey);
        if (!glossaryKeys.has(termKey)) {
          errors.push(
            `${label}/body.html: data-term="${termKey}" is not defined in study.json glossary`,
          );
        }
      }
    }

    if (tag === 'table' && hasClass(node, 'data-table')) {
      const colCount = countTableColumns(node);
      if (colCount >= 2) {
        const tableStyle = getAttr(node, 'style') ?? '';
        const wrapper = [...ancestors]
          .reverse()
          .find((a) => hasClass(a, 'table-wrapper'));
        const wrapperStyle = wrapper ? (getAttr(wrapper, 'style') ?? '') : '';
        const combinedStyle = `${wrapperStyle};${tableStyle}`;

        const missingCols: string[] = [];
        for (let col = 2; col <= colCount; col += 1) {
          const colRe = new RegExp(`--col-${col}\\s*:`);
          if (!colRe.test(combinedStyle)) {
            missingCols.push(`--col-${col}`);
          }
        }
        if (missingCols.length > 0) {
          errors.push(
            `${label}/body.html: .data-table (${colCount} columns) is missing mobile card column labels: ${missingCols.join(', ')}`,
          );
        }
      }
    }
  });

  for (const key of glossaryKeys) {
    if (!usedTerms.has(key)) {
      warnings.push(
        `${label}: glossary entry "${key}" is defined in study.json but not referenced by button.term-btn in body.html`,
      );
    }
  }

  return {
    success: errors.length === 0,
    data:
      errors.length === 0
        ? {
            manifest,
            bodyHtml,
            manifestPath,
            bodyPath,
            toc,
          }
        : undefined,
    errors,
    warnings,
  };
}
