/**
 * Unified runtime-agnostic Statement (성명서) module:
 * - Synthesizes body HTML from structured blocks (DocBlock[])
 * - Validates fragment AST strictly via parse5
 * - Computes print density from the single canonical scoring formula
 * - Builds archive/statement/<slug>.html catalog entries matching ContentGraph
 * Zero node:* imports (ADR-0001 / ADR-0004 / ADR-0008).
 */
import * as parse5 from 'parse5';
import type { DefaultTreeAdapterTypes } from 'parse5';

export const PRINT_DENSITIES = ['short', 'standard', 'long'] as const;
export type PrintDensity = (typeof PRINT_DENSITIES)[number];

export interface StatementMetrics {
  sectionCount: number;
  sectionTitleCount: number;
  paragraphCount: number;
  lineBreakCount: number;
  demandCount: number;
  closingRowCount: number;
  characterCount: number;
}

export interface StatementAnalysisResult {
  errors: string[];
  html: string;
  metrics: StatementMetrics;
  success: boolean;
}

export interface StatementBlockInput {
  blockId: string;
  kind: string;
  heading?: string;
  text?: string;
  items?: string[];
}

export interface StatementBuildResult {
  html: string;
  errors: string[];
  metrics?: StatementMetrics;
}

export interface StatementCatalogMetaInput {
  slug: string;
  summary: string;
  publishedOn: string;
  eventOn?: string;
  topicIds?: string[];
  titleLines?: string[];
}

export interface StatementCatalogEntry {
  id: string;
  category: 'statement';
  route: string;
  title: string;
  summary: string;
  dates: {
    publishedOn: string;
    modifiedOn: string;
    reviewedOn: string;
    eventOn: string;
  };
  workflow: {
    status: 'draft';
    visibility: 'unlisted';
  };
  topicIds: string[];
  evidence: {
    count: number;
    note: string;
    noteVisibility: 'private';
    sourceIds: string[];
    complete: boolean;
  };
  relatedDocumentIds: string[];
  displayOrder: number;
  presentation?: {
    print: {
      titleLines: string[];
    };
  };
}

const ALLOWED_TAGS = new Set([
  'section',
  'h2',
  'p',
  'div',
  'ol',
  'ul',
  'li',
  'strong',
  'em',
  'br',
  'a',
]);

const ALLOWED_CLASSES = new Set([
  'intro-section',
  'section-title',
  'body-text',
  'no-indent',
  'demands',
  'closing-block',
  'closing-highlight',
  'closing-text',
]);

type AstNode = DefaultTreeAdapterTypes.Node;
type AstElement = DefaultTreeAdapterTypes.Element;

export function isElement(node: AstNode): node is AstElement {
  return 'tagName' in node && typeof node.tagName === 'string';
}

export function getAttr(node: AstElement, name: string): string | undefined {
  return node.attrs.find((a) => a.name === name)?.value;
}

export function classNames(node: AstNode): string[] {
  if (!isElement(node)) return [];
  const raw = getAttr(node, 'class') ?? '';
  return raw.split(/\s+/).filter(Boolean);
}

export function hasClass(node: AstNode, cls: string): boolean {
  return classNames(node).includes(cls);
}

export function textContent(node: AstNode): string {
  if ('value' in node && node.nodeName === '#text') {
    return node.value;
  }
  if ('childNodes' in node && Array.isArray(node.childNodes)) {
    return node.childNodes.map((child) => textContent(child)).join('');
  }
  return '';
}

export function visitNodes(
  node: AstNode,
  callback: (node: AstNode, ancestors: AstElement[]) => void,
  ancestors: AstElement[] = [],
): void {
  callback(node, ancestors);
  if ('childNodes' in node && Array.isArray(node.childNodes)) {
    const nextAncestors = isElement(node) ? [...ancestors, node] : ancestors;
    for (const child of node.childNodes) {
      visitNodes(child, callback, nextAncestors);
    }
  }
}

