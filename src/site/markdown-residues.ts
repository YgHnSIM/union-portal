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
