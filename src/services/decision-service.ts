/**
 * Local Decision Support facade wrapping the runtime-agnostic DecisionWorkbench
 * with local-only distill, auditMd, sync, and optional brief file saving.
 * Depends strictly on abstract ports (ADR-0001 / ADR-0005 / ADR-0010).
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  DecisionWorkbench,
  type CaseWorkspaceData,
  type DecisionOverview,
} from '../decision/workbench.js';
import {
  redactVaultDoc,
  type OpCommitteeQuorumInfo,
  type RenderedBrief,
} from '../domain/decision-engine.js';
import {
  validateWorkDocFrontmatter,
  type ActionStatus,
  type BriefMode,
  type DateCandidate,
  type DateCandidateSource,
  type DatePrecision,
  type DateStatus,
  type DecisionActionItem,
  type DocRole,
  type ExtractMethod,
  type KgEdge,
  type KgNode,
  type KgNodeKind,
  type NormTier,
  type VaultDocRecord,
  type VisibilityTier,
  type WorkDocFrontmatter,
} from '../domain/decision-ontology.js';
import { isActiveOrganMembership, summarizeOrganQuorum } from '../domain/organ-governance.js';
import type { ContentSource } from '../storage/content-source.js';
import type {
  DecisionRepositories,
  KgChunkSearchHit,
  KgSyncRunStats,
  WorkMdVault,
  WorkRawSource,
} from '../storage/decision-repositories.js';
import {
  auditDecisionVaultAndGraph,
  auditMdVault,
  distillWorkToMdVault,
  type DistillResult,
  type FullDecisionAuditReport,
  type VaultAuditReport,
} from './decision-distill.js';
import { syncDecisionGraph, type ReadOnlyUnionPorts } from './decision-sync.js';

export type { CaseWorkspaceData, DecisionOverview, FullDecisionAuditReport };

export interface DocDateUpdateInput {
  docId: string;
  issuedOn: string | null;
  datePrecision: DatePrecision;
  dateStatus: DateStatus;
  candidateSource?: DateCandidateSource;
}

export interface UndatedDocEntry {
  docId: string;
  relPath: string;
  title: string;
  vaultAxis: string;
  sourceFolder: string;
  caseIds: string[];
  docRole: DocRole;
  extractMethod: ExtractMethod;
  datePrecision: DatePrecision;
  dateStatus: DateStatus;
  dateCandidates: DateCandidate[];
  summary: string;
  preview: string;
}

export interface CloudPushState {
  lastPushedAt: string | null;
  lastPushedSyncRunId: string | null;
  hasUnpushedChanges: boolean;
}

const DEFAULT_LOCK_TIMEOUT_MS = 10_000;
const DEFAULT_LOCK_STALE_MS = 120_000;

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code !== 'ESRCH';
  }
}

export class DecisionService {
  readonly workbench: DecisionWorkbench;
  private readonly lockAls = new AsyncLocalStorage<boolean>();
  private writeTail: Promise<void> = Promise.resolve();
  private readonly lockPath: string;
  private readonly lockTimeoutMs: number;
  private readonly lockStaleMs: number;
  private readonly pushStatePath: string;

  constructor(
    private readonly deps: {
      projectRoot: string;
      decisionRepos: DecisionRepositories;
      mdVault: WorkMdVault;
      contentSource: ContentSource;
      rawSource?: WorkRawSource | null;
      unionRepos?: ReadOnlyUnionPorts | null;
      lockTimeoutMs?: number;
      lockStaleMs?: number;
    },
  ) {
    this.lockPath = path.join(deps.projectRoot, 'data', 'local', '.decision-write.lock');
    this.pushStatePath = path.join(deps.projectRoot, 'data', 'local', 'cloud-push-state.json');
    this.lockTimeoutMs = deps.lockTimeoutMs ?? DEFAULT_LOCK_TIMEOUT_MS;
    this.lockStaleMs = deps.lockStaleMs ?? DEFAULT_LOCK_STALE_MS;

    this.workbench = new DecisionWorkbench({
      listNodes: (filter) => deps.decisionRepos.listNodes(filter),
      listEdges: (filter) => deps.decisionRepos.listEdges(filter),
      searchNodes: (query, filter) => deps.decisionRepos.searchNodes(query, filter),
      searchChunks: (query, limit) => deps.decisionRepos.searchChunks(query, limit),
      getLatestSyncRun: () => deps.decisionRepos.getLatestSyncRun(),
      readDoc: (docId) => deps.mdVault.readDocById(docId),
      getOpCommitteeQuorum: async () => {
        if (!deps.unionRepos) return null;
        const memberships = await deps.unionRepos.organs.listMemberships({
          organCode: 'OP_COMMITTEE',
        });
        const active = memberships.filter((m) => isActiveOrganMembership(m));
        if (active.length === 0) return null;
        return summarizeOrganQuorum(active);
      },
      getDirectoryBundle: async () => {
        if (!deps.unionRepos?.people) return null;
        return deps.unionRepos.people.getDirectoryBundle();
      },
      upsertCaseAction: async (normCaseId, action) => this.upsertCaseAction(normCaseId, action),
      patchCaseActionStatus: async (normCaseId, actionId, status, updatedAt) =>
        this.patchCaseActionStatus(normCaseId, actionId, status, updatedAt),
      suppressEdge: async (normCaseId, edgeId) => this.suppressEdge(normCaseId, edgeId),
      restoreSuppressedEdge: async (normCaseId, edgeId) =>
        this.restoreSuppressedEdge(normCaseId, edgeId),
      listSuppressedEdges: () => this.listSuppressedEdges(),
      listUndatedDocs: (filter) => this.listUndatedDocs(filter),
      setDocDates: (entries, options) => this.setDocDates(entries, options),
      getCloudPushState: () => this.getCloudPushState(),
      runFullAudit: (options) => this.runFullAudit(options),
    });
  }

  private async tryReclaimStaleLock(): Promise<boolean> {
    try {
      const stat = await fs.stat(this.lockPath);
      const ageMs = Date.now() - stat.mtimeMs;
      let pid: number | null = null;
      try {
        const raw = await fs.readFile(this.lockPath, 'utf8');
        const parsed = JSON.parse(raw) as { pid?: unknown };
        if (typeof parsed.pid === 'number') pid = parsed.pid;
      } catch {
        // Malformed lock content falls back to age-based stale check
      }
      const isDead = pid !== null && !isProcessAlive(pid);
      if (isDead || ageMs > this.lockStaleMs) {
        await fs.unlink(this.lockPath).catch(() => {});
        return true;
      }
      return false;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return true;
      return false;
    }
  }

  private async acquireNtfsLock(): Promise<void> {
    await fs.mkdir(path.dirname(this.lockPath), { recursive: true });
    const deadline = Date.now() + this.lockTimeoutMs;
    let attempt = 0;
    while (true) {
      try {
        const handle = await fs.open(this.lockPath, 'wx');
        try {
          await handle.writeFile(
            JSON.stringify({ pid: process.pid, acquiredAt: new Date().toISOString() }),
            'utf8',
          );
        } finally {
          await handle.close();
        }
        return;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
        const reclaimed = await this.tryReclaimStaleLock();
        if (reclaimed) continue;
        if (Date.now() >= deadline) {
          throw new Error(
            `로컬 의사결정 쓰기 락 획득 시간 초과(${this.lockTimeoutMs}ms): ${this.lockPath}`,
          );
        }
        const delayMs = Math.min(50 + attempt * 25, 150);
        attempt += 1;
        await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }

  private async withWriteLock<T>(fn: () => Promise<T>): Promise<T> {
    if (this.lockAls.getStore() === true) {
      return fn();
    }
    const prev = this.writeTail;
    let releaseQueue!: () => void;
    this.writeTail = new Promise<void>((resolve) => {
      releaseQueue = resolve;
    });
    await prev;
    try {
      await this.acquireNtfsLock();
      try {
        return await this.lockAls.run(true, fn);
      } finally {
        await fs.unlink(this.lockPath).catch(() => {});
      }
    } finally {
      releaseQueue();
    }
  }

  async distill(options?: { force?: boolean }): Promise<DistillResult> {
    if (!this.deps.rawSource) {
      throw new Error('원본 Work 폴더 소스(WORK_RAW_ROOT)가 설정되지 않았습니다.');
    }
    return this.withWriteLock(() =>
      distillWorkToMdVault({
        rawSource: this.deps.rawSource!,
        mdVault: this.deps.mdVault,
        force: options?.force,
      }),
    );
  }

  async auditMd(): Promise<VaultAuditReport> {
    return auditMdVault({
      rawSource: this.deps.rawSource ?? undefined,
      mdVault: this.deps.mdVault,
    });
  }

  async runFullAudit(options?: { runSync?: boolean }): Promise<FullDecisionAuditReport> {
    if (options?.runSync) {
      await this.sync();
    }
    return auditDecisionVaultAndGraph({
      rawSource: this.deps.rawSource ?? undefined,
      mdVault: this.deps.mdVault,
      contentSource: this.deps.contentSource,
      unionRepos: this.deps.unionRepos,
    });
  }

  async sync(): Promise<KgSyncRunStats> {
    return this.withWriteLock(() =>
      syncDecisionGraph({
        projectRoot: this.deps.projectRoot,
        mdVault: this.deps.mdVault,
        decisionRepos: this.deps.decisionRepos,
        contentSource: this.deps.contentSource,
        unionRepos: this.deps.unionRepos,
      }),
    );
  }

  getOpCommitteeQuorum(): Promise<OpCommitteeQuorumInfo | null> {
    return this.workbench.getOpCommitteeQuorum();
  }

  getOverview(todayIso?: string): Promise<DecisionOverview> {
    return this.workbench.getOverview(todayIso);
  }

  getCaseWorkspace(
    caseId: string,
    optionsOrTodayIso?: string | { todayIso?: string; tiers?: VisibilityTier[] },
  ): Promise<CaseWorkspaceData | null> {
    return this.workbench.getCaseWorkspace(caseId, optionsOrTodayIso);
  }

  async getCloudPushState(): Promise<CloudPushState> {
    let lastPushedAt: string | null = null;
    let lastPushedSyncRunId: string | null = null;
    try {
      const raw = await fs.readFile(this.pushStatePath, 'utf8');
      const parsed = JSON.parse(raw) as {
        lastPushedAt?: unknown;
        lastPushedSyncRunId?: unknown;
      };
      if (typeof parsed.lastPushedAt === 'string' && parsed.lastPushedAt.trim()) {
        lastPushedAt = parsed.lastPushedAt;
      }
      if (typeof parsed.lastPushedSyncRunId === 'string' && parsed.lastPushedSyncRunId.trim()) {
        lastPushedSyncRunId = parsed.lastPushedSyncRunId;
      } else if (typeof parsed.lastPushedSyncRunId === 'number') {
        lastPushedSyncRunId = String(parsed.lastPushedSyncRunId);
      }
    } catch {
      lastPushedAt = null;
      lastPushedSyncRunId = null;
    }

    const latest = await this.deps.decisionRepos.getLatestSyncRun();
    const hasUnpushedChanges = Boolean(
      latest && (!lastPushedAt || latest.syncedAt > lastPushedAt),
    );
    return { lastPushedAt, lastPushedSyncRunId, hasUnpushedChanges };
  }

  searchKnowledge(params: {
    query: string;
    caseId?: string;
    kind?: KgNodeKind;
    limit?: number;
    redactPii?: boolean;
    tiers?: VisibilityTier[];
  }): Promise<{
    nodes: KgNode[];
    coreNodes: KgNode[];
    promotedNodes: KgNode[];
    promotedCount: number;
    chunks: KgChunkSearchHit[];
  }> {
    return this.workbench.searchKnowledge(params);
  }

  getSubgraph(params: {
    seedId: string;
    hops?: number;
    kinds?: KgNodeKind[];
    maxNodes?: number;
    tiers?: VisibilityTier[];
    todayIso?: string;
  }): Promise<{ nodes: KgNode[]; edges: KgEdge[] }> {
    return this.workbench.getSubgraph(params);
  }

  lookupNorms(params: {
    query?: string;
    tier?: NormTier;
    articleNo?: string;
  }) {
    return this.workbench.lookupNorms(params);
  }

  queryCouncilAndTerms(params: {
    query?: string;
    resolutionStatus?: string;
    principalOnly?: boolean;
    caseId?: string;
    termCategory?: string;
  }) {
    return this.workbench.queryCouncilAndTerms(params);
  }

  readVaultDoc(
    docId: string,
    options?: { redactPii?: boolean },
  ): Promise<VaultDocRecord | null> {
    return this.workbench.readVaultDoc(docId, options);
  }

  async upsertCaseAction(caseId: string, action: DecisionActionItem): Promise<KgSyncRunStats> {
    const normCaseId = caseId.startsWith('case:') ? caseId : `case:${caseId}`;
    return this.withWriteLock(async () => {
      await this.deps.mdVault.upsertCaseAction(normCaseId, action);
      return this.sync();
    });
  }

  async patchCaseActionStatus(
    caseId: string,
    actionId: string,
    status: ActionStatus,
    updatedAt = new Date().toISOString(),
  ): Promise<KgSyncRunStats> {
    const normCaseId = caseId.startsWith('case:') ? caseId : `case:${caseId}`;
    return this.withWriteLock(async () => {
      await this.deps.mdVault.patchCaseActionStatus(normCaseId, actionId, status, updatedAt);
      return this.sync();
    });
  }

  async suppressEdge(caseId: string, edgeId: string): Promise<KgSyncRunStats> {
    const normCaseId = caseId.startsWith('case:') ? caseId : `case:${caseId}`;
    return this.withWriteLock(async () => {
      const existingEdges = await this.deps.decisionRepos.listEdges();
      const target = existingEdges.find((e) => e.edgeId === edgeId);
      if (target && target.origin === 'curated') {
        throw new Error(`수동 교정(curated) 관계는 숨길 수 없습니다: ${edgeId}`);
      }
      await this.deps.mdVault.addSuppressedEdge(normCaseId, edgeId);
      return this.sync();
    });
  }

  async restoreSuppressedEdge(caseId: string, edgeId: string): Promise<KgSyncRunStats> {
    const normCaseId = caseId.startsWith('case:') ? caseId : `case:${caseId}`;
    return this.withWriteLock(async () => {
      await this.deps.mdVault.removeSuppressedEdge(normCaseId, edgeId);
      return this.sync();
    });
  }

  async listSuppressedEdges(): Promise<Array<{ caseId: string; caseTitle: string; edgeId: string }>> {
    const cases = await this.deps.mdVault.listCases();
    const out: Array<{ caseId: string; caseTitle: string; edgeId: string }> = [];
    for (const c of cases) {
      for (const edgeId of c.frontmatter.suppressedEdgeIds) {
        out.push({
          caseId: c.frontmatter.id,
          caseTitle: c.frontmatter.title,
          edgeId,
        });
      }
    }
    return out.sort(
      (a, b) =>
        a.caseId.localeCompare(b.caseId, 'ko') || a.edgeId.localeCompare(b.edgeId, 'ko'),
    );
  }

  async listUndatedDocs(filter?: {
    caseId?: string;
    docRole?: DocRole;
    limit?: number;
    redactPii?: boolean;
  }): Promise<UndatedDocEntry[]> {
    const normCaseId = filter?.caseId
      ? filter.caseId.startsWith('case:')
        ? filter.caseId
        : `case:${filter.caseId}`
      : null;
    const limit = Math.max(1, Math.min(filter?.limit ?? 50, 200));
    const docs = await this.deps.mdVault.listDocs();
    const filtered = docs
      .filter(
        (d) =>
          d.frontmatter.datePrecision === 'undated' &&
          d.frontmatter.dateStatus !== 'confirmed_undated',
      )
      .filter((d) => (!normCaseId ? true : d.frontmatter.caseIds.includes(normCaseId)))
      .filter((d) => (!filter?.docRole ? true : d.frontmatter.docRole === filter.docRole))
      .slice(0, limit);

    const directoryBundle =
      filter?.redactPii && this.deps.unionRepos?.people
        ? await this.deps.unionRepos.people.getDirectoryBundle()
        : null;

    return filtered.map((rawDoc) => {
      const doc = filter?.redactPii ? redactVaultDoc(rawDoc, directoryBundle) : rawDoc;
      const fm = doc.frontmatter;
      return {
        docId: fm.id,
        relPath: doc.relPath,
        title: fm.title,
        vaultAxis: fm.vaultAxis,
        sourceFolder: fm.sourceFolder,
        caseIds: [...fm.caseIds],
        docRole: fm.docRole,
        extractMethod: fm.extractMethod,
        datePrecision: fm.datePrecision,
        dateStatus: fm.dateStatus ?? 'inferred',
        dateCandidates: fm.dateCandidates ? [...fm.dateCandidates] : [],
        summary: fm.summary,
        preview: doc.body.slice(0, 400),
      };
    });
  }

  async setDocDates(
    entries: ReadonlyArray<DocDateUpdateInput>,
    options?: { sync?: boolean },
  ): Promise<{ updatedCount: number; synced: boolean; stats: KgSyncRunStats | null }> {
    if (!Array.isArray(entries) || entries.length === 0) {
      throw new Error('변경할 문서 날짜 목록이 비어 있습니다.');
    }
    if (entries.length > 50) {
      throw new Error('한 번에 최대 50건까지만 날짜를 변경할 수 있습니다.');
    }
    const seenIds = new Set<string>();
    for (const entry of entries) {
      if (!entry.docId || !entry.docId.trim()) {
        throw new Error('docId가 비어 있는 항목이 있습니다.');
      }
      if (seenIds.has(entry.docId)) {
        throw new Error(`중복된 docId가 포함되어 있습니다: ${entry.docId}`);
      }
      seenIds.add(entry.docId);
      if (entry.candidateSource === 'raw_mtime_ref_only') {
        throw new Error(
          `원본 파일 수정시각(raw_mtime_ref_only)은 참고용이며 자동 확정할 수 없습니다: ${entry.docId}`,
        );
      }
      if (entry.dateStatus !== 'confirmed' && entry.dateStatus !== 'confirmed_undated') {
        throw new Error(
          `dateStatus는 confirmed 또는 confirmed_undated여야 합니다: ${entry.docId} (${String(entry.dateStatus)})`,
        );
      }
    }

    return this.withWriteLock(async () => {
      // All-or-nothing pre-resolution and frontmatter validation before any disk write
      const resolved: Array<{ relPath: string; entry: DocDateUpdateInput }> = [];
      const validationErrors: string[] = [];
      for (const entry of entries) {
        const node = await this.deps.decisionRepos.findNode(entry.docId);
        let relPath = typeof node?.props.relPath === 'string' ? node.props.relPath : null;
        if (!relPath) {
          const doc = await this.deps.mdVault.readDocById(entry.docId);
          relPath = doc?.relPath ?? null;
        }
        if (!relPath) {
          validationErrors.push(`${entry.docId}: 볼트 문서를 찾을 수 없습니다.`);
          continue;
        }
        const existing = await this.deps.mdVault.readDocByRelPath(relPath);
        if (!existing) {
          validationErrors.push(`${entry.docId}: 파일을 읽을 수 없습니다 (${relPath}).`);
          continue;
        }
        const { dateCandidates: _dropCandidates, ...rest } = existing.frontmatter;
        const candidateFm: WorkDocFrontmatter = {
          ...rest,
          issuedOn: entry.issuedOn,
          datePrecision: entry.datePrecision,
          dateStatus: entry.dateStatus,
        };
        const check = validateWorkDocFrontmatter(candidateFm);
        if (!check.valid) {
          validationErrors.push(`${entry.docId}: ${check.errors.join(', ')}`);
          continue;
        }
        resolved.push({ relPath, entry });
      }
      if (validationErrors.length > 0) {
        throw new Error(`날짜 일괄 변경 사전 검증 실패: ${validationErrors.join(' | ')}`);
      }

      for (const item of resolved) {
        await this.deps.mdVault.updateDocFrontmatterByRelPath(item.relPath, (fm) => {
          const { dateCandidates: _dropCandidates, ...rest } = fm;
          return {
            ...rest,
            issuedOn: item.entry.issuedOn,
            datePrecision: item.entry.datePrecision,
            dateStatus: item.entry.dateStatus,
          };
        });
      }

      if (options?.sync === false) {
        return { updatedCount: resolved.length, synced: false, stats: null };
      }
      const stats = await this.sync();
      return { updatedCount: resolved.length, synced: true, stats };
    });
  }

  async saveBriefToDisk(
    brief: RenderedBrief,
    outPath: string,
  ): Promise<{ savedMarkdownPath: string; savedHtmlPath: string }> {
    const absOut = path.resolve(outPath);
    await fs.mkdir(path.dirname(absOut), { recursive: true });
    const mdPath = absOut.endsWith('.md') ? absOut : `${absOut}.md`;
    const htmlPath = absOut.endsWith('.html') ? absOut : `${mdPath.slice(0, -3)}.html`;
    await fs.writeFile(mdPath, brief.markdown, 'utf8');
    await fs.writeFile(htmlPath, brief.html, 'utf8');
    return { savedMarkdownPath: mdPath, savedHtmlPath: htmlPath };
  }

  async generateBrief(params: {
    caseId: string;
    agendaId?: string;
    mode: BriefMode;
    redactPii: boolean;
    outPath?: string;
    todayIso?: string;
  }): Promise<RenderedBrief & { savedMarkdownPath?: string; savedHtmlPath?: string }> {
    const brief = await this.workbench.generateBrief({
      caseId: params.caseId,
      agendaId: params.agendaId,
      mode: params.mode,
      redactPii: params.redactPii,
      todayIso: params.todayIso,
    });
    if (params.outPath) {
      const saved = await this.saveBriefToDisk(brief, params.outPath);
      return { ...brief, ...saved };
    }
    return brief;
  }
}
