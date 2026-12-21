-- Model B organ governance normalization (ADR-0009)
-- 1. Disambiguate person_roles.role_scope: 'committee' -> 'special_committee'
CREATE TABLE person_roles_new (
  role_id TEXT PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES people(person_id) ON DELETE CASCADE,
  org TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  public_disclosure TEXT NOT NULL DEFAULT 'masked' CHECK (public_disclosure IN ('public_official', 'masked')),
  valid_from TEXT,
  valid_to TEXT,
  is_primary INTEGER NOT NULL DEFAULT 1,
  role_scope TEXT NOT NULL DEFAULT 'other' CHECK (role_scope IN ('executive', 'branch_head', 'auditor', 'special_committee', 'staff_rotating', 'external_rep', 'other')),
  term_label TEXT NOT NULL DEFAULT '',
  appointed_on TEXT,
  ended_on TEXT,
  end_reason TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 100,
  evidence_doc_id TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT ''
);

INSERT INTO person_roles_new (
  role_id, person_id, org, title, public_disclosure, valid_from, valid_to, is_primary,
  role_scope, term_label, appointed_on, ended_on, end_reason, sort_order, evidence_doc_id, note
)
SELECT
  role_id, person_id, org, title, public_disclosure, valid_from, valid_to, is_primary,
  CASE WHEN role_scope = 'committee' THEN 'special_committee' ELSE role_scope END,
  term_label, appointed_on, ended_on, end_reason, sort_order, evidence_doc_id, note
FROM person_roles;

DROP TABLE person_roles;
ALTER TABLE person_roles_new RENAME TO person_roles;

CREATE INDEX IF NOT EXISTS idx_person_roles_person ON person_roles(person_id);
CREATE INDEX IF NOT EXISTS idx_person_roles_scope_order ON person_roles(role_scope, sort_order, role_id);

-- 2. Statutory organs (bylaws Art. 13)
CREATE TABLE IF NOT EXISTS organs (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  bylaws_ref TEXT NOT NULL DEFAULT '',
  quorum_rule TEXT NOT NULL DEFAULT 'majority_of_voting_members',
  sort_order INTEGER NOT NULL DEFAULT 100,
  is_active INTEGER NOT NULL DEFAULT 1
);

INSERT OR IGNORE INTO organs (code, name, bylaws_ref, quorum_rule, sort_order, is_active) VALUES
  ('OP_COMMITTEE', '운영위원회', '제13조제2호·제23조~제25조', 'majority_of_voting_members', 10, 1),
  ('AUDIT_COMMITTEE', '회계감사위원회', '제13조제3호·제31조④⑤', 'audit_inspection', 20, 1),
  ('ELECTION_COMMITTEE', '선거관리위원회', '제13조제4호·제25조제12호', 'commission_majority', 30, 1);

-- 3. Organ memberships (enforces 1 active seat per person per organ)
CREATE TABLE IF NOT EXISTS organ_memberships (
  membership_id TEXT PRIMARY KEY,
  organ_code TEXT NOT NULL REFERENCES organs(code) ON DELETE RESTRICT,
  person_id TEXT NOT NULL REFERENCES people(person_id) ON DELETE CASCADE,
  role_id TEXT REFERENCES person_roles(role_id) ON DELETE SET NULL,
  seat_type TEXT NOT NULL CHECK (seat_type IN ('chair', 'voting', 'observer')),
  seat_title TEXT NOT NULL,
  term_label TEXT NOT NULL DEFAULT '',
  valid_from TEXT,
  valid_to TEXT,
  ended_on TEXT,
  end_reason TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 100,
  note TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_organ_memberships_organ_order
  ON organ_memberships(organ_code, sort_order, membership_id);
CREATE INDEX IF NOT EXISTS idx_organ_memberships_person
  ON organ_memberships(person_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_organ_active_person
  ON organ_memberships(organ_code, person_id)
  WHERE valid_to IS NULL AND ended_on IS NULL;

-- 4. Deterministic backfill from active person_roles
WITH candidates AS (
  SELECT
    'OP_COMMITTEE' AS organ_code,
    person_id,
    role_id,
    CASE
      WHEN role_scope = 'executive' AND title = '위원장' THEN 'chair'
      WHEN role_scope IN ('executive', 'branch_head') THEN 'voting'
      ELSE 'observer'
    END AS seat_type,
    title AS seat_title,
    term_label,
    valid_from,
    sort_order,
    CASE
      WHEN role_scope = 'auditor' THEN '규약상 감사 배석(표결 정족수 불산입)'
      ELSE '초기 마이그레이션 자동 배정'
    END AS note
  FROM person_roles
  WHERE valid_to IS NULL
    AND ended_on IS NULL
    AND role_scope IN ('executive', 'branch_head', 'auditor')

  UNION ALL

  SELECT
    'AUDIT_COMMITTEE' AS organ_code,
    person_id,
    role_id,
    CASE WHEN title = '감사' THEN 'chair' ELSE 'voting' END AS seat_type,
    title AS seat_title,
    term_label,
    valid_from,
    sort_order,
    '초기 마이그레이션 자동 배정' AS note
  FROM person_roles
  WHERE valid_to IS NULL
    AND ended_on IS NULL
    AND role_scope = 'auditor'

  UNION ALL

  SELECT
    'ELECTION_COMMITTEE' AS organ_code,
    person_id,
    role_id,
    CASE WHEN title LIKE '%위원장%' THEN 'chair' ELSE 'voting' END AS seat_type,
    title AS seat_title,
    term_label,
    valid_from,
    sort_order,
    '초기 마이그레이션 자동 배정' AS note
  FROM person_roles
  WHERE valid_to IS NULL
    AND ended_on IS NULL
    AND role_scope = 'special_committee'
    AND (org LIKE '%선거관리%' OR title LIKE '%선거관리%')
),
dedup AS (
  SELECT
    *,
    ROW_NUMBER() OVER (
      PARTITION BY organ_code, person_id
      ORDER BY sort_order ASC, role_id ASC
    ) AS rn
  FROM candidates
)
INSERT INTO organ_memberships (
  membership_id, organ_code, person_id, role_id, seat_type, seat_title,
  term_label, valid_from, valid_to, ended_on, end_reason, sort_order, note
)
SELECT
  'OM-' || printf('%04d', ROW_NUMBER() OVER (ORDER BY organ_code ASC, sort_order ASC, role_id ASC)),
  organ_code,
  person_id,
  role_id,
  seat_type,
  seat_title,
  term_label,
  valid_from,
  NULL,
  NULL,
  '',
  sort_order,
  note
FROM dedup
WHERE rn = 1;
