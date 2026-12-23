import YAML from 'yaml';

export interface ParseYamlFrontmatterOptions {
  required?: boolean;
  requireObject?: boolean;
  sourceLabel?: string;
  missingErrorMessage?: string;
  stripLeadingBlankLine?: boolean;
}

export function parseYamlFrontmatter<T = Record<string, unknown>>(
  rawText: string,
  options?: ParseYamlFrontmatterOptions,
): { frontmatter: T; body: string } {
  const sourceLabel = options?.sourceLabel ?? 'document.md';
  const cleaned = String(rawText ?? '').replace(/^\uFEFF/, '');
  const match = cleaned.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) {
    if (options?.required) {
      throw new Error(
        options.missingErrorMessage ??
          `${sourceLabel}: YAML frontmatter (---) is missing`,
      );
    }
    return { frontmatter: {} as T, body: cleaned };
  }
  const doc = YAML.parseDocument(match[1]!, { uniqueKeys: true, prettyErrors: true });
  if (doc.errors.length > 0) {
    throw new Error(
      `${sourceLabel}: YAML parse error: ${doc.errors.map((e) => e.message).join('; ')}`,
    );
  }
  const raw = doc.toJS({ maxAliasCount: 0 });
  if (
    options?.requireObject &&
    (typeof raw !== 'object' || raw === null || Array.isArray(raw))
  ) {
    throw new Error(`${sourceLabel}: frontmatter must be a mapping`);
  }
  let body = cleaned.slice(match[0].length);
  if (options?.stripLeadingBlankLine) {
    body = body.replace(/^\r?\n/, '');
  }
  return {
    frontmatter: (raw ?? {}) as T,
    body,
  };
}

export function serializeYamlFrontmatter(frontmatter: unknown, body: string): string {
  const yamlText = YAML.stringify(frontmatter, { lineWidth: 0 });
  const cleanBody = body.replace(/^\uFEFF/, '').trimStart();
  return `---\n${yamlText}---\n\n${cleanBody}${cleanBody.endsWith('\n') ? '' : '\n'}`;
}
