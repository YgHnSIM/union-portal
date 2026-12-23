/**
 * Local Decision Support facade wrapping the runtime-agnostic DecisionWorkbench
 * with local-only distill, auditMd, sync, and optional brief file saving.
 * Depends strictly on abstract ports (ADR-0001 / ADR-0005 / ADR-0010).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  DecisionWorkbench,
  type CaseWorkspaceData,
  type DecisionOverview,
} from '../decision/workbench.js';
import type { OpCommitteeQuorumInfo, RenderedBrief } from '../domain/decision-engine.js';
import type {
  BriefMode,
  DecisionActionItem,
  KgEdge,
  KgNode,
  KgNodeKind,
  NormTier,
  VaultDocRecord,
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
  auditMdVault,
  distillWorkToMdVault,
  type DistillResult,
  type VaultAuditReport,
} from './decision-distill.js';
import { syncDecisionGraph, type ReadOnlyUnionPorts } from './decision-sync.js';

export type { CaseWorkspaceData, DecisionOverview };

export class DecisionService {
  readonly workbench: DecisionWorkbench;

  constructor(
    private readonly deps: {
      projectRoot: string;
      decisionRepos: DecisionRepositories;
      mdVault: WorkMdVault;
      contentSource: ContentSource;
      rawSource?: WorkRawSource | null;
      unionRepos?: ReadOnlyUnionPorts | null;
    },
  ) {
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
      upsertCaseAction: async (normCaseId, action) => {
        await deps.mdVault.upsertCaseAction(normCaseId, action);
        return this.sync();
      },
      suppressEdge: async (normCaseId, edgeId) => {
        await deps.mdVault.addSuppressedEdge(normCaseId, edgeId);
        return this.sync();
      },
    });
  }

  async distill(options?: { force?: boolean }): Promise<DistillResult> {
    if (!this.deps.rawSource) {
      throw new Error('원본 Work 폴더 소스(WORK_RAW_ROOT)가 설정되지 않았습니다.');
    }
    return distillWorkToMdVault({
      rawSource: this.deps.rawSource,
      mdVault: this.deps.mdVault,
      force: options?.force,
    });
  }

  async auditMd(): Promise<VaultAuditReport> {
    return auditMdVault({
      rawSource: this.deps.rawSource ?? undefined,
      mdVault: this.deps.mdVault,
    });
  }

  async sync(): Promise<KgSyncRunStats> {
    return syncDecisionGraph({
      projectRoot: this.deps.projectRoot,
      mdVault: this.deps.mdVault,
      decisionRepos: this.deps.decisionRepos,
      contentSource: this.deps.contentSource,
      unionRepos: this.deps.unionRepos,
    });
  }

  getOpCommitteeQuorum(): Promise<OpCommitteeQuorumInfo | null> {
    return this.workbench.getOpCommitteeQuorum();
  }

  getOverview(todayIso?: string): Promise<DecisionOverview> {
    return this.workbench.getOverview(todayIso);
  }

  getCaseWorkspace(caseId: string, todayIso?: string): Promise<CaseWorkspaceData | null> {
    return this.workbench.getCaseWorkspace(caseId, todayIso);
  }

  searchKnowledge(params: {
    query: string;
    caseId?: string;
    kind?: KgNodeKind;
    limit?: number;
    redactPii?: boolean;
  }): Promise<{ nodes: KgNode[]; chunks: KgChunkSearchHit[] }> {
    return this.workbench.searchKnowledge(params);
  }

  getSubgraph(params: {
    seedId: string;
    hops?: number;
    kinds?: KgNodeKind[];
    maxNodes?: number;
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
    const stats = await this.workbench.upsertCaseAction(caseId, action);
    return stats!;
  }

  async suppressEdge(caseId: string, edgeId: string): Promise<KgSyncRunStats> {
    const stats = await this.workbench.suppressEdge(caseId, edgeId);
    return stats!;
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
