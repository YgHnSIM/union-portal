/**
 * Unified, runtime-agnostic Decision Knowledge-Graph Workbench module.
 * Shared across local loopback server, stdio MCP, and Cloudflare Pages + D1 (apps/decision).
 * Zero node:* imports — returns pure data without filesystem side effects (ADR-0001 / ADR-0004 / ADR-0010).
 */
import {
  buildCaseBriefingView,
  buildCouncilTracker,
  buildRebuttalMatrix,
  buildTreatmentComparisonMatrix,
  detectActionAlerts,
  extractSubgraph,
  redactDecisionText,
  redactKgNode,
  redactVaultDoc,
  renderDecisionBrief,
  type CaseBriefingView,
  type DecisionAlerts,
  type OpCommitteeQuorumInfo,
  type RebuttalRow,
  type RenderedBrief,
} from '../domain/decision-engine.js';
import {
  NORM_TIER_ORDER,
  VALID_ACTION_STATUSES,
  buildActionNodeProps,
  getVisibilityTier,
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
  type KgChunk,
  type KgEdge,
  type KgNode,
  type KgNodeKind,
  type NormTier,
  type VaultDocRecord,
  type VisibilityTier,
  type WorkDocFrontmatter,
} from '../domain/decision-ontology.js';
import type { DirectoryBundle } from '../domain/types.js';
import type { KgChunkSearchHit, KgSyncRunStats } from '../storage/decision-repositories.js';

export interface WorkbenchDocDateUpdateInput {
  docId: string;
  issuedOn: string | null;
  datePrecision: DatePrecision;
  dateStatus: DateStatus;
  candidateSource?: DateCandidateSource;
}

export interface WorkbenchUndatedDocEntry {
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

export interface WorkbenchCloudPushState {
  lastPushedAt: string | null;
  lastPushedSyncRunId: string | null;
  hasUnpushedChanges: boolean;
}

export interface DecisionWorkbenchStore {
  listNodes(filter?: { kind?: KgNodeKind; caseId?: string }): Promise<KgNode[]>;
  listEdges(filter?: { srcId?: string; dstId?: string; predicate?: string }): Promise<KgEdge[]>;
  searchNodes(
    query: string,
    filter?: { kind?: KgNodeKind; caseId?: string; limit?: number },
  ): Promise<KgNode[]>;
  searchChunks(query: string, limit?: number): Promise<KgChunkSearchHit[]>;
  getLatestSyncRun(): Promise<KgSyncRunStats | null>;
  readDoc(docId: string): Promise<VaultDocRecord | null>;
  getOpCommitteeQuorum(): Promise<OpCommitteeQuorumInfo | null>;
  getDirectoryBundle?(): Promise<Partial<DirectoryBundle> | null>;
  upsertCaseAction?(
    caseId: string,
    action: DecisionActionItem,
    nowIso: string,
  ): Promise<KgSyncRunStats | void>;
  patchCaseActionStatus?(
    caseId: string,
    actionId: string,
    status: ActionStatus,
    updatedAt: string,
  ): Promise<KgSyncRunStats | void>;
  suppressEdge?(
    caseId: string,
    edgeId: string,
    nowIso: string,
  ): Promise<KgSyncRunStats | void>;
  restoreSuppressedEdge?(caseId: string, edgeId: string): Promise<KgSyncRunStats | void>;
  listSuppressedEdges?(): Promise<Array<{ caseId: string; caseTitle: string; edgeId: string }>>;
  listUndatedDocs?(filter?: {
    caseId?: string;
    docRole?: DocRole;
    limit?: number;
    redactPii?: boolean;
  }): Promise<WorkbenchUndatedDocEntry[]>;
  setDocDates?(
    entries: ReadonlyArray<WorkbenchDocDateUpdateInput>,
    options?: { sync?: boolean },
  ): Promise<{ updatedCount: number; synced: boolean; stats: KgSyncRunStats | null }>;
  getCloudPushState?(): Promise<WorkbenchCloudPushState>;
  runFullAudit?(options?: { runSync?: boolean }): Promise<unknown>;
}

export interface DecisionOverview {
  syncStats: KgSyncRunStats | null;
  nodeCounts: Record<string, number>;
  edgeCounts: Record<string, number>;
  tierCounts: {
    coreCount: number;
    supportingCount: number;
    archiveCount: number;
  };
  undatedCount: number;
  conflictsCount: number;
  hasUnpushedChanges?: boolean;
  lastPushedAt?: string | null;
  cases: Array<{
    node: KgNode;
    docCount: number;
    rebuttalCount: number;
    councilCount: number;
    exhibitCount: number;
    financeTotalKrw: number;
    summary3Lines: CaseBriefingView['summary3Lines'];
    conflictsCount: number;
    undatedCount: number;
  }>;
  alerts: DecisionAlerts;
  opCommitteeQuorum: OpCommitteeQuorumInfo | null;
  totalFinanceKrw: number;
}

export interface CaseWorkspaceData {
  caseNode: KgNode;
  rebuttals: RebuttalRow[];
  agendas: KgNode[];
  documents: KgNode[];
  events: KgNode[];
  exhibits: KgNode[];
  norms: KgNode[];
  precedents: Array<{ node: KgNode; polarity: string }>;
  councilItems: KgNode[];
  portalDocs: KgNode[];
  financeTxs: KgNode[];
  letterChains: Array<{
    edgeId: string;
    fromDocId: string;
    fromTitle: string;
    fromDate: string | null;
    toDocId: string;
    toTitle: string;
    toDate: string | null;
    evidenceQuote: string;
    derivationTrace: unknown;
  }>;
  alerts: DecisionAlerts;
  briefingView: CaseBriefingView;
  archiveCounts: CaseBriefingView['archiveCounts'];
  complianceGaps: Array<{ edge: KgEdge; src?: KgNode; dst?: KgNode }>;
}

export class DecisionWorkbench {
  constructor(private readonly store: DecisionWorkbenchStore) {}

