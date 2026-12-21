-- Derived Knowledge Graph & FTS5 Read Model (data/local/decision.db)
-- Strictly isolated from data/local/union.db (ADR-0010).

CREATE TABLE IF NOT EXISTS kg_nodes (
  node_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  label TEXT NOT NULL,
  case_id TEXT,
  summary TEXT NOT NULL DEFAULT '',
  props_json TEXT NOT NULL DEFAULT '{}',
  origin TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS kg_edges (
  edge_id TEXT PRIMARY KEY,
  src_id TEXT NOT NULL,
  predicate TEXT NOT NULL,
  dst_id TEXT NOT NULL,
  polarity TEXT NOT NULL DEFAULT 'neutral',
  weight REAL NOT NULL DEFAULT 1.0,
  origin TEXT NOT NULL,
  chunk_id TEXT,
  evidence_quote TEXT NOT NULL DEFAULT '',
  props_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS kg_chunks (
  chunk_id TEXT PRIMARY KEY,
  doc_node_id TEXT NOT NULL,
  rel_path TEXT NOT NULL,
  page_no INTEGER,
  heading_path TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS kg_chunks_fts USING fts5(
  chunk_id UNINDEXED,
  doc_node_id UNINDEXED,
  heading_path,
  content,
  tokenize='unicode61'
);

CREATE TABLE IF NOT EXISTS kg_sync_runs (
  run_id INTEGER PRIMARY KEY AUTOINCREMENT,
  synced_at TEXT NOT NULL,
  docs_count INTEGER NOT NULL,
  cases_count INTEGER NOT NULL,
  nodes_count INTEGER NOT NULL,
  edges_count INTEGER NOT NULL,
  chunks_count INTEGER NOT NULL,
  portal_linked INTEGER NOT NULL DEFAULT 0,
  finance_linked INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_kg_nodes_kind_case ON kg_nodes(kind, case_id);
CREATE INDEX IF NOT EXISTS idx_kg_edges_src_pred ON kg_edges(src_id, predicate);
CREATE INDEX IF NOT EXISTS idx_kg_edges_dst_pred ON kg_edges(dst_id, predicate);
CREATE INDEX IF NOT EXISTS idx_kg_chunks_doc ON kg_chunks(doc_node_id);
