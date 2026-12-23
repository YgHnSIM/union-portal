/**
 * Abstract repository and I/O port interfaces for the Decision context.
 * Zero SQLite/libsql/drizzle imports (ADR-0001 / ADR-0005).
 */
import type {
  ActionStatus,
  CaseDossierRecord,
  DecisionActionItem,
  ExtractMethod,
  IngestManifest,
  KgChunk,
  KgEdge,
  KgNode,
  KgNodeKind,
  RawFileDescriptor,
  VaultDocRecord,
  WorkDocFrontmatter,
} from '../domain/decision-ontology.js';

export interface ExtractedRawContent {
  text: string;
  extractMethod: ExtractMethod;
  pages?: number;
  needsReview: boolean;
  reason?: string;
}

export interface WorkRawSource {
  readonly rootDir: string;
  listFiles(): Promise<RawFileDescriptor[]>;
  extractContent(file: RawFileDescriptor): Promise<ExtractedRawContent>;
}

export interface WorkMdVault {
  readonly rootDir: string;
  listCases(): Promise<CaseDossierRecord[]>;
  readCase(caseId: string): Promise<CaseDossierRecord | null>;
  writeCaseIfMissing(record: CaseDossierRecord): Promise<boolean>;
  saveCase(record: CaseDossierRecord): Promise<void>;
  upsertCaseAction(caseId: string, action: DecisionActionItem): Promise<CaseDossierRecord>;
  patchCaseActionStatus(
    caseId: string,
    actionId: string,
    status: ActionStatus,
    updatedAt: string,
  ): Promise<CaseDossierRecord>;
  addSuppressedEdge(caseId: string, edgeId: string): Promise<CaseDossierRecord>;
  removeSuppressedEdge(caseId: string, edgeId: string): Promise<CaseDossierRecord>;
  listDocs(): Promise<VaultDocRecord[]>;
  readDocByRelPath(relPath: string): Promise<VaultDocRecord | null>;
  readDocById(docId: string): Promise<VaultDocRecord | null>;
  writeDoc(record: VaultDocRecord, options?: { force?: boolean }): Promise<'written' | 'skipped_curated'>;
  updateDocFrontmatterByRelPath(
    relPath: string,
    updater: (frontmatter: WorkDocFrontmatter) => WorkDocFrontmatter,
  ): Promise<VaultDocRecord>;
  readManifest(): Promise<IngestManifest | null>;
  writeManifest(manifest: IngestManifest): Promise<void>;
}

export interface KgChunkSearchHit {
  chunkId: string;
  docNodeId: string;
  relPath: string;
  pageNo: number | null;
  headingPath: string;
  snippet: string;
  rank: number;
}

export interface KgSyncRunStats {
  syncedAt: string;
  docsCount: number;
  casesCount: number;
  nodesCount: number;
  edgesCount: number;
  chunksCount: number;
  portalLinked: number;
  financeLinked: number;
  undatedDocsCount?: number;
  archiveEdgesCount?: number;
  conflictsCount?: number;
}

export interface DecisionRepositories {
  replaceGraph(params: {
    nodes: KgNode[];
    edges: KgEdge[];
    chunks: KgChunk[];
    stats: KgSyncRunStats;
  }): Promise<void>;
  listNodes(filter?: { kind?: KgNodeKind; caseId?: string }): Promise<KgNode[]>;
  findNode(nodeId: string): Promise<KgNode | null>;
  listEdges(filter?: { srcId?: string; dstId?: string; predicate?: string }): Promise<KgEdge[]>;
  searchChunks(query: string, limit?: number): Promise<KgChunkSearchHit[]>;
  searchNodes(query: string, filter?: { kind?: KgNodeKind; caseId?: string; limit?: number }): Promise<KgNode[]>;
  listChunks(): Promise<KgChunk[]>;
  listChunksByDoc(docNodeId: string): Promise<KgChunk[]>;
  getLatestSyncRun(): Promise<KgSyncRunStats | null>;
}