export function escapeStatementHtml(value: string): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function textWithBreaksToHtml(text: string): string {
  return escapeStatementHtml(text.trim())
    .replace(/\*\*([^*\r\n]+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\r?\n/g, '<br>');
}

function splitParagraphs(text: string): string[] {
  return String(text ?? '')
    .split(/\r?\n\s*\r?\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

function emptyMetrics(): StatementMetrics {
  return {
    sectionCount: 0,
    sectionTitleCount: 0,
    paragraphCount: 0,
    lineBreakCount: 0,
    demandCount: 0,
    closingRowCount: 0,
    characterCount: 0,
  };
}

function collectFragmentMetrics(document: DefaultTreeAdapterTypes.DocumentFragment): StatementMetrics {
  const metrics = emptyMetrics();
  visitNodes(document, (node, ancestors) => {
    if (!isElement(node)) return;
    if (node.tagName === 'section') metrics.sectionCount += 1;
    if (node.tagName === 'h2' && hasClass(node, 'section-title')) {
      metrics.sectionTitleCount += 1;
    }
    if (node.tagName === 'p' && hasClass(node, 'body-text')) {
      metrics.paragraphCount += 1;
    }
    if (node.tagName === 'br') metrics.lineBreakCount += 1;
    if (
      node.tagName === 'li' &&
      node.parentNode &&
      isElement(node.parentNode) &&
      ['ol', 'ul'].includes(node.parentNode.tagName) &&
      ancestors.some((ancestor) => hasClass(ancestor, 'demands'))
    ) {
      metrics.demandCount += 1;
    }
    if (
      node.tagName === 'p' &&
      (hasClass(node, 'closing-highlight') || hasClass(node, 'closing-text'))
    ) {
      metrics.closingRowCount += 1;
    }
  });
  metrics.characterCount = textContent(document).replace(/\s+/g, '').length;
  return metrics;
}

export function analyzeStatementFragment(
  fragment: string,
  sourcePath = 'statement body fragment',
): StatementAnalysisResult {
  const source = String(fragment || '');
  const label = String(sourcePath);
  const errors: string[] = [];
  const metrics = emptyMetrics();
  const report = (message: string): void => {
    errors.push(`${label}: ${message}`);
  };

  if (!source.trim()) {
    report('statement body is empty');
    return { errors, html: '', metrics, success: false };
  }

  const document = parse5.parseFragment(source, { sourceCodeLocationInfo: true });
  const closingBlocks: AstElement[] = [];
  const closingParagraphs: AstElement[] = [];
  let demandBlockCount = 0;

  visitNodes(document, (node, ancestors) => {
    if (node.nodeName === '#comment' || node.nodeName === '#documentType') {
      report('contains unsupported comment or doctype markup');
    }
    if (!isElement(node)) return;

    if (!ALLOWED_TAGS.has(node.tagName)) {
      report(`contains unsupported <${node.tagName}> markup`);
    }
    for (const attribute of node.attrs) {
      if (node.tagName === 'a' && ['href', 'target', 'rel'].includes(attribute.name)) {
        continue;
      }
      if (attribute.name !== 'class') {
        report(`contains unsupported ${attribute.name} attribute on <${node.tagName}>`);
      }
    }
    if (node.tagName === 'a') {
      const hrefVal = getAttr(node, 'href');
      if (!hrefVal || !hrefVal.trim()) {
        report('<a> must have a non-empty href attribute');
      } else if (/^\s*(javascript|vbscript|data|blob|file):/i.test(hrefVal)) {
        report(`contains unsafe href attribute on <a> (${hrefVal})`);
      }
    }
    for (const cls of classNames(node)) {
      if (!ALLOWED_CLASSES.has(cls)) {
        report(`contains unsupported class: ${cls}`);
      }
    }

    if (node.tagName === 'section') metrics.sectionCount += 1;
    if (node.tagName === 'h2' && hasClass(node, 'section-title')) {
      metrics.sectionTitleCount += 1;
    }
    if (node.tagName === 'p' && hasClass(node, 'body-text')) {
      metrics.paragraphCount += 1;
    }
    if (node.tagName === 'br') metrics.lineBreakCount += 1;
    if (node.tagName === 'div' && hasClass(node, 'demands')) {
      demandBlockCount += 1;
    }
    if (
      node.tagName === 'li' &&
      node.parentNode &&
      isElement(node.parentNode) &&
      ['ol', 'ul'].includes(node.parentNode.tagName) &&
      ancestors.some((ancestor) => hasClass(ancestor, 'demands'))
    ) {
      metrics.demandCount += 1;
    }
    if (node.tagName === 'div' && hasClass(node, 'closing-block')) {
      closingBlocks.push(node);
    }
    if (
      node.tagName === 'p' &&
      (hasClass(node, 'closing-highlight') || hasClass(node, 'closing-text'))
    ) {
      closingParagraphs.push(node);
    }
  });

  metrics.characterCount = textContent(document).replace(/\s+/g, '').length;
  if (
    metrics.sectionCount < 1 ||
    metrics.sectionTitleCount < 1 ||
    metrics.paragraphCount < 1
  ) {
    report('must contain sections, section-title headings, and body-text paragraphs');
  }
  if (demandBlockCount > 1) {
    report('may contain at most one demands block');
  }
  if (demandBlockCount === 1 && metrics.demandCount < 1) {
    report('demands block must contain at least one list item');
  }

  if (closingBlocks.length !== 1) {
    report('must contain one closing block with highlights and one closing-text row');
  } else {
    const closingBlock = closingBlocks[0]!;
    if (closingBlock.parentNode !== document) {
      report('closing block must be a top-level element');
    }

    const children = closingBlock.childNodes;
    const closingRows = children.filter(isElement);
    const invalidClosingText = children.some(
      (node) =>
        node.nodeName === '#text' &&
        'value' in node &&
        String(node.value || '').trim().length > 0,
    );
    const validClosingRows = closingRows.every(
      (node) =>
        node.tagName === 'p' &&
        (hasClass(node, 'closing-highlight') || hasClass(node, 'closing-text')),
    );
    const closingTextRows = closingRows.filter((node) => hasClass(node, 'closing-text'));
    const lastClosingRow = closingRows[closingRows.length - 1];
    if (
      invalidClosingText ||
      !validClosingRows ||
      closingRows.length < 2 ||
      closingTextRows.length !== 1 ||
      !lastClosingRow ||
      !hasClass(lastClosingRow, 'closing-text')
    ) {
      report('closing block must end with one closing-text row after its highlights');
    }
    if (closingParagraphs.some((node) => node.parentNode !== closingBlock)) {
      report('closing rows must be direct children of the closing block');
    }
    metrics.closingRowCount = closingRows.length;

    const topLevelElements = document.childNodes.filter(isElement);
    const invalidTopLevelNode = document.childNodes.find((node) => {
      if (node.nodeName === '#text' && 'value' in node) {
        return String(node.value || '').trim().length > 0;
      }
      if (isElement(node) && node.tagName === 'section') return false;
      return node !== closingBlock;
    });
    if (
      invalidTopLevelNode ||
      topLevelElements[topLevelElements.length - 1] !== closingBlock
    ) {
      report('may contain only sections followed by the closing block at the top level');
    }
  }

  return {
    errors,
    html: parse5.serialize(document).trim(),
    metrics,
    success: errors.length === 0,
  };
}

export function inspectStatementFragment(
  fragment: string,
  sourcePath = 'statement body fragment',
): StatementAnalysisResult {
  const source = String(fragment || '');
  const label = String(sourcePath);
  if (!source.trim()) {
    throw new Error(
      `${label} must contain sections, section-title headings, and body-text paragraphs`,
    );
  }
  const analysis = analyzeStatementFragment(fragment, label);
  if (!analysis.success) {
    const first = analysis.errors[0] ?? 'invalid statement fragment';
    throw new Error(first.replace(`${label}: `, `${label} `));
  }
  return analysis;
}

export function normalizeTitleLines(
  title: string,
  titleLines?: string[],
): string[] {
  if (Array.isArray(titleLines) && titleLines.length > 0) {
    return titleLines;
  }
  return [title];
}

export function selectPrintDensity(
  metrics: StatementMetrics,
  title: string,
  titleLines?: string[],
): PrintDensity {
  const lines = normalizeTitleLines(title, titleLines);
  const titleChars = lines.join('').replace(/\s+/g, '').length;
  const extraTitleLines = Math.max(0, lines.length - 1);
  const score =
    metrics.characterCount +
    metrics.paragraphCount * 45 +
    metrics.lineBreakCount * 35 +
    metrics.sectionTitleCount * 120 +
    metrics.demandCount * 85 +
    metrics.closingRowCount * 60 +
    titleChars * 6 +
    extraTitleLines * 80;

  if (score <= 1400) return 'short';
  if (score <= 2800) return 'standard';
  return 'long';
}

function assembleStatementBlocks(blocks: StatementBlockInput[]): {
  sectionsHtml: string[];
  closingHtml: string;
  sectionTitleCount: number;
  paragraphCount: number;
  closingCount: number;
  errors: string[];
} {
  const errors: string[] = [];
  const sections: Array<{ html: string }> = [];
  let sectionTitleCount = 0;
  let paragraphCount = 0;
  let demandsCount = 0;
  let closingCount = 0;
  let closingHtml = '';

  for (const block of blocks) {
    if (block.kind === 'intro') {
      const paras = splitParagraphs(block.text ?? '');
      if (paras.length === 0) {
        errors.push('서두(intro) 블록의 본문이 비어 있습니다.');
        continue;
      }
      paragraphCount += paras.length;
      const body = paras
        .map((p) => `  <p class="body-text">${textWithBreaksToHtml(p)}</p>`)
        .join('\n');
      sections.push({
        html: `<section class="intro-section">\n${body}\n</section>`,
      });
      continue;
    }

    if (block.kind === 'section') {
      const heading = (block.heading ?? '').trim();
      const paras = splitParagraphs(block.text ?? '');
      if (!heading) {
        errors.push('본문 섹션(section)에는 소제목이 필요합니다.');
      }
      if (paras.length === 0) {
        errors.push(`본문 섹션(${heading || block.blockId})에 본문 문단이 필요합니다.`);
      }
      if (!heading || paras.length === 0) continue;

      sectionTitleCount += 1;
      paragraphCount += paras.length;
      const body = paras
        .map((p) => `  <p class="body-text">${textWithBreaksToHtml(p)}</p>`)
        .join('\n');
      sections.push({
        html: `<section>\n  <h2 class="section-title">${escapeStatementHtml(heading)}</h2>\n${body}\n</section>`,
      });
      continue;
    }

    if (block.kind === 'demands') {
      demandsCount += 1;
      if (demandsCount > 1) {
        errors.push('요구안(demands) 블록은 성명서당 최대 1개만 둘 수 있습니다.');
        continue;
      }
      const items = (block.items ?? []).map((it) => it.trim()).filter(Boolean);
      if (items.length === 0) {
        errors.push('요구안(demands) 블록에는 항목이 최소 1개 이상 필요합니다.');
        continue;
      }
      const heading = (block.heading ?? '').trim();
      const listHtml = [
        '  <div class="demands">',
        '    <ol>',
        ...items.map((item) => `      <li>${textWithBreaksToHtml(item)}</li>`),
        '    </ol>',
        '  </div>',
      ].join('\n');

      if (heading) {
        sectionTitleCount += 1;
        sections.push({
          html: `<section>\n  <h2 class="section-title">${escapeStatementHtml(heading)}</h2>\n${listHtml}\n</section>`,
        });
      } else if (sections.length > 0) {
        const last = sections[sections.length - 1]!;
        last.html = last.html.replace(/\n<\/section>$/, `\n\n${listHtml}\n</section>`);
      } else {
        errors.push('제목 없는 요구안(demands) 블록은 본문 섹션 뒤에 배치하거나 소제목을 입력해야 합니다.');
      }
      continue;
    }

    if (block.kind === 'closing') {
      closingCount += 1;
      if (closingCount > 1) {
        errors.push('맺음말(closing) 블록은 성명서당 정확히 1개만 둘 수 있습니다.');
        continue;
      }
      const highlights = (block.items ?? []).map((it) => it.trim()).filter(Boolean);
      const closingText = (block.text ?? '').trim();
      if (highlights.length === 0) {
        errors.push('맺음말(closing) 블록에는 강조 문구(items)가 최소 1줄 필요합니다.');
      }
      if (!closingText) {
        errors.push('맺음말(closing) 블록에는 마지막 맺음 문장(text)이 필요합니다.');
      }
      if (highlights.length > 0 && closingText) {
        closingHtml = [
          '<div class="closing-block">',
          ...highlights.map((line) => `  <p class="closing-highlight">${textWithBreaksToHtml(line)}</p>`),
          `  <p class="closing-text">${textWithBreaksToHtml(closingText)}</p>`,
          '</div>',
        ].join('\n');
      }
      continue;
    }

    errors.push(`성명서에서 지원하지 않는 블록 유형입니다: ${block.kind}`);
  }

  return {
    sectionsHtml: sections.map((s) => s.html),
    closingHtml,
    sectionTitleCount,
    paragraphCount,
    closingCount,
    errors,
  };
}

/**
 * Synthesizes statement body HTML from structured blocks and validates the resulting
 * fragment through the strict parse5 AST gate (ADR-0008).
 */
export function buildStatementBodyHtml(
  blocks: StatementBlockInput[],
  sourcePath = 'statement body fragment',
): StatementBuildResult {
  if (!Array.isArray(blocks) || blocks.length === 0) {
    return { html: '', errors: ['성명서 본문 블록이 비어 있습니다.'] };
  }

  const assembled = assembleStatementBlocks(blocks);
  const errors = [...assembled.errors];

  if (assembled.sectionsHtml.length < 1 || assembled.sectionTitleCount < 1 || assembled.paragraphCount < 1) {
    errors.push('성명서에는 소제목(section)과 본문 문단이 최소 1개 이상 필요합니다.');
  }
  if (assembled.closingCount !== 1 || !assembled.closingHtml) {
    errors.push('성명서 마지막에는 강조 문구와 맺음 문장을 포함한 맺음말(closing) 블록 1개가 필요합니다.');
  }

  if (errors.length > 0) {
    return { html: '', errors };
  }

  const html = [...assembled.sectionsHtml, assembled.closingHtml].join('\n\n');
  const analysis = analyzeStatementFragment(html, sourcePath);
  if (!analysis.success) {
    return { html: '', errors: analysis.errors };
  }

  return {
    html,
    errors: [],
    metrics: analysis.metrics,
  };
}

export function selectStatementPrintDensity(
  title: string,
  blocks: StatementBlockInput[],
  titleLines?: string[],
): PrintDensity {
  const built = buildStatementBodyHtml(blocks);
  if (built.metrics) {
    return selectPrintDensity(built.metrics, title, titleLines);
  }
  if (!Array.isArray(blocks) || blocks.length === 0) {
    return selectPrintDensity(emptyMetrics(), title, titleLines);
  }
  const assembled = assembleStatementBlocks(blocks);
  const partialHtml = [...assembled.sectionsHtml, assembled.closingHtml].filter(Boolean).join('\n\n');
  const metrics = partialHtml
    ? collectFragmentMetrics(parse5.parseFragment(partialHtml))
    : emptyMetrics();
  return selectPrintDensity(metrics, title, titleLines);
}

/**
 * Builds a ContentGraph-compliant catalog.json entry for an approved statement.
 * Route always lives under `archive/statement/<slug>.html` (matching CATEGORY_REGISTRY).
 */
export function buildStatementCatalogEntry(params: {
  title: string;
  meta: StatementCatalogMetaInput;
}): StatementCatalogEntry {
  const slug = params.meta.slug.trim();
  const publishedOn = params.meta.publishedOn.trim();
  const eventOn = (params.meta.eventOn ?? publishedOn).trim();
  const entry: StatementCatalogEntry = {
    id: `statement:${slug}`,
    category: 'statement',
    route: `archive/statement/${slug}.html`,
    title: params.title.trim(),
    summary: params.meta.summary.trim(),
    dates: {
      publishedOn,
      modifiedOn: publishedOn,
      reviewedOn: publishedOn,
      eventOn,
    },
    workflow: {
      status: 'draft',
      visibility: 'unlisted',
    },
    topicIds: Array.isArray(params.meta.topicIds) ? [...params.meta.topicIds] : [],
    evidence: {
      count: 0,
      note: '운영위원회 의결 완료 성명서',
      noteVisibility: 'private',
      sourceIds: [],
      complete: false,
    },
    relatedDocumentIds: [],
    displayOrder: 10,
  };
  if (Array.isArray(params.meta.titleLines) && params.meta.titleLines.length > 0) {
    entry.presentation = {
      print: {
        titleLines: params.meta.titleLines.map((l) => l.trim()).filter(Boolean),
      },
    };
  }
  return entry;
}
