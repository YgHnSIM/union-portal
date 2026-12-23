/**
 * Unified, runtime-agnostic Decision Knowledge-Graph Workbench module.
 * Shared across local loopback server, stdio MCP, and Cloudflare Pages + D1 (apps/decision).
 * Zero node:* imports — returns pure data without filesystem side effects (ADR-0001 / ADR-0004 / ADR-0010).
 */
import {
  buildCouncilTracker,
  buildRebuttalMatrix,
  buildTreatmentComparisonMatrix,
  detectActionAlerts,
  extractSubgraph,
  redactDecisionText,
  renderDecisionBrief,
  type DecisionAlerts,
  type OpCommitteeQuorumInfo,
  type RebuttalRow,
  type RenderedBrief,
} from '../domain/decision-engine.js';
import {
  NORM_TIER_ORDER,
  type BriefMode,
  type DecisionActionItem,
  type KgChunk,
  type KgEdge,
  type KgNode,
  type KgNodeKind,
  type NormTier,
  type VaultDocRecord,
} from '../domain/decision-ontology.js';
import type { DirectoryBundle } from '../domain/types.js';
import type { KgChunkSearchHit, KgSyncRunStats } from '../storage/decision-repositories.js';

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
  upsertCaseAction(
    caseId: string,
    action: DecisionActionItem,
    nowIso: string,
  ): Promise<KgSyncRunStats | void>;
  suppressEdge(
    caseId: string,
    edgeId: string,
    nowIso: string,
  ): Promise<KgSyncRunStats | void>;
}

export interface DecisionOverview {
  syncStats: KgSyncRunStats | null;
  nodeCounts: Record<string, number>;
  edgeCounts: Record<string, number>;
  cases: Array<{
    node: KgNode;
    docCount: number;
    rebuttalCount: number;
    councilCount: number;
    exhibitCount: number;
    financeTotalKrw: number;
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
    fromDocId: string;
    fromTitle: string;
    fromDate: string | null;
    toDocId: string;
    toTitle: string;
    toDate: string | null;
    evidenceQuote: string;
  }>;
  alerts: DecisionAlerts;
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
    const [nodes, edges, syncStats, opCommitteeQuorum] = await Promise.all([
      this.store.listNodes(),
      this.store.listEdges(),
      this.store.getLatestSyncRun(),
      this.getOpCommitteeQuorum(),
    ]);

    const nodeCounts: Record<string, number> = {};
    for (const n of nodes) nodeCounts[n.kind] = (nodeCounts[n.kind] ?? 0) + 1;
    const edgeCounts: Record<string, number> = {};
    for (const e of edges) edgeCounts[e.predicate] = (edgeCounts[e.predicate] ?? 0) + 1;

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
      const rebuttalCount = rebuttals.filter(
        (r) => r.employerClaim.caseId === cn.nodeId || r.unionRebuttal.caseId === cn.nodeId,
      ).length;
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

