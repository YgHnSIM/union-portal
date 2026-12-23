-- Versioned counterpart organization chart & official letter recipient catalog
-- Source of truth in union.db; synced one-way to apps/committee (ADR-0005, ADR-0009).

CREATE TABLE IF NOT EXISTS counterpart_org_revisions (
  revision_id TEXT PRIMARY KEY,
  org_code TEXT NOT NULL,
  org_name TEXT NOT NULL,
  version_label TEXT NOT NULL,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  status TEXT NOT NULL CHECK (status IN ('draft', 'active', 'superseded')),
  regulation_ref TEXT NOT NULL DEFAULT '',
  change_summary TEXT NOT NULL DEFAULT '',
  snapshot_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_counterpart_org_active
  ON counterpart_org_revisions(org_code)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_counterpart_org_rev_code_eff
  ON counterpart_org_revisions(org_code, effective_from DESC, revision_id DESC);

CREATE TABLE IF NOT EXISTS counterpart_org_units (
  revision_id TEXT NOT NULL REFERENCES counterpart_org_revisions(revision_id) ON DELETE CASCADE,
  unit_key TEXT NOT NULL,
  parent_key TEXT,
  node_kind TEXT NOT NULL CHECK (
    node_kind IN (
      'board',
      'head',
      'auditor',
      'direct_office',
      'division',
      'office',
      'branch',
      'field_office'
    )
  ),
  recipient_role TEXT NOT NULL CHECK (recipient_role IN ('receiver', 'dept', 'none')),
  group_label TEXT NOT NULL DEFAULT '',
  org_name TEXT NOT NULL,
  head_title TEXT NOT NULL DEFAULT '',
  short_label TEXT NOT NULL DEFAULT '',
  short_note TEXT NOT NULL DEFAULT '',
  duties_keywords TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  is_union_core INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 100,
  PRIMARY KEY (revision_id, unit_key),
  CHECK (parent_key IS NULL OR parent_key <> unit_key)
);

CREATE INDEX IF NOT EXISTS idx_counterpart_org_units_rev_order
  ON counterpart_org_units(revision_id, sort_order, unit_key);

CREATE TABLE IF NOT EXISTS counterpart_org_transitions (
  transition_id TEXT PRIMARY KEY,
  org_code TEXT NOT NULL,
  from_revision_id TEXT NOT NULL REFERENCES counterpart_org_revisions(revision_id) ON DELETE CASCADE,
  from_unit_key TEXT NOT NULL,
  to_revision_id TEXT NOT NULL REFERENCES counterpart_org_revisions(revision_id) ON DELETE CASCADE,
  to_unit_key TEXT NOT NULL,
  transition_type TEXT NOT NULL CHECK (
    transition_type IN ('renamed', 'merged', 'split', 'moved', 'abolished', 'created')
  ),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_counterpart_org_trans_rev
  ON counterpart_org_transitions(from_revision_id, to_revision_id);
