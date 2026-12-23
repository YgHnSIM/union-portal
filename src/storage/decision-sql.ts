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
