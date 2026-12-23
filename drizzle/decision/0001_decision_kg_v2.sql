-- Phase 1 v2 sync statistics for local decision.db (additive, backward-compatible)
ALTER TABLE kg_sync_runs ADD COLUMN undated_docs_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE kg_sync_runs ADD COLUMN archive_edges_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE kg_sync_runs ADD COLUMN conflicts_count INTEGER NOT NULL DEFAULT 0;
