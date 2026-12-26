/**
 * Pure, runtime-agnostic parse5 HTML AST helpers.
 * Zero node:* imports (ADR-0001 / ADR-0004 / ADR-0008).
 */
import * as parse5 from 'parse5';
import type { DefaultTreeAdapterTypes } from 'parse5';

export type AstNode = DefaultTreeAdapterTypes.Node;
export type AstElement = DefaultTreeAdapterTypes.Element;
export type AstDocument = DefaultTreeAdapterTypes.Document;
export type AstDocumentFragment = DefaultTreeAdapterTypes.DocumentFragment;

const STRUCTURAL_PARSE_ERROR_CODES = new Set<string>([
  'unexpected-solidus-in-tag',
  'unexpected-null-character',
  'abrupt-closing-of-empty-comment',
  'end-tag-with-attributes',
  'end-tag-with-trailing-solidus',
]);

export function isElement(node: AstNode): node is AstElement {
  return 'tagName' in node && typeof node.tagName === 'string';
}

export function getAttr(node: AstElement, name: string): string | undefined {
  const lower = name.toLowerCase();
  return node.attrs.find((a) => a.name.toLowerCase() === lower)?.value;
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
    return String(node.value ?? '');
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

export interface ParsedHtmlDocument {
  ast: AstDocument;
  parseErrors: string[];
}

export interface ParseHtmlDocumentOptions {
  includeLocations?: boolean;
}

/**
 * Single-pass parse5 document parse with structural error capture (line/col emitted without location tree overhead).
 */
export function parseHtmlDocument(
  html: string,
  options?: ParseHtmlDocumentOptions,
): ParsedHtmlDocument {
  const parseErrors: string[] = [];
  const ast = parse5.parse(html, {
    sourceCodeLocationInfo: Boolean(options?.includeLocations),
    onParseError: (err) => {
      if (STRUCTURAL_PARSE_ERROR_CODES.has(err.code)) {
        parseErrors.push(`L${err.startLine}:${err.startCol} ${err.code}`);
      }
    },
  });
  return { ast, parseErrors };
}