  async getOpCommitteeQuorum(): Promise<OpCommitteeQuorumInfo | null> {
    try {
      return await this.store.getOpCommitteeQuorum();
    } catch {
      return null;
    }
  }

  private async getDirectoryBundleIfAvailable(): Promise<Partial<DirectoryBundle> | null> {
    if (!this.store.getDirectoryBundle) return null;
    try {
      return await this.store.getDirectoryBundle();
    } catch {
      return null;
    }
  }

  async getOverview(todayIso = new Date().toISOString().slice(0, 10)): Promise<DecisionOverview> {
    const [nodes, edges, syncStats, opCommitteeQuorum, pushState] = await Promise.all([
      this.store.listNodes(),
      this.store.listEdges(),
      this.store.getLatestSyncRun(),
      this.getOpCommitteeQuorum(),
      this.store.getCloudPushState ? this.store.getCloudPushState() : Promise.resolve(null),
    ]);

    const nodeCounts: Record<string, number> = {};
    const tierCounts = { coreCount: 0, supportingCount: 0, archiveCount: 0 };
    let undatedCount = 0;
    for (const n of nodes) {
      nodeCounts[n.kind] = (nodeCounts[n.kind] ?? 0) + 1;
      const tier = getVisibilityTier(n.props);
      if (tier === 'core') tierCounts.coreCount += 1;
      else if (tier === 'supporting') tierCounts.supportingCount += 1;
      else tierCounts.archiveCount += 1;
      if (
        n.kind === 'document' &&
        !n.props.isPortalDoc &&
        n.props.datePrecision === 'undated' &&
        n.props.dateStatus !== 'confirmed_undated'
      ) {
        undatedCount += 1;
      }
    }

    const edgeCounts: Record<string, number> = {};
    let conflictsCount = 0;
    for (const e of edges) {
      edgeCounts[e.predicate] = (edgeCounts[e.predicate] ?? 0) + 1;
      if (e.predicate === 'CONFLICTS_WITH') conflictsCount += 1;
    }

    const nodeById = new Map(nodes.map((n) => [n.nodeId, n]));
    const alerts = detectActionAlerts(nodes, edges, todayIso);
    const rebuttals = buildRebuttalMatrix(nodes, edges);

    const caseNodes = nodes
      .filter((n) => n.kind === 'case')
      .sort((a, b) => a.nodeId.localeCompare(b.nodeId, 'ko'));

    const cases = caseNodes.map((cn) => {
      const linkedDocIds = new Set(
        edges
          .filter(
            (e) =>
              (e.predicate === 'BELONGS_TO_CASE' || e.predicate === 'ADDRESSES_CASE') &&
              e.dstId === cn.nodeId,
          )
          .map((e) => e.srcId),
      );
      const docCount = nodes.filter(
        (n) => n.kind === 'document' && linkedDocIds.has(n.nodeId),
      ).length;
      const caseRebuttals = rebuttals.filter(
        (r) => r.employerClaim.caseId === cn.nodeId || r.unionRebuttal.caseId === cn.nodeId,
      );
      const rebuttalCount = caseRebuttals.length;
      const councilCount = nodes.filter(
        (n) => n.kind === 'council_item' && linkedDocIds.has(n.nodeId),
      ).length;
      const exhibitCount = nodes.filter(
        (n) => n.kind === 'evidence' && n.caseId === cn.nodeId,
      ).length;
      const txIds = new Set(
        edges
          .filter((e) => e.predicate === 'FUNDED_BY_TX' && e.srcId === cn.nodeId)
          .map((e) => e.dstId),
      );
      const financeTotalKrw = nodes
        .filter((n) => n.kind === 'finance_tx' && txIds.has(n.nodeId))
        .reduce((acc, n) => acc + (Number(n.props.expAmount) || 0), 0);

      const caseAlerts: DecisionAlerts = {
        todayIso,
        unansweredLetters: alerts.unansweredLetters.filter((u) => u.caseId === cn.nodeId),
        monthOnlyPendingLetters: (alerts.monthOnlyPendingLetters ?? []).filter(
          (m) => m.caseId === cn.nodeId,
        ),
        actions: alerts.actions.filter((a) => a.caseId === cn.nodeId),
      };
      const briefing = buildCaseBriefingView({
        caseNode: cn,
        nodes,
        edges,
        rebuttals: caseRebuttals,
        alerts: caseAlerts,
      });
      const caseConflictsCount = edges.filter(
        (e) =>
          e.predicate === 'CONFLICTS_WITH' &&
          (e.srcId === cn.nodeId ||
            e.dstId === cn.nodeId ||
            nodeById.get(e.srcId)?.caseId === cn.nodeId ||
            nodeById.get(e.dstId)?.caseId === cn.nodeId),
      ).length;

      return {
        node: cn,
        docCount,
        rebuttalCount,
        councilCount,
        exhibitCount,
        financeTotalKrw,
        summary3Lines: briefing.summary3Lines,
        conflictsCount: caseConflictsCount,
        undatedCount: briefing.undatedDocs.length,
      };
    });

    const totalFinanceKrw = nodes
      .filter((n) => n.kind === 'finance_tx')
      .reduce((acc, n) => acc + (Number(n.props.expAmount) || 0), 0);

    return {
      syncStats,
      nodeCounts,
      edgeCounts,
      tierCounts,
      undatedCount,
      conflictsCount,
      ...(pushState
        ? {
            hasUnpushedChanges: pushState.hasUnpushedChanges,
            lastPushedAt: pushState.lastPushedAt,
          }
        : {}),
      cases,
      alerts,
      opCommitteeQuorum,
      totalFinanceKrw,
    };
  }

