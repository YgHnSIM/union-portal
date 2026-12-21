/**
 * File-system backed Metadata MD Vault (WORK_MD_ROOT, default G:\내 드라이브\work-md).
 * Enforces CQRS write-root guarantees:
 * - Existing `_cases/*.md` files are preserved on distill
 * - Existing docs with `reviewStatus: curated` are never overwritten unless `force: true`
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  parseDecisionMarkdown,
  serializeDecisionMarkdown,
} from '../domain/decision-markdown.js';
import type {
  CaseDossierFrontmatter,
  CaseDossierRecord,
  DecisionActionItem,
  IngestManifest,
  VaultDocRecord,
  WorkDocFrontmatter,
} from '../domain/decision-ontology.js';
import type { WorkMdVault } from './decision-repositories.js';

function assertSafeRelPath(rootDir: string, relPosix: string): string {
  const norm = relPosix.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!norm || norm.includes('\0') || norm.split('/').some((s) => s === '..')) {
    throw new Error(`Unsafe vault path: ${relPosix}`);
  }
  const abs = path.resolve(rootDir, ...norm.split('/'));
  const rel = path.relative(rootDir, abs);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Vault path escapes rootDir: ${relPosix}`);
  }
  return abs;
}

export class LocalWorkMdVault implements WorkMdVault {
  public readonly rootDir: string;

  constructor(rootDir: string) {
    this.rootDir = path.resolve(rootDir);
  }

  private async walkMd(subDir: string): Promise<string[]> {
    const start = path.join(this.rootDir, subDir);
    const out: string[] = [];
    const visit = async (cur: string): Promise<void> => {
      let entries;
      try {
        entries = await fs.readdir(cur, { withFileTypes: true });
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw err;
      }
      for (const entry of entries) {
        const abs = path.join(cur, entry.name);
        if (entry.isDirectory()) await visit(abs);
        else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
          out.push(path.relative(this.rootDir, abs).replace(/\\/g, '/'));
        }
      }
    };
    await visit(start);
    return out.sort((a, b) => a.localeCompare(b, 'ko'));
  }

  async listCases(): Promise<CaseDossierRecord[]> {
    const relPaths = await this.walkMd('_cases');
    const records: CaseDossierRecord[] = [];
    for (const relPath of relPaths) {
      const abs = assertSafeRelPath(this.rootDir, relPath);
      const raw = await fs.readFile(abs, 'utf8');
      const parsed = parseDecisionMarkdown<CaseDossierFrontmatter>(raw, relPath);
      records.push({ relPath, frontmatter: parsed.frontmatter, body: parsed.body });
    }
    return records;
  }

  async readCase(caseId: string): Promise<CaseDossierRecord | null> {
    const cases = await this.listCases();
    return cases.find((c) => c.frontmatter.id === caseId) ?? null;
  }

  async writeCaseIfMissing(record: CaseDossierRecord): Promise<boolean> {
    const abs = assertSafeRelPath(this.rootDir, record.relPath);
    try {
      await fs.access(abs);
      return false;
    } catch {
      await fs.mkdir(path.dirname(abs), { recursive: true });
      await fs.writeFile(
        abs,
        serializeDecisionMarkdown(record.frontmatter, record.body),
        'utf8',
      );
      return true;
    }
  }

  async saveCase(record: CaseDossierRecord): Promise<void> {
    const abs = assertSafeRelPath(this.rootDir, record.relPath);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(
      abs,
      serializeDecisionMarkdown(record.frontmatter, record.body),
      'utf8',
    );
  }

  async upsertCaseAction(
    caseId: string,
    action: DecisionActionItem,
  ): Promise<CaseDossierRecord> {
    const existing = await this.readCase(caseId);
    if (!existing) {
      throw new Error(`사안 마스터 문서를 찾을 수 없습니다: ${caseId}`);
    }
    const nextActions = [...existing.frontmatter.actions];
    const idx = nextActions.findIndex((a) => a.actionId === action.actionId);
    if (idx >= 0) nextActions[idx] = action;
    else nextActions.push(action);

    const updated: CaseDossierRecord = {
      ...existing,
      frontmatter: {
        ...existing.frontmatter,
        updatedOn: new Date().toISOString().slice(0, 10),
        actions: nextActions,
      },
    };
    await this.saveCase(updated);
    return updated;
  }

  async addSuppressedEdge(
    caseId: string,
    edgeId: string,
  ): Promise<CaseDossierRecord> {
    const existing = await this.readCase(caseId);
    if (!existing) {
      throw new Error(`사안 마스터 문서를 찾을 수 없습니다: ${caseId}`);
    }
    const suppressed = new Set(existing.frontmatter.suppressedEdgeIds);
    suppressed.add(edgeId);
    const updated: CaseDossierRecord = {
      ...existing,
      frontmatter: {
        ...existing.frontmatter,
        updatedOn: new Date().toISOString().slice(0, 10),
        suppressedEdgeIds: [...suppressed].sort(),
      },
    };
    await this.saveCase(updated);
    return updated;
  }

  async listDocs(): Promise<VaultDocRecord[]> {
    const relPaths = await this.walkMd('docs');
    const records: VaultDocRecord[] = [];
    for (const relPath of relPaths) {
      const abs = assertSafeRelPath(this.rootDir, relPath);
      const raw = await fs.readFile(abs, 'utf8');
      const parsed = parseDecisionMarkdown<WorkDocFrontmatter>(raw, relPath);
      records.push({ relPath, frontmatter: parsed.frontmatter, body: parsed.body });
    }
    return records;
  }

  async readDocByRelPath(relPath: string): Promise<VaultDocRecord | null> {
    const abs = assertSafeRelPath(this.rootDir, relPath);
    try {
      const raw = await fs.readFile(abs, 'utf8');
      const parsed = parseDecisionMarkdown<WorkDocFrontmatter>(raw, relPath);
      return { relPath, frontmatter: parsed.frontmatter, body: parsed.body };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
  }

  async readDocById(docId: string): Promise<VaultDocRecord | null> {
    const docs = await this.listDocs();
    return docs.find((d) => d.frontmatter.id === docId) ?? null;
  }

  async writeDoc(
    record: VaultDocRecord,
    options?: { force?: boolean },
  ): Promise<'written' | 'skipped_curated'> {
    const abs = assertSafeRelPath(this.rootDir, record.relPath);
    if (!options?.force) {
      try {
        const existingRaw = await fs.readFile(abs, 'utf8');
        const parsed = parseDecisionMarkdown<WorkDocFrontmatter>(existingRaw, record.relPath);
        if (parsed.frontmatter?.reviewStatus === 'curated') {
          return 'skipped_curated';
        }
        // Preserve user-curated repliesTo even when auto-updating if previously set
        if (Array.isArray(parsed.frontmatter?.repliesTo) && parsed.frontmatter.repliesTo.length > 0 && record.frontmatter.repliesTo.length === 0) {
          record.frontmatter.repliesTo = parsed.frontmatter.repliesTo;
        }
      } catch {
        // Not present yet or unparseable -> overwrite safely
      }
    }
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(
      abs,
      serializeDecisionMarkdown(record.frontmatter, record.body),
      'utf8',
    );
    return 'written';
  }

  async readManifest(): Promise<IngestManifest | null> {
    const abs = path.join(this.rootDir, '_index', 'ingest-manifest.json');
    try {
      const raw = await fs.readFile(abs, 'utf8');
      return JSON.parse(raw) as IngestManifest;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
  }

  async writeManifest(manifest: IngestManifest): Promise<void> {
    const abs = path.join(this.rootDir, '_index', 'ingest-manifest.json');
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  }
}