      return { node: cn, docCount, rebuttalCount, councilCount, exhibitCount, financeTotalKrw };
    });

    const totalFinanceKrw = nodes
      .filter((n) => n.kind === 'finance_tx')
      .reduce((acc, n) => acc + (Number(n.props.expAmount) || 0), 0);

    return {
      syncStats,
      nodeCounts,
      edgeCounts,
      cases,
      alerts,
      opCommitteeQuorum,
      totalFinanceKrw,
    };
  }

  async getCaseWorkspace(
    caseId: string,
    todayIso = new Date().toISOString().slice(0, 10),
  ): Promise<CaseWorkspaceData | null> {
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

    const documents = nodes
      .filter((n) => n.kind === 'document' && !n.props.isPortalDoc && linkedToCase.has(n.nodeId))
      .sort((a, b) => String(b.props.issuedOn ?? '').localeCompare(String(a.props.issuedOn ?? '')));

    const docIds = new Set(documents.map((d) => d.nodeId));
    const events = nodes
      .filter((n) => n.kind === 'event' && (n.caseId === normalizedId || linkedToCase.has(n.nodeId)))
      .sort((a, b) => String(b.props.eventDate ?? '').localeCompare(String(a.props.eventDate ?? '')));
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
      if (docIds.has(e.srcId) && e.predicate === 'CITES_NORM') normIds.add(e.dstId);
      if (docIds.has(e.srcId) && e.predicate === 'CITES_PRECEDENT') {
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
      .filter((e) => e.predicate === 'REPLIES_TO' && (docIds.has(e.srcId) || docIds.has(e.dstId)))
      .map((e) => {
        const fromNode = nodeById.get(e.srcId);
        const toNode = nodeById.get(e.dstId);
        return {
          fromDocId: e.srcId,
          fromTitle: fromNode?.label ?? e.srcId,
          fromDate: typeof fromNode?.props.issuedOn === 'string' ? fromNode.props.issuedOn : null,
          toDocId: e.dstId,
          toTitle: toNode?.label ?? e.dstId,
          toDate: typeof toNode?.props.issuedOn === 'string' ? toNode.props.issuedOn : null,
          evidenceQuote: e.evidenceQuote,
        };
      });

    return {
      caseNode,
      rebuttals: buildRebuttalMatrix(nodes, edges, normalizedId),
      agendas,
      documents,
      events,
      exhibits,
      norms,
      precedents,
      councilItems,
      portalDocs,
      financeTxs,
      letterChains,
      alerts: detectActionAlerts(nodes, edges, todayIso),
    };
  }

  async searchKnowledge(params: {
    query: string;
    caseId?: string;
    kind?: KgNodeKind;
    limit?: number;
    redactPii?: boolean;
  }): Promise<{
    nodes: KgNode[];
    chunks: KgChunkSearchHit[];
  }> {
    const lim = Math.max(1, Math.min(params.limit ?? 25, 100));
    const [nodes, chunks] = await Promise.all([
      this.store.searchNodes(params.query, {
        caseId: params.caseId,
        kind: params.kind,
        limit: lim,
      }),
      this.store.searchChunks(params.query, lim),
    ]);

    if (!params.redactPii) {
      return { nodes, chunks };
    }
    const bundle = await this.getDirectoryBundleIfAvailable();
    return {
      nodes: nodes.map((n) => ({
        ...n,
        label: redactDecisionText(n.label, bundle),
        summary: redactDecisionText(n.summary, bundle),
      })),
      chunks: chunks.map((c) => ({
        ...c,
        headingPath: redactDecisionText(c.headingPath, bundle),
        snippet: redactDecisionText(c.snippet, bundle),
      })),
    };
  }

  async getSubgraph(params: {
    seedId: string;
    hops?: number;
    kinds?: KgNodeKind[];
    maxNodes?: number;
  }): Promise<{ nodes: KgNode[]; edges: KgEdge[] }> {
    const [nodes, edges] = await Promise.all([
      this.store.listNodes(),
      this.store.listEdges(),
    ]);
    return extractSubgraph(nodes, edges, [params.seedId], params.hops ?? 2, {
      kinds: params.kinds,
      maxNodes: params.maxNodes,
    });
  }

  async lookupNorms(params: {
    query?: string;
    tier?: NormTier;
    articleNo?: string;
  }): Promise<{
    articles: Array<{
      node: KgNode;
      amendments: Array<{ docId: string; label: string; quote: string }>;
      citedBy: Array<{ docId: string; label: string }>;
    }>;
    guidelines: KgChunkSearchHit[];
  }> {
    const [nodes, edges] = await Promise.all([
      this.store.listNodes(),
      this.store.listEdges(),
    ]);
    const nodeById = new Map(nodes.map((n) => [n.nodeId, n]));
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
      const amendments = edges
        .filter((e) => e.predicate === 'AMENDS_NORM' && e.dstId === n.nodeId)
        .map((e) => ({
          docId: e.srcId,
          label: nodeById.get(e.srcId)?.label ?? e.srcId,
          quote: e.evidenceQuote,
        }));
      const citedBy = edges
        .filter((e) => e.predicate === 'CITES_NORM' && e.dstId === n.nodeId)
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
    return {
      ...doc,
      frontmatter: {
        ...doc.frontmatter,
        title: redactDecisionText(doc.frontmatter.title, bundle),
        summary: redactDecisionText(doc.frontmatter.summary, bundle),
      },
      body: redactDecisionText(doc.body, bundle),
    };
  }

  async upsertCaseAction(
    caseId: string,
    action: DecisionActionItem,
    nowIso = new Date().toISOString(),
  ): Promise<KgSyncRunStats | void> {
    const normCaseId = caseId.startsWith('case:') ? caseId : `case:${caseId}`;
    return this.store.upsertCaseAction(normCaseId, action, nowIso);
  }

  async suppressEdge(
    caseId: string,
    edgeId: string,
    nowIso = new Date().toISOString(),
  ): Promise<KgSyncRunStats | void> {
    const normCaseId = caseId.startsWith('case:') ? caseId : `case:${caseId}`;
    return this.store.suppressEdge(normCaseId, edgeId, nowIso);
  }

  async generateBrief(params: {
    caseId: string;
    agendaId?: string;
    mode: BriefMode;
    redactPii: boolean;
    todayIso?: string;
  }): Promise<RenderedBrief> {
    const ws = await this.getCaseWorkspace(params.caseId, params.todayIso);
    if (!ws) {
      throw new Error(`사안을 찾을 수 없습니다: ${params.caseId}`);
    }
    const agendaNode = params.agendaId
      ? ws.agendas.find((a) => a.nodeId === params.agendaId) ?? null
      : null;

    const [directoryBundle, opCommitteeQuorum] = await Promise.all([
      params.redactPii ? this.getDirectoryBundleIfAvailable() : Promise.resolve(null),
      params.mode === 'op_committee' ? this.getOpCommitteeQuorum() : Promise.resolve(null),
    ]);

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
        status: action.status,
        clockKind: action.clockKind,
        dueDate: action.dueDate,
        note: action.note,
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
        props: {},
      },
    ];
  }

  async suppressEdge(_caseId: string, edgeId: string): Promise<void> {
    this.edges = this.edges.filter((e) => !(e.edgeId === edgeId && e.origin !== 'curated'));
  }
}