  async getCaseWorkspace(
    caseId: string,
    optionsOrTodayIso: string | { todayIso?: string; tiers?: VisibilityTier[] } = new Date()
      .toISOString()
      .slice(0, 10),
  ): Promise<CaseWorkspaceData | null> {
    const todayIso =
      typeof optionsOrTodayIso === 'string'
        ? optionsOrTodayIso
        : (optionsOrTodayIso?.todayIso ?? new Date().toISOString().slice(0, 10));
    const tierFilter =
      typeof optionsOrTodayIso === 'object' &&
      optionsOrTodayIso?.tiers &&
      optionsOrTodayIso.tiers.length > 0
        ? new Set(optionsOrTodayIso.tiers)
        : null;

    const normalizedId = caseId.startsWith('case:') ? caseId : `case:${caseId}`;
    const [nodes, edges] = await Promise.all([
      this.store.listNodes(),
      this.store.listEdges(),
    ]);
    const nodeById = new Map(nodes.map((n) => [n.nodeId, n]));
    const caseNode = nodeById.get(normalizedId);
    if (!caseNode) return null;

    const linkedToCase = new Set(
      edges
        .filter(
          (e) =>
            (e.predicate === 'BELONGS_TO_CASE' || e.predicate === 'ADDRESSES_CASE') &&
            e.dstId === normalizedId,
        )
        .map((e) => e.srcId),
    );
    const linkedPortalIds = new Set(
      edges
        .filter((e) => e.predicate === 'LINKED_PORTAL_DOC' && e.dstId === normalizedId)
        .map((e) => e.srcId),
    );
    const derivedAgendaIds = new Set(
      edges
        .filter((e) => e.predicate === 'DERIVES_AGENDA' && e.srcId === normalizedId)
        .map((e) => e.dstId),
    );
    const txIds = new Set(
      edges
        .filter((e) => e.predicate === 'FUNDED_BY_TX' && e.srcId === normalizedId)
        .map((e) => e.dstId),
    );

    const allCaseDocuments = nodes
      .filter((n) => n.kind === 'document' && !n.props.isPortalDoc && linkedToCase.has(n.nodeId))
      .sort((a, b) => String(b.props.issuedOn ?? '').localeCompare(String(a.props.issuedOn ?? '')));
    const documents = tierFilter
      ? allCaseDocuments.filter((d) => tierFilter.has(getVisibilityTier(d.props)))
      : allCaseDocuments;

    const allDocIds = new Set(allCaseDocuments.map((d) => d.nodeId));
    const exhibits = nodes.filter(
      (n) => n.kind === 'evidence' && (n.caseId === normalizedId || linkedToCase.has(n.nodeId)),
    );
    const agendas = nodes
      .filter((n) => n.kind === 'agenda' && derivedAgendaIds.has(n.nodeId))
      .sort((a, b) => String(a.props.code ?? '').localeCompare(String(b.props.code ?? '')));
    const councilItems = buildCouncilTracker(nodes, edges, { caseId: normalizedId });
    const portalDocs = nodes.filter(
      (n) => n.kind === 'document' && n.props.isPortalDoc && linkedPortalIds.has(n.nodeId),
    );
    const financeTxs = nodes.filter((n) => n.kind === 'finance_tx' && txIds.has(n.nodeId));

    const normIds = new Set<string>();
    const precPolarity = new Map<string, string>();
    for (const e of edges) {
      if (allDocIds.has(e.srcId) && e.predicate === 'CITES_NORM') normIds.add(e.dstId);
      if (allDocIds.has(e.srcId) && e.predicate === 'CITES_PRECEDENT') {
        const cur = precPolarity.get(e.dstId);
        if (!cur || e.polarity === 'binding_ruling') precPolarity.set(e.dstId, e.polarity);
      }
    }
    const norms = [...normIds]
      .map((id) => nodeById.get(id)!)
      .filter(Boolean)
      .sort(
        (a, b) =>
          (NORM_TIER_ORDER[(a.props.tier as NormTier) ?? 'statute'] ?? 99) -
          (NORM_TIER_ORDER[(b.props.tier as NormTier) ?? 'statute'] ?? 99),
      );
    const precedents = [...precPolarity.entries()]
      .map(([id, polarity]) => ({ node: nodeById.get(id)!, polarity }))
      .filter((x) => Boolean(x.node));

    const letterChains = edges
      .filter((e) => e.predicate === 'REPLIES_TO' && (allDocIds.has(e.srcId) || allDocIds.has(e.dstId)))
      .map((e) => {
        const fromNode = nodeById.get(e.srcId);
        const toNode = nodeById.get(e.dstId);
        return {
          edgeId: e.edgeId,
          fromDocId: e.srcId,
          fromTitle: fromNode?.label ?? e.srcId,
          fromDate: typeof fromNode?.props.issuedOn === 'string' ? fromNode.props.issuedOn : null,
          toDocId: e.dstId,
          toTitle: toNode?.label ?? e.dstId,
          toDate: typeof toNode?.props.issuedOn === 'string' ? toNode.props.issuedOn : null,
          evidenceQuote: e.evidenceQuote,
          derivationTrace: e.props.derivationTrace ?? null,
        };
      });

    const allAlerts = detectActionAlerts(nodes, edges, todayIso);
    const caseAlerts: DecisionAlerts = {
      todayIso,
      unansweredLetters: allAlerts.unansweredLetters.filter((u) => u.caseId === normalizedId),
      monthOnlyPendingLetters: (allAlerts.monthOnlyPendingLetters ?? []).filter(
        (m) => m.caseId === normalizedId,
      ),
      actions: allAlerts.actions.filter((a) => a.caseId === normalizedId),
    };
    const rebuttals = buildRebuttalMatrix(nodes, edges, normalizedId);
    const briefingView = buildCaseBriefingView({
      caseNode,
      nodes,
      edges,
      rebuttals,
      alerts: caseAlerts,
    });
    const complianceGaps = edges
      .filter(
        (e) =>
          e.predicate === 'CONFLICTS_WITH' &&
          (e.srcId === normalizedId ||
            e.dstId === normalizedId ||
            nodeById.get(e.srcId)?.caseId === normalizedId ||
            nodeById.get(e.dstId)?.caseId === normalizedId),
      )
      .map((edge) => ({
        edge,
        src: nodeById.get(edge.srcId),
        dst: nodeById.get(edge.dstId),
      }));

    return {
      caseNode,
      rebuttals,
      agendas,
      documents,
      events: [],
      exhibits,
      norms,
      precedents,
      councilItems,
      portalDocs,
      financeTxs,
      letterChains,
      alerts: caseAlerts,
      briefingView,
      archiveCounts: briefingView.archiveCounts,
      complianceGaps,
    };
  }

