/**
 * Runtime-agnostic SQLite/D1 row mappers and FTS5 query builder for the Decision KG.
 * Zero node:* imports — shared across local libsql and Cloudflare D1 adapters.
 */
import type {
  ArgumentPolarity,
  EpistemicOrigin,
  KgEdge,
  KgEdgeKind,
  KgNode,
  KgNodeKind,
} from '../domain/decision-ontology.js';
import type { KgSyncRunStats } from './decision-repositories.js';

export const DECISION_KG_SCHEMA_VERSION = 2;
export const SCHEMA_VERSION = DECISION_KG_SCHEMA_VERSION;

export function buildSafeFtsQuery(rawQuery: string): string {
  const tokens = String(rawQuery ?? '')
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/"/g, '').trim())
    .filter((t) => t.length > 0);
  if (tokens.length === 0) return '';
  return tokens.map((t) => `"${t}"`).join(' AND ');
}

export function rowToKgNode(row: Record<string, unknown>): KgNode {
  return {
    nodeId: String(row.node_id),
    kind: String(row.kind) as KgNodeKind,
    label: String(row.label),
    caseId: row.case_id ? String(row.case_id) : null,
    summary: String(row.summary ?? ''),
    props: JSON.parse(String(row.props_json || '{}')) as Record<string, unknown>,
    origin: String(row.origin) as EpistemicOrigin,
    updatedAt: String(row.updated_at),
  };
}

export function rowToKgEdge(row: Record<string, unknown>): KgEdge {
  return {
    edgeId: String(row.edge_id),
    srcId: String(row.src_id),
    predicate: String(row.predicate) as KgEdgeKind,
    dstId: String(row.dst_id),
    polarity: String(row.polarity ?? 'neutral') as ArgumentPolarity,
    weight: Number(row.weight ?? 1),
    origin: String(row.origin) as EpistemicOrigin,
    chunkId: row.chunk_id ? String(row.chunk_id) : null,
    evidenceQuote: String(row.evidence_quote ?? ''),
    props: JSON.parse(String(row.props_json || '{}')) as Record<string, unknown>,
  };
}

export function rowToKgSyncRunStats(row: Record<string, unknown>): KgSyncRunStats {
  return {
    syncedAt: String(row.synced_at),
    docsCount: Number(row.docs_count),
    casesCount: Number(row.cases_count),
    nodesCount: Number(row.nodes_count),
    edgesCount: Number(row.edges_count),
    chunksCount: Number(row.chunks_count),
    portalLinked: Number(row.portal_linked ?? 0),
    financeLinked: Number(row.finance_linked ?? 0),
    undatedDocsCount: Number(row.undated_docs_count ?? 0),
    archiveEdgesCount: Number(row.archive_edges_count ?? 0),
    conflictsCount: Number(row.conflicts_count ?? 0),
  };
}
