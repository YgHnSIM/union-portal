import MarkdownIt from 'markdown-it';
import type Token from 'markdown-it/lib/token.mjs';

export interface MarkdownResidueIssue {
  code: 'unbalanced-strong-marker' | 'escaped-bracket-residue';
  line: number;
  column: number;
  message: string;
}

function isEscapedAt(value: string, index: number): boolean {
  let slashCount = 0;
  for (let cursor = index - 1; cursor >= 0 && value[cursor] === '\\'; cursor -= 1) {
    slashCount += 1;
  }
  return slashCount % 2 === 1;
}

function findTokenPositions(
  markdown: string,
  token: string,
): Array<{ index: number; line: number; column: number }> {
  const positions: Array<{ index: number; line: number; column: number }> = [];
  let line = 1;
  let column = 1;
  for (let index = 0; index < markdown.length; index += 1) {
    if (markdown[index] === '\n') {
      line += 1;
      column = 1;
      continue;
    }
    const isExactStrongMarker =
      token !== '**' ||
      (markdown[index - 1] !== '*' && markdown[index + token.length] !== '*');
    if (
      isExactStrongMarker &&
      markdown.startsWith(token, index) &&
      !isEscapedAt(markdown, index)
    ) {
      positions.push({ index, line, column });
      index += token.length - 1;
      column += token.length;
      continue;
    }
    column += 1;
  }
  return positions;
}

export function findMarkdownSyntaxResidues(markdown: string): MarkdownResidueIssue[] {
  const source = String(markdown || '');
  const issues: MarkdownResidueIssue[] = [];
  const strongMarkers = findTokenPositions(source, '**');
  if (strongMarkers.length % 2 === 1) {
    const marker = strongMarkers[strongMarkers.length - 1]!;
    issues.push({
      code: 'unbalanced-strong-marker',
      line: marker.line,
      column: marker.column,
      message: '짝이 맞지 않는 ** 강조 표시가 있습니다.',
    });
  }

  source.split(/\r?\n/).forEach((lineText, lineIndex) => {
    let offset = lineText.indexOf('\\[');
    while (offset !== -1) {
      issues.push({
        code: 'escaped-bracket-residue',
        line: lineIndex + 1,
        column: offset + 1,
        message: '화면에 남을 수 있는 \\[ 이스케이프 잔재가 있습니다.',
      });
      offset = lineText.indexOf('\\[', offset + 2);
    }
  });

  return issues;
}

export function sanitizeLinkUrl(value: string): string {
  const url = String(value || '').trim();
  if (!url) return '#';
  if (url.startsWith('//')) return '#';
  if (/^(https?:|mailto:|tel:)/i.test(url)) return url;
  if (
    /^[./#?A-Za-z0-9_%~가-힣-]/.test(url) &&
    !/^[a-z][a-z0-9+.-]*:/i.test(url)
  ) {
    return url;
  }
  return '#';
}

export function inlineTokenText(token: Token | undefined): string {
  if (!token) return '';
  if (token.type === 'text' || token.type === 'code_inline') return token.content;
  if (token.type === 'softbreak' || token.type === 'hardbreak') return ' ';
  if (token.type === 'image') return token.content || '';
  if (token.children) return token.children.map((c) => inlineTokenText(c)).join('');
  return '';
}

export interface SafeMarkdownItOptions {
  allowBr?: boolean;
  koreanStrongFix?: boolean;
}

export function createSafeMarkdownIt(options?: SafeMarkdownItOptions): MarkdownIt {
  const allowBr = Boolean(options?.allowBr);
  const koreanStrongFix = options?.koreanStrongFix ?? true;

  const md = new MarkdownIt({
    html: false,
    linkify: false,
    typographer: false,
  });

  if (allowBr) {
    md.inline.ruler.before('escape', 'safe_br', (state, silent) => {
      const match = state.src.slice(state.pos).match(/^<br\s*\/?>/i);
      if (!match) return false;
      if (!silent) state.push('hardbreak', 'br', 0);
      state.pos += match[0].length;
      return true;
    });
  }

  const defaultLinkOpen =
    md.renderer.rules.link_open ??
    ((tokens, index, mdOptions, _env, self) => self.renderToken(tokens, index, mdOptions));

  md.renderer.rules.link_open = (tokens, index, mdOptions, env, self) => {
    const token = tokens[index]!;
    const hrefIdx = token.attrIndex('href');
    if (hrefIdx >= 0 && token.attrs?.[hrefIdx]) {
      token.attrs[hrefIdx]![1] = sanitizeLinkUrl(token.attrs[hrefIdx]![1]);
    }
    token.attrJoin('class', 'content-link');
    token.attrSet('target', '_blank');
    token.attrSet('rel', 'noopener noreferrer');
    return defaultLinkOpen(tokens, index, mdOptions, env, self);
  };

  if (koreanStrongFix) {
    // Handle CommonMark flanking-delimiter misses on Korean particles after quoted/bracketed bold spans (e.g. **'표현'**의)
    md.core.ruler.after('inline', 'korean_strong_fix', (state) => {
      for (const blockToken of state.tokens) {
        if (blockToken.type !== 'inline' || !blockToken.children) continue;
        const nextChildren: Token[] = [];
        let changed = false;

        for (const child of blockToken.children) {
          if (child.type !== 'text' || !child.content.includes('**')) {
            nextChildren.push(child);
            continue;
          }
          const pattern = /\*\*([^*\n]+?)\*\*/g;
          let lastIndex = 0;
          let match: RegExpExecArray | null;
          while ((match = pattern.exec(child.content)) !== null) {
            changed = true;
            if (match.index > lastIndex) {
              const pre = new state.Token('text', '', 0);
              pre.content = child.content.slice(lastIndex, match.index);
              nextChildren.push(pre);
            }
            const open = new state.Token('strong_open', 'strong', 1);
            open.markup = '**';
            const inner = new state.Token('text', '', 0);
            inner.content = match[1]!;
            const close = new state.Token('strong_close', 'strong', -1);
            close.markup = '**';
            nextChildren.push(open, inner, close);
            lastIndex = match.index + match[0].length;
          }
          if (lastIndex < child.content.length) {
            const tail = new state.Token('text', '', 0);
            tail.content = child.content.slice(lastIndex);
            nextChildren.push(tail);
          }
        }

        if (changed) {
          blockToken.children = nextChildren;
        }
      }
    });
  }

  return md;
}