  async searchKnowledge(params: {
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
    const lim = Math.max(1, Math.min(params.limit ?? 25, 100));
    const tierFilter = params.tiers && params.tiers.length > 0 ? new Set(params.tiers) : null;
    const [rawNodes, rawChunks] = await Promise.all([
      this.store.searchNodes(params.query, {
        caseId: params.caseId,
        kind: params.kind,
        limit: lim,
      }),
      this.store.searchChunks(params.query, lim),
    ]);

    const tierRank: Record<VisibilityTier, number> = {
      core: 0,
      supporting: 1,
      archive: 2,
    };
    const filteredNodes = rawNodes
      .filter((n) => !tierFilter || tierFilter.has(getVisibilityTier(n.props)))
      .sort(
        (a, b) =>
          tierRank[getVisibilityTier(a.props)] - tierRank[getVisibilityTier(b.props)] ||
          a.nodeId.localeCompare(b.nodeId, 'ko'),
      );

    const bundle = params.redactPii ? await this.getDirectoryBundleIfAvailable() : null;
    const nodes = params.redactPii
      ? filteredNodes.map((n) => redactKgNode(n, bundle))
      : filteredNodes;
    const chunks = params.redactPii
      ? rawChunks.map((c) => ({
          ...c,
          headingPath: redactDecisionText(c.headingPath, bundle),
          snippet: redactDecisionText(c.snippet, bundle),
        }))
      : rawChunks;

    const coreNodes = nodes.filter((n) => getVisibilityTier(n.props) === 'core');
    const promotedNodes = nodes.filter((n) => getVisibilityTier(n.props) !== 'core');
    return {
      nodes,
      coreNodes,
      promotedNodes,
      promotedCount: promotedNodes.length,
      chunks,
    };
  }

  async getSubgraph(params: {
    seedId: string;
    hops?: number;
    kinds?: KgNodeKind[];
    maxNodes?: number;
    tiers?: VisibilityTier[];
    todayIso?: string;
  }): Promise<{ nodes: KgNode[]; edges: KgEdge[] }> {
    const [nodes, edges] = await Promise.all([
      this.store.listNodes(),
      this.store.listEdges(),
    ]);
    const todayIso = params.todayIso ?? new Date().toISOString().slice(0, 10);
    const alerts = detectActionAlerts(nodes, edges, todayIso);
    const alertNodeIds = new Set<string>([
      ...alerts.unansweredLetters.map((u) => u.docId),
      ...alerts.actions.filter((a) => a.status !== 'completed').map((a) => a.actionId),
    ]);
    return extractSubgraph(nodes, edges, [params.seedId], params.hops ?? 2, {
      kinds: params.kinds,
      maxNodes: params.maxNodes,
      tiers: params.tiers,
      alertNodeIds,
    });
  }

  async lookupNorms(params: {
    query?: string;
    tier?: NormTier;
    articleNo?: string;
  }): Promise<{
    articles: Array<{
      node: KgNode;
      amendments: Array<{
        docId: string;
        label: string;
        quote: string;
        issuedOn: string | null;
        effectiveOn: string | null;
      }>;
      citedBy: Array<{ docId: string; label: string }>;
    }>;
    guidelines: KgChunkSearchHit[];
  }> {
    const [nodes, edges] = await Promise.all([
      this.store.listNodes(),
      this.store.listEdges(),
    ]);
    const nodeById = new Map(nodes.map((n) => [n.nodeId, n]));
    const amendsByDst = new Map<string, KgEdge[]>();
    const citedByDst = new Map<string, KgEdge[]>();
    for (const e of edges) {
      if (e.predicate === 'AMENDS_NORM') {
        const list = amendsByDst.get(e.dstId) ?? [];
        list.push(e);
        amendsByDst.set(e.dstId, list);
      } else if (e.predicate === 'CITES_NORM') {
        const list = citedByDst.get(e.dstId) ?? [];
        list.push(e);
        citedByDst.set(e.dstId, list);
      }
    }

    const q = params.query?.trim().toLowerCase() ?? '';
    const artFilter = params.articleNo?.trim() ?? '';

    const normNodes = nodes
      .filter((n) => n.kind === 'norm' && !n.props.isTreatmentTerm)
      .filter((n) => {
        if (params.tier && n.props.tier !== params.tier) return false;
        if (artFilter && String(n.props.articleNo ?? '') !== artFilter) return false;
        if (q) {
          const hay = `${n.label} ${n.summary} ${String(n.props.articleText ?? '')}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort(
        (a, b) =>
          (NORM_TIER_ORDER[(a.props.tier as NormTier) ?? 'statute'] ?? 99) -
            (NORM_TIER_ORDER[(b.props.tier as NormTier) ?? 'statute'] ?? 99) ||
          a.nodeId.localeCompare(b.nodeId, 'ko'),
      )
      .slice(0, 80);

    const articles = normNodes.map((n) => {
      const amendments = (amendsByDst.get(n.nodeId) ?? [])
        .map((e) => {
          const src = nodeById.get(e.srcId);
          const issuedOn =
            typeof src?.props.issuedOn === 'string' ? src.props.issuedOn : null;
          const effectiveOn =
            typeof e.props.effectiveOn === 'string'
              ? e.props.effectiveOn
              : typeof src?.props.effectiveOn === 'string'
                ? src.props.effectiveOn
                : null;
          return {
            docId: e.srcId,
            label: src?.label ?? e.srcId,
            quote: e.evidenceQuote,
            issuedOn,
            effectiveOn,
          };
        })
        .sort((a, b) => {
          const da = a.effectiveOn ?? a.issuedOn ?? '9999-99-99';
          const db = b.effectiveOn ?? b.issuedOn ?? '9999-99-99';
          return da.localeCompare(db) || a.docId.localeCompare(b.docId, 'ko');
        });
      const citedBy = (citedByDst.get(n.nodeId) ?? [])
        .map((e) => ({
          docId: e.srcId,
          label: nodeById.get(e.srcId)?.label ?? e.srcId,
        }))
        .slice(0, 20);
      return { node: n, amendments, citedBy };
    });

    const guidelines = q
      ? (await this.store.searchChunks(params.query!.trim(), 15)).filter((hit) =>
          hit.relPath.includes('고용노동부-지침'),
        )
      : [];

    return { articles, guidelines };
  }

  async queryCouncilAndTerms(params: {
    query?: string;
    resolutionStatus?: string;
    principalOnly?: boolean;
    caseId?: string;
    termCategory?: string;
  }) {
    const [nodes, edges] = await Promise.all([
      this.store.listNodes(),
      this.store.listEdges(),
    ]);
    const councilItems = buildCouncilTracker(nodes, edges, {
      query: params.query,
      resolutionStatus: params.resolutionStatus,
      principalOnly: params.principalOnly,
      caseId: params.caseId,
    });
    const treatmentMatrix = buildTreatmentComparisonMatrix(nodes, params.termCategory);
    return { councilItems, treatmentMatrix };
  }

  async readVaultDoc(
    docId: string,
    options?: { redactPii?: boolean },
  ): Promise<VaultDocRecord | null> {
    const doc = await this.store.readDoc(docId);
    if (!doc) return null;
    if (!options?.redactPii) return doc;
    const bundle = await this.getDirectoryBundleIfAvailable();
    return redactVaultDoc(doc, bundle);
  }

  async upsertCaseAction(
    caseId: string,
    action: DecisionActionItem,
    nowIso = new Date().toISOString(),
  ): Promise<KgSyncRunStats | void> {
    if (!this.store.upsertCaseAction) {
      throw new Error('이 환경에서는 쓰기 작업을 지원하지 않습니다.');
    }
    const normCaseId = caseId.startsWith('case:') ? caseId : `case:${caseId}`;
    return this.store.upsertCaseAction(normCaseId, action, nowIso);
  }

  async patchCaseActionStatus(
    caseId: string,
    actionId: string,
    status: ActionStatus,
    updatedAt = new Date().toISOString(),
  ): Promise<KgSyncRunStats | void> {
    if (!this.store.patchCaseActionStatus) {
      throw new Error('이 환경에서는 쓰기 작업을 지원하지 않습니다.');
    }
    const normCaseId = caseId.startsWith('case:') ? caseId : `case:${caseId}`;
    return this.store.patchCaseActionStatus(normCaseId, actionId, status, updatedAt);
  }

  async suppressEdge(
    caseId: string,
    edgeId: string,
    nowIso = new Date().toISOString(),
  ): Promise<KgSyncRunStats | void> {
    if (!this.store.suppressEdge) {
      throw new Error('이 환경에서는 쓰기 작업을 지원하지 않습니다.');
    }
    const normCaseId = caseId.startsWith('case:') ? caseId : `case:${caseId}`;
    return this.store.suppressEdge(normCaseId, edgeId, nowIso);
  }

  async restoreSuppressedEdge(
    caseId: string,
    edgeId: string,
  ): Promise<KgSyncRunStats | void> {
    if (!this.store.restoreSuppressedEdge) {
      throw new Error('이 환경에서는 쓰기 작업을 지원하지 않습니다.');
    }
    const normCaseId = caseId.startsWith('case:') ? caseId : `case:${caseId}`;
    return this.store.restoreSuppressedEdge(normCaseId, edgeId);
  }

  async listSuppressedEdges(): Promise<Array<{ caseId: string; caseTitle: string; edgeId: string }>> {
    if (!this.store.listSuppressedEdges) {
      throw new Error('이 환경에서는 쓰기 작업을 지원하지 않습니다.');
    }
    return this.store.listSuppressedEdges();
  }

  async listUndatedDocs(filter?: {
    caseId?: string;
    docRole?: DocRole;
    limit?: number;
    redactPii?: boolean;
  }): Promise<WorkbenchUndatedDocEntry[]> {
    if (!this.store.listUndatedDocs) {
      throw new Error('이 환경에서는 쓰기 작업을 지원하지 않습니다.');
    }
    return this.store.listUndatedDocs(filter);
  }

  async setDocDates(
    entries: ReadonlyArray<WorkbenchDocDateUpdateInput>,
    options?: { sync?: boolean },
  ): Promise<{ updatedCount: number; synced: boolean; stats: KgSyncRunStats | null }> {
    if (!this.store.setDocDates) {
      throw new Error('이 환경에서는 쓰기 작업을 지원하지 않습니다.');
    }
    return this.store.setDocDates(entries, options);
  }

  async getCloudPushState(): Promise<WorkbenchCloudPushState | null> {
    if (!this.store.getCloudPushState) return null;
    return this.store.getCloudPushState();
  }

  async runFullAudit(options?: { runSync?: boolean }): Promise<unknown> {
    if (!this.store.runFullAudit) {
      throw new Error('이 환경에서는 감사 작업을 지원하지 않습니다.');
    }
    return this.store.runFullAudit(options);
  }

  async generateBrief(params: {
    caseId: string;
    agendaId?: string;
    mode: BriefMode;
    redactPii: boolean;
    todayIso?: string;
  }): Promise<RenderedBrief> {
    const [ws, allNodes, allEdges, directoryBundle, opCommitteeQuorum] = await Promise.all([
      this.getCaseWorkspace(params.caseId, params.todayIso),
      this.store.listNodes(),
      this.store.listEdges(),
      params.redactPii ? this.getDirectoryBundleIfAvailable() : Promise.resolve(null),
      params.mode === 'op_committee' ? this.getOpCommitteeQuorum() : Promise.resolve(null),
    ]);
    if (!ws) {
      throw new Error(`사안을 찾을 수 없습니다: ${params.caseId}`);
    }
    const agendaNode = params.agendaId
      ? ws.agendas.find((a) => a.nodeId === params.agendaId) ?? null
      : null;

    const docIds = new Set(ws.documents.map((d) => d.nodeId));
    const letterChains = allEdges.filter(
      (e) => e.predicate === 'REPLIES_TO' && (docIds.has(e.srcId) || docIds.has(e.dstId)),
    );
    const treatmentMatrix = buildTreatmentComparisonMatrix(allNodes);

    return renderDecisionBrief(
      {
        caseNode: ws.caseNode,
        agendaNode,
        rebuttals: ws.rebuttals,
        precedents: ws.precedents,
        norms: ws.norms,
        exhibits: ws.exhibits,
        councilItems: ws.councilItems,
        recentDocs: ws.documents,
        portalDocs: ws.portalDocs,
        financeTxs: ws.financeTxs,
        alerts: ws.alerts,
        letterChains,
        treatmentMatrix,
        complianceGaps: ws.complianceGaps,
        briefingView: ws.briefingView,
      },
      {
        mode: params.mode,
        redactPii: params.redactPii,
        directoryBundle,
        opCommitteeQuorum,
        generatedOn: params.todayIso ?? new Date().toISOString().slice(0, 10),
      },
    );
  }
}

export class InMemoryDecisionWorkbenchStore implements DecisionWorkbenchStore {
  nodes: KgNode[];
  edges: KgEdge[];
  chunks: KgChunk[];
  docs: VaultDocRecord[];
  syncStats: KgSyncRunStats | null;
  opCommitteeQuorum: OpCommitteeQuorumInfo | null;
  directoryBundle: Partial<DirectoryBundle> | null;
  suppressedEdges: Array<{ caseId: string; edgeId: string; removedEdge?: KgEdge }> = [];
  cloudPushState: WorkbenchCloudPushState = {
    lastPushedAt: null,
    lastPushedSyncRunId: null,
    hasUnpushedChanges: false,
  };

  constructor(seed?: {
    nodes?: KgNode[];
    edges?: KgEdge[];
    chunks?: KgChunk[];
    docs?: VaultDocRecord[];
    syncStats?: KgSyncRunStats | null;
    opCommitteeQuorum?: OpCommitteeQuorumInfo | null;
    directoryBundle?: Partial<DirectoryBundle> | null;
  }) {
    this.nodes = [...(seed?.nodes ?? [])];
    this.edges = [...(seed?.edges ?? [])];
    this.chunks = [...(seed?.chunks ?? [])];
    this.docs = [...(seed?.docs ?? [])];
    this.syncStats = seed?.syncStats ?? null;
    this.opCommitteeQuorum = seed?.opCommitteeQuorum ?? null;
    this.directoryBundle = seed?.directoryBundle ?? null;
  }

  async listNodes(filter?: { kind?: KgNodeKind; caseId?: string }): Promise<KgNode[]> {
    return this.nodes.filter(
      (n) =>
        (!filter?.kind || n.kind === filter.kind) &&
        (!filter?.caseId || n.caseId === filter.caseId),
    );
  }

  async listEdges(filter?: {
    srcId?: string;
    dstId?: string;
    predicate?: string;
  }): Promise<KgEdge[]> {
    return this.edges.filter(
      (e) =>
        (!filter?.srcId || e.srcId === filter.srcId) &&
        (!filter?.dstId || e.dstId === filter.dstId) &&
        (!filter?.predicate || e.predicate === filter.predicate),
    );
  }

  async searchNodes(
    query: string,
    filter?: { kind?: KgNodeKind; caseId?: string; limit?: number },
  ): Promise<KgNode[]> {
    const q = query.trim().toLowerCase();
    const lim = Math.max(1, Math.min(filter?.limit ?? 40, 200));
    return this.nodes
      .filter((n) => {
        if (filter?.kind && n.kind !== filter.kind) return false;
        if (filter?.caseId && n.caseId !== filter.caseId) return false;
        if (!q) return true;
        return (
          n.label.toLowerCase().includes(q) ||
          n.summary.toLowerCase().includes(q) ||
          n.nodeId.toLowerCase().includes(q)
        );
      })
      .slice(0, lim);
  }

  async searchChunks(query: string, limit = 20): Promise<KgChunkSearchHit[]> {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const lim = Math.max(1, Math.min(limit, 100));
    return this.chunks
      .filter(
        (c) =>
          c.content.toLowerCase().includes(q) || c.headingPath.toLowerCase().includes(q),
      )
      .slice(0, lim)
      .map((c, idx) => ({
        chunkId: c.chunkId,
        docNodeId: c.docNodeId,
        relPath: c.relPath,
        pageNo: c.pageNo,
        headingPath: c.headingPath,
        snippet: c.content.slice(0, 180),
        rank: idx,
      }));
  }

  async getLatestSyncRun(): Promise<KgSyncRunStats | null> {
    return this.syncStats;
  }

  async readDoc(docId: string): Promise<VaultDocRecord | null> {
    return this.docs.find((d) => d.frontmatter.id === docId) ?? null;
  }

  async getOpCommitteeQuorum(): Promise<OpCommitteeQuorumInfo | null> {
    return this.opCommitteeQuorum;
  }

  async getDirectoryBundle(): Promise<Partial<DirectoryBundle> | null> {
    return this.directoryBundle;
  }

  async upsertCaseAction(
    caseId: string,
    action: DecisionActionItem,
    nowIso: string,
  ): Promise<void> {
    const node: KgNode = {
      nodeId: action.actionId,
      kind: 'action',
      label: action.title,
      caseId,
      summary: action.note,
      props: {
        ...buildActionNodeProps({ ...action, updatedAt: action.updatedAt ?? nowIso }),
        visibilityTier: 'core',
      },
      origin: 'curated',
      updatedAt: nowIso,
    };
    this.nodes = [...this.nodes.filter((n) => n.nodeId !== action.actionId), node];
    const edgeId = `e:${caseId}|TRIGGERS_ACTION|${action.actionId}`;
    this.edges = [
      ...this.edges.filter((e) => e.edgeId !== edgeId),
      {
        edgeId,
        srcId: caseId,
        predicate: 'TRIGGERS_ACTION',
        dstId: action.actionId,
        polarity: 'neutral',
        weight: 1,
        origin: 'curated',
        chunkId: null,
        evidenceQuote: '',
        props: { visibilityTier: 'core' },
      },
    ];
  }

  async patchCaseActionStatus(
    caseId: string,
    actionId: string,
    status: ActionStatus,
    updatedAt: string,
  ): Promise<void> {
    if (!VALID_ACTION_STATUSES.has(status)) {
      throw new Error(`유효하지 않은 후속조치 상태입니다: ${status}`);
    }
    const idx = this.nodes.findIndex(
      (n) => n.kind === 'action' && n.nodeId === actionId && n.caseId === caseId,
    );
    if (idx < 0) {
      throw new Error(`후속조치를 찾을 수 없습니다: ${actionId}`);
    }
    const current = this.nodes[idx]!;
    this.nodes = this.nodes.map((n, i) =>
      i === idx
        ? {
            ...current,
            props: {
              ...current.props,
              actionStatus: status,
              updatedAt,
            },
            updatedAt,
          }
        : n,
    );
  }

  async suppressEdge(caseId: string, edgeId: string): Promise<void> {
    const target = this.edges.find((e) => e.edgeId === edgeId);
    if (target && target.origin === 'curated') {
      throw new Error(`수동 교정(curated) 관계는 숨길 수 없습니다: ${edgeId}`);
    }
    if (!this.suppressedEdges.some((s) => s.caseId === caseId && s.edgeId === edgeId)) {
      this.suppressedEdges.push({ caseId, edgeId, removedEdge: target });
    }
    this.edges = this.edges.filter((e) => e.edgeId !== edgeId);
  }

  async restoreSuppressedEdge(caseId: string, edgeId: string): Promise<void> {
    const idx = this.suppressedEdges.findIndex(
      (s) => s.caseId === caseId && s.edgeId === edgeId,
    );
    if (idx >= 0) {
      const removed = this.suppressedEdges[idx]!;
      this.suppressedEdges.splice(idx, 1);
      if (removed.removedEdge && !this.edges.some((e) => e.edgeId === edgeId)) {
        this.edges = [...this.edges, removed.removedEdge];
      }
    }
  }

  async listSuppressedEdges(): Promise<Array<{ caseId: string; caseTitle: string; edgeId: string }>> {
    return this.suppressedEdges
      .map((s) => ({
        caseId: s.caseId,
        caseTitle: this.nodes.find((n) => n.nodeId === s.caseId)?.label ?? s.caseId,
        edgeId: s.edgeId,
      }))
      .sort(
        (a, b) =>
          a.caseId.localeCompare(b.caseId, 'ko') || a.edgeId.localeCompare(b.edgeId, 'ko'),
      );
  }

  async listUndatedDocs(filter?: {
    caseId?: string;
    docRole?: DocRole;
    limit?: number;
    redactPii?: boolean;
  }): Promise<WorkbenchUndatedDocEntry[]> {
    const normCaseId = filter?.caseId
      ? filter.caseId.startsWith('case:')
        ? filter.caseId
        : `case:${filter.caseId}`
      : null;
    const limit = Math.max(1, Math.min(filter?.limit ?? 50, 200));
    return this.docs
      .filter(
        (d) =>
          d.frontmatter.datePrecision === 'undated' &&
          d.frontmatter.dateStatus !== 'confirmed_undated',
      )
      .filter((d) => (!normCaseId ? true : d.frontmatter.caseIds.includes(normCaseId)))
      .filter((d) => (!filter?.docRole ? true : d.frontmatter.docRole === filter.docRole))
      .slice(0, limit)
      .map((rawDoc) => {
        const doc = filter?.redactPii ? redactVaultDoc(rawDoc, this.directoryBundle) : rawDoc;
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
    entries: ReadonlyArray<WorkbenchDocDateUpdateInput>,
    options?: { sync?: boolean },
  ): Promise<{ updatedCount: number; synced: boolean; stats: KgSyncRunStats | null }> {
    if (!Array.isArray(entries) || entries.length === 0) {
      throw new Error('변경할 문서 날짜 목록이 비어 있습니다.');
    }
    if (entries.length > 50) {
      throw new Error('한 번에 최대 50건까지만 날짜를 변경할 수 있습니다.');
    }
    const seen = new Set<string>();
    const validated: Array<{ idx: number; nextFm: WorkDocFrontmatter }> = [];
    for (const entry of entries) {
      if (!entry.docId?.trim()) throw new Error('docId가 비어 있는 항목이 있습니다.');
      if (seen.has(entry.docId)) throw new Error(`중복된 docId가 포함되어 있습니다: ${entry.docId}`);
      seen.add(entry.docId);
      if (entry.candidateSource === 'raw_mtime_ref_only') {
        throw new Error(
          `원본 파일 수정시각(raw_mtime_ref_only)은 참고용이며 자동 확정할 수 없습니다: ${entry.docId}`,
        );
      }
      if (entry.dateStatus !== 'confirmed' && entry.dateStatus !== 'confirmed_undated') {
        throw new Error(`dateStatus는 confirmed 또는 confirmed_undated여야 합니다: ${entry.docId}`);
      }
      const idx = this.docs.findIndex((d) => d.frontmatter.id === entry.docId);
      if (idx < 0) throw new Error(`문서를 찾을 수 없습니다: ${entry.docId}`);
      const { dateCandidates: _drop, ...rest } = this.docs[idx]!.frontmatter;
      const nextFm: WorkDocFrontmatter = {
        ...rest,
        issuedOn: entry.issuedOn,
        datePrecision: entry.datePrecision,
        dateStatus: entry.dateStatus,
      };
      const check = validateWorkDocFrontmatter(nextFm);
      if (!check.valid) {
        throw new Error(`날짜 일괄 변경 사전 검증 실패: ${entry.docId}: ${check.errors.join(', ')}`);
      }
      validated.push({ idx, nextFm });
    }

    const nextDocs = [...this.docs];
    for (const item of validated) {
      nextDocs[item.idx] = { ...nextDocs[item.idx]!, frontmatter: item.nextFm };
      this.nodes = this.nodes.map((n) =>
        n.nodeId === item.nextFm.id
          ? {
              ...n,
              props: {
                ...n.props,
                issuedOn: item.nextFm.issuedOn,
                datePrecision: item.nextFm.datePrecision,
                dateStatus: item.nextFm.dateStatus,
              },
            }
          : n,
      );
    }
    this.docs = nextDocs;
    return { updatedCount: validated.length, synced: options?.sync !== false, stats: this.syncStats };
  }

  async getCloudPushState(): Promise<WorkbenchCloudPushState> {
    return this.cloudPushState;
  }

  async runFullAudit(): Promise<unknown> {
    return {
      hasFatalViolations: false,
      semanticAudit: {
        danglingEdges: 0,
        frontmatterDateMismatches: 0,
        supersedesCycles: 0,
        treatmentScopeViolations: 0,
        undatedQueueCount: this.docs.filter(
          (d) =>
            d.frontmatter.datePrecision === 'undated' &&
            d.frontmatter.dateStatus !== 'confirmed_undated',
        ).length,
        ambiguousSlots: [],
        complianceGapsCount: this.edges.filter((e) => e.predicate === 'CONFLICTS_WITH').length,
        staleSuppressedEdgeIds: [],
        renamedOrphanMdFiles: [],
        hasFatalViolations: false,
      },
    };
  }
}
