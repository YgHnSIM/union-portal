/**
 * SQLite + FTS5 implementation of DecisionRepositories for data/local/decision.db.
 * Strictly isolated from data/local/union.db (ADR-0010).
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createClient, type Client } from '@libsql/client';
import type {
  ArgumentPolarity,
  EpistemicOrigin,
  KgChunk,
  KgEdge,
  KgEdgeKind,
  KgNode,
  KgNodeKind,
} from '../../domain/decision-ontology.js';
import type {
  DecisionRepositories,
  KgChunkSearchHit,
  KgSyncRunStats,
} from '../decision-repositories.js';
import { migrateSqlite } from './migrate.js';

export interface DecisionDbConnection {
  client: Client;
  dbPath: string;
  repos: SqliteDecisionRepositories;
  close(): void;
}

export function buildSafeFtsQuery(rawQuery: string): string {
  const tokens = String(rawQuery ?? '')
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/"/g, '').trim())
    .filter((t) => t.length > 0);
  if (tokens.length === 0) return '';
  return tokens.map((t) => `"${t}"`).join(' AND ');
}

function rowToNode(row: Record<string, unknown>): KgNode {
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

function rowToEdge(row: Record<string, unknown>): KgEdge {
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

export class SqliteDecisionRepositories implements DecisionRepositories {
  constructor(private readonly client: Client) {}

  async replaceGraph(params: {
    nodes: KgNode[];
    edges: KgEdge[];
    chunks: KgChunk[];
    stats: KgSyncRunStats;
  }): Promise<void> {
    const tx = await this.client.transaction('write');
    try {
      await tx.execute('DELETE FROM kg_chunks_fts');
      await tx.execute('DELETE FROM kg_chunks');
      await tx.execute('DELETE FROM kg_edges');
      await tx.execute('DELETE FROM kg_nodes');

      const nodeBatchSize = 100;
      for (let i = 0; i < params.nodes.length; i += nodeBatchSize) {
        const slice = params.nodes.slice(i, i + nodeBatchSize);
        for (const n of slice) {
          await tx.execute({
            sql: `INSERT OR REPLACE INTO kg_nodes (node_id, kind, label, case_id, summary, props_json, origin, updated_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            args: [
              n.nodeId,
              n.kind,
              n.label,
              n.caseId,
              n.summary,
              JSON.stringify(n.props),
              n.origin,
              n.updatedAt,
            ],
          });
        }
      }

      for (const e of params.edges) {
        await tx.execute({
          sql: `INSERT OR REPLACE INTO kg_edges (edge_id, src_id, predicate, dst_id, polarity, weight, origin, chunk_id, evidence_quote, props_json)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [
            e.edgeId,
            e.srcId,
            e.predicate,
            e.dstId,
            e.polarity,
            e.weight,
            e.origin,
            e.chunkId,
            e.evidenceQuote,
            JSON.stringify(e.props),
          ],
        });
      }

      for (const c of params.chunks) {
        await tx.execute({
          sql: `INSERT OR REPLACE INTO kg_chunks (chunk_id, doc_node_id, rel_path, page_no, heading_path, content)
                VALUES (?, ?, ?, ?, ?, ?)`,
          args: [c.chunkId, c.docNodeId, c.relPath, c.pageNo, c.headingPath, c.content],
        });
        await tx.execute({
          sql: `INSERT INTO kg_chunks_fts (chunk_id, doc_node_id, heading_path, content)
                VALUES (?, ?, ?, ?)`,
          args: [c.chunkId, c.docNodeId, c.headingPath, c.content],
        });
      }

      await tx.execute({
        sql: `INSERT INTO kg_sync_runs (synced_at, docs_count, cases_count, nodes_count, edges_count, chunks_count, portal_linked, finance_linked)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          params.stats.syncedAt,
          params.stats.docsCount,
          params.stats.casesCount,
          params.stats.nodesCount,
          params.stats.edgesCount,
          params.stats.chunksCount,
          params.stats.portalLinked,
          params.stats.financeLinked,
        ],
      });

      await tx.commit();
    } catch (err) {
      await tx.rollback();
      throw err;
    }
  }

  async listNodes(filter?: { kind?: KgNodeKind; caseId?: string }): Promise<KgNode[]> {
    const clauses: string[] = [];
    const args: Array<string | number | null> = [];
    if (filter?.kind) {
      clauses.push('kind = ?');
      args.push(filter.kind);
    }
    if (filter?.caseId) {
      clauses.push('case_id = ?');
      args.push(filter.caseId);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const res = await this.client.execute({
      sql: `SELECT * FROM kg_nodes ${where} ORDER BY kind ASC, node_id ASC`,
      args,
    });
    return res.rows.map((r) => rowToNode(r as unknown as Record<string, unknown>));
  }

  async findNode(nodeId: string): Promise<KgNode | null> {
    const res = await this.client.execute({
      sql: 'SELECT * FROM kg_nodes WHERE node_id = ? LIMIT 1',
      args: [nodeId],
    });
    const row = res.rows[0];
    return row ? rowToNode(row as unknown as Record<string, unknown>) : null;
  }

  async listEdges(filter?: {
    srcId?: string;
    dstId?: string;
    predicate?: string;
  }): Promise<KgEdge[]> {
    const clauses: string[] = [];
    const args: Array<string | number | null> = [];
    if (filter?.srcId) {
      clauses.push('src_id = ?');
      args.push(filter.srcId);
    }
    if (filter?.dstId) {
      clauses.push('dst_id = ?');
      args.push(filter.dstId);
    }
    if (filter?.predicate) {
      clauses.push('predicate = ?');
      args.push(filter.predicate);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const res = await this.client.execute({
      sql: `SELECT * FROM kg_edges ${where}`,
      args,
    });
    return res.rows.map((r) => rowToEdge(r as unknown as Record<string, unknown>));
  }

  async searchChunks(query: string, limit = 20): Promise<KgChunkSearchHit[]> {
    const ftsQuery = buildSafeFtsQuery(query);
    if (!ftsQuery) return [];
    const lim = Math.max(1, Math.min(limit, 100));
    try {
      const res = await this.client.execute({
        sql: `SELECT c.chunk_id, c.doc_node_id, c.rel_path, c.page_no, c.heading_path,
                     snippet(kg_chunks_fts, 3, '«', '»', ' … ', 24) AS snip,
                     bm25(kg_chunks_fts) AS rank
              FROM kg_chunks_fts
              JOIN kg_chunks c ON c.chunk_id = kg_chunks_fts.chunk_id
              WHERE kg_chunks_fts MATCH ?
              ORDER BY rank
              LIMIT ?`,
        args: [ftsQuery, lim],
      });
      return res.rows.map((r) => ({
        chunkId: String(r.chunk_id),
        docNodeId: String(r.doc_node_id),
        relPath: String(r.rel_path),
        pageNo: r.page_no !== null && r.page_no !== undefined ? Number(r.page_no) : null,
        headingPath: String(r.heading_path ?? ''),
        snippet: String(r.snip ?? ''),
        rank: Number(r.rank ?? 0),
      }));
    } catch {
      // Fallback LIKE search if FTS5 encounters unexpected token pattern
      const like = `%${query.trim()}%`;
      const res = await this.client.execute({
        sql: `SELECT chunk_id, doc_node_id, rel_path, page_no, heading_path, substr(content, 1, 220) AS snip
              FROM kg_chunks
              WHERE content LIKE ? OR heading_path LIKE ?
              LIMIT ?`,
        args: [like, like, lim],
      });
      return res.rows.map((r) => ({
        chunkId: String(r.chunk_id),
        docNodeId: String(r.doc_node_id),
        relPath: String(r.rel_path),
        pageNo: r.page_no !== null && r.page_no !== undefined ? Number(r.page_no) : null,
        headingPath: String(r.heading_path ?? ''),
        snippet: String(r.snip ?? ''),
        rank: 0,
      }));
    }
  }

  async searchNodes(
    query: string,
    filter?: { kind?: KgNodeKind; caseId?: string; limit?: number },
  ): Promise<KgNode[]> {
    const q = query.trim();
    const like = `%${q}%`;
    const clauses: string[] = [];
    const args: Array<string | number | null> = [];
    if (q) {
      clauses.push('(label LIKE ? OR summary LIKE ? OR node_id LIKE ?)');
      args.push(like, like, like);
    }
    if (filter?.kind) {
      clauses.push('kind = ?');
      args.push(filter.kind);
    }
    if (filter?.caseId) {
      clauses.push('case_id = ?');
      args.push(filter.caseId);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const lim = Math.max(1, Math.min(filter?.limit ?? 40, 200));
    args.push(lim);
    const res = await this.client.execute({
      sql: `SELECT * FROM kg_nodes ${where} ORDER BY kind ASC, node_id ASC LIMIT ?`,
      args,
    });
    return res.rows.map((r) => rowToNode(r as unknown as Record<string, unknown>));
  }

  async listChunks(): Promise<KgChunk[]> {
    const res = await this.client.execute(
      'SELECT * FROM kg_chunks ORDER BY rowid ASC',
    );
    return res.rows.map((r) => ({
      chunkId: String(r.chunk_id),
      docNodeId: String(r.doc_node_id),
      relPath: String(r.rel_path),
      pageNo: r.page_no !== null && r.page_no !== undefined ? Number(r.page_no) : null,
      headingPath: String(r.heading_path ?? ''),
      content: String(r.content),
    }));
  }

  async listChunksByDoc(docNodeId: string): Promise<KgChunk[]> {
    const res = await this.client.execute({
      sql: 'SELECT * FROM kg_chunks WHERE doc_node_id = ? ORDER BY rowid ASC',
      args: [docNodeId],
    });
    return res.rows.map((r) => ({
      chunkId: String(r.chunk_id),
      docNodeId: String(r.doc_node_id),
      relPath: String(r.rel_path),
      pageNo: r.page_no !== null && r.page_no !== undefined ? Number(r.page_no) : null,
      headingPath: String(r.heading_path ?? ''),
      content: String(r.content),
    }));
  }

  async getLatestSyncRun(): Promise<KgSyncRunStats | null> {
    const res = await this.client.execute(
      'SELECT * FROM kg_sync_runs ORDER BY run_id DESC LIMIT 1',
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      syncedAt: String(row.synced_at),
      docsCount: Number(row.docs_count),
      casesCount: Number(row.cases_count),
      nodesCount: Number(row.nodes_count),
      edgesCount: Number(row.edges_count),
      chunksCount: Number(row.chunks_count),
      portalLinked: Number(row.portal_linked),
      financeLinked: Number(row.finance_linked),
    };
  }
}

export async function openDecisionDbConnection(
  dbPath: string,
  migrationsDir: string,
): Promise<DecisionDbConnection> {
  const absPath = path.resolve(dbPath);
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  const client = createClient({ url: pathToFileURL(absPath).href });
  await client.execute('PRAGMA journal_mode = WAL;');
  await client.execute('PRAGMA busy_timeout = 5000;');
  await migrateSqlite(client, migrationsDir);
  return {
    client,
    dbPath: absPath,
    repos: new SqliteDecisionRepositories(client),
    close() {
      client.close();
    },
  };
}
