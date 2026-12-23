import { sql } from 'drizzle-orm';
import {
  check,
  integer,
  primaryKey,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core';

export const units = sqliteTable(
  'units',
  {
    code: text('code').primaryKey(),
    name: text('name').notNull(),
    officialName: text('official_name').notNull(),
    shortName: text('short_name').notNull(),
    fullName: text('full_name').notNull(),
    status: text('status').notNull(),
    openedOn: text('opened_on'),
    closedOn: text('closed_on'),
    ledgerSheet: text('ledger_sheet'),
    rawDir: text('raw_dir'),
    note: text('note').notNull().default(''),
  },
  (table) => [check('units_status_chk', sql`${table.status} IN ('active', 'closed')`)],
);

export const accounts = sqliteTable(
  'accounts',
  {
    category: text('category').notNull(),
    gwan: text('gwan').notNull(),
    hang: text('hang').notNull(),
    mok: text('mok').notNull(),
    description: text('description').notNull().default(''),
  },
  (table) => [primaryKey({ columns: [table.category, table.gwan, table.hang, table.mok] })],
);

export const people = sqliteTable(
  'people',
  {
    personId: text('person_id').primaryKey(),
    kind: text('kind').notNull(),
    name: text('name').notNull(),
    phone: text('phone').notNull().default(''),
    email: text('email').notNull().default(''),
    status: text('status').notNull(),
    note: text('note').notNull().default(''),
  },
  (table) => [
    check('people_kind_chk', sql`${table.kind} IN ('member', 'external')`),
    check(
      'people_status_chk',
      sql`${table.status} IN ('active', 'inactive', 'retired', 'withdrawn', 'leave')`,
    ),
  ],
);

export const memberProfiles = sqliteTable('member_profiles', {
  personId: text('person_id')
    .primaryKey()
    .references(() => people.personId, { onDelete: 'cascade' }),
  unitCode: text('unit_code')
    .notNull()
    .references(() => units.code),
  birthDate: text('birth_date').notNull().default(''),
  shift: text('shift').notNull().default(''),
  employmentType: text('employment_type').notNull().default(''),
  firstJoinedOn: text('first_joined_on').notNull().default(''),
  joinedOn: text('joined_on').notNull().default(''),
  leftOn: text('left_on').notNull().default(''),
  memberWish: text('member_wish').notNull().default(''),
  applicationDocKey: text('application_doc_key').notNull().default(''),
});

export const externalProfiles = sqliteTable('external_profiles', {
  personId: text('person_id')
    .primaryKey()
    .references(() => people.personId, { onDelete: 'cascade' }),
  org: text('org').notNull().default(''),
  category: text('category').notNull().default(''),
});

export const ledgerEntries = sqliteTable('ledger_entries', {
  txId: text('tx_id').primaryKey(),
  unitCode: text('unit_code')
    .notNull()
    .references(() => units.code),
  unitName: text('unit_name').notNull(),
  year: integer('year').notNull(),
  ym: text('ym').notNull(),
  date: text('date').notNull(),
  gubun: text('gubun').notNull(),
  gwan: text('gwan').notNull(),
  hang: text('hang').notNull(),
  mok: text('mok').notNull(),
  expType: text('exp_type').notNull().default(''),
  fund: text('fund').notNull().default(''),
  target: text('target').notNull().default(''),
  attrYm: text('attr_ym').notNull().default(''),
  inc: integer('inc').notNull().default(0),
  exp: integer('exp').notNull().default(0),
  unitBal: integer('unit_bal').notNull().default(0),
  note: text('note').notNull().default(''),
  memo: text('memo').notNull().default(''),
});

export const membershipEvents = sqliteTable(
  'membership_events',
  {
    eventId: text('event_id').primaryKey(),
    personId: text('person_id')
      .notNull()
      .references(() => people.personId, { onDelete: 'cascade' }),
    eventType: text('event_type').notNull(),
    eventDate: text('event_date').notNull(),
    fromUnit: text('from_unit').references(() => units.code),
    toUnit: text('to_unit').references(() => units.code),
    reasonCategory: text('reason_category').notNull().default(''),
    rejoinCategory: text('rejoin_category').notNull().default(''),
    reason: text('reason').notNull().default(''),
    docMdPath: text('doc_md_path').notNull().default(''),
    refundTxId: text('refund_tx_id').references(() => ledgerEntries.txId),
  },
  (table) => [
    check(
      'membership_events_type_chk',
      sql`${table.eventType} IN ('join', 'withdraw', 'rejoin', 'transfer', 'baseline_sync', 'ledger_import')`,
    ),
    check(
      'membership_events_reason_cat_chk',
      sql`${table.reasonCategory} IN ('정년퇴직', '계약만료·퇴직', '기타', '')`,
    ),
  ],
);

export const memberDocuments = sqliteTable(
  'member_documents',
  {
    docId: text('doc_id').primaryKey(),
    eventId: text('event_id')
      .notNull()
      .references(() => membershipEvents.eventId, { onDelete: 'cascade' }),
    personId: text('person_id')
      .notNull()
      .references(() => people.personId, { onDelete: 'cascade' }),
    docType: text('doc_type').notNull(),
    blobKey: text('blob_key').notNull().default(''),
    note: text('note').notNull().default(''),
    createdAt: text('created_at').notNull(),
  },
  (table) => [check('member_documents_type_chk', sql`${table.docType} IN ('가입서', '탈퇴서', '기타')`)],
);

export const personAliases = sqliteTable(
  'person_aliases',
  {
    alias: text('alias').primaryKey(),
    personId: text('person_id')
      .notNull()
      .references(() => people.personId, { onDelete: 'cascade' }),
    matchMode: text('match_mode').notNull().default('exact'),
    note: text('note').notNull().default(''),
  },
  (table) => [check('person_aliases_mode_chk', sql`${table.matchMode} IN ('exact', 'context_title')`)],
);

export const personRoles = sqliteTable(
  'person_roles',
  {
    roleId: text('role_id').primaryKey(),
    personId: text('person_id')
      .notNull()
      .references(() => people.personId, { onDelete: 'cascade' }),
    org: text('org').notNull().default(''),
    title: text('title').notNull(),
    publicDisclosure: text('public_disclosure').notNull().default('masked'),
    validFrom: text('valid_from'),
    validTo: text('valid_to'),
    isPrimary: integer('is_primary', { mode: 'boolean' }).notNull().default(true),
    roleScope: text('role_scope').notNull().default('other'),
    termLabel: text('term_label').notNull().default(''),
    appointedOn: text('appointed_on'),
    endedOn: text('ended_on'),
    endReason: text('end_reason').notNull().default(''),
    sortOrder: integer('sort_order').notNull().default(100),
    evidenceDocId: text('evidence_doc_id').notNull().default(''),
    note: text('note').notNull().default(''),
  },
  (table) => [
    check(
      'person_roles_disclosure_chk',
      sql`${table.publicDisclosure} IN ('public_official', 'masked')`,
    ),
    check(
      'person_roles_scope_chk',
      sql`${table.roleScope} IN ('executive', 'branch_head', 'auditor', 'special_committee', 'staff_rotating', 'external_rep', 'other')`,
    ),
  ],
);

export const organs = sqliteTable('organs', {
  code: text('code').primaryKey(),
  name: text('name').notNull(),
  bylawsRef: text('bylaws_ref').notNull().default(''),
  quorumRule: text('quorum_rule').notNull().default('majority_of_voting_members'),
  sortOrder: integer('sort_order').notNull().default(100),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
});

export const organMemberships = sqliteTable(
  'organ_memberships',
  {
    membershipId: text('membership_id').primaryKey(),
    organCode: text('organ_code')
      .notNull()
      .references(() => organs.code, { onDelete: 'restrict' }),
    personId: text('person_id')
      .notNull()
      .references(() => people.personId, { onDelete: 'cascade' }),
    roleId: text('role_id').references(() => personRoles.roleId, { onDelete: 'set null' }),
    seatType: text('seat_type').notNull(),
    seatTitle: text('seat_title').notNull(),
    termLabel: text('term_label').notNull().default(''),
    validFrom: text('valid_from'),
    validTo: text('valid_to'),
    endedOn: text('ended_on'),
    endReason: text('end_reason').notNull().default(''),
    sortOrder: integer('sort_order').notNull().default(100),
    note: text('note').notNull().default(''),
  },
  (table) => [
    check(
      'organ_memberships_seat_chk',
      sql`${table.seatType} IN ('chair', 'voting', 'observer')`,
    ),
  ],
);

export const stripTokens = sqliteTable(
  'strip_tokens',
  {
    category: text('category').notNull(),
    token: text('token').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.category, table.token] }),
    check('strip_tokens_cat_chk', sql`${table.category} IN ('honorific', 'modifier', 'title')`),
  ],
);

export const privacyRules = sqliteTable(
  'privacy_rules',
  {
    ruleType: text('rule_type').notNull(),
    matchKey: text('match_key').notNull(),
    replacement: text('replacement').notNull().default(''),
    note: text('note').notNull().default(''),
  },
  (table) => [
    primaryKey({ columns: [table.ruleType, table.matchKey] }),
    check(
      'privacy_rules_type_chk',
      sql`${table.ruleType} IN ('forbidden_name', 'target_mask', 'note_replacement')`,
    ),
  ],
);

export const ledgerPersonLinks = sqliteTable(
  'ledger_person_links',
  {
    txId: text('tx_id')
      .notNull()
      .references(() => ledgerEntries.txId, { onDelete: 'cascade' }),
    personId: text('person_id')
      .notNull()
      .references(() => people.personId, { onDelete: 'cascade' }),
    matchField: text('match_field').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.txId, table.personId] }),
    check('ledger_person_links_field_chk', sql`${table.matchField} IN ('target', 'note')`),
  ],
);

export const documentLedgerLinks = sqliteTable(
  'document_ledger_links',
  {
    docId: text('doc_id').notNull(),
    txId: text('tx_id')
      .notNull()
      .references(() => ledgerEntries.txId, { onDelete: 'restrict' }),
    relationNote: text('relation_note').notNull().default(''),
    createdAt: text('created_at').notNull(),
  },
  (table) => [primaryKey({ columns: [table.docId, table.txId] })],
);

export const syncMetadata = sqliteTable('sync_metadata', {
  syncKey: text('sync_key').primaryKey(),
  valueJson: text('value_json').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const counterpartOrgRevisions = sqliteTable(
  'counterpart_org_revisions',
  {
    revisionId: text('revision_id').primaryKey(),
    orgCode: text('org_code').notNull(),
    orgName: text('org_name').notNull(),
    versionLabel: text('version_label').notNull(),
    effectiveFrom: text('effective_from').notNull(),
    effectiveTo: text('effective_to'),
    status: text('status').notNull(),
    regulationRef: text('regulation_ref').notNull().default(''),
    changeSummary: text('change_summary').notNull().default(''),
    snapshotHash: text('snapshot_hash').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    check(
      'counterpart_org_rev_status_chk',
      sql`${table.status} IN ('draft', 'active', 'superseded')`,
    ),
  ],
);

export const counterpartOrgUnits = sqliteTable(
  'counterpart_org_units',
  {
    revisionId: text('revision_id')
      .notNull()
      .references(() => counterpartOrgRevisions.revisionId, { onDelete: 'cascade' }),
    unitKey: text('unit_key').notNull(),
    parentKey: text('parent_key'),
    nodeKind: text('node_kind').notNull(),
    recipientRole: text('recipient_role').notNull(),
    groupLabel: text('group_label').notNull().default(''),
    orgName: text('org_name').notNull(),
    headTitle: text('head_title').notNull().default(''),
    shortLabel: text('short_label').notNull().default(''),
    shortNote: text('short_note').notNull().default(''),
    dutiesKeywords: text('duties_keywords').notNull().default(''),
    address: text('address').notNull().default(''),
    isUnionCore: integer('is_union_core', { mode: 'boolean' }).notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(100),
  },
  (table) => [
    primaryKey({ columns: [table.revisionId, table.unitKey] }),
    check(
      'counterpart_org_units_kind_chk',
      sql`${table.nodeKind} IN ('board', 'head', 'auditor', 'direct_office', 'division', 'office', 'branch', 'field_office')`,
    ),
    check(
      'counterpart_org_units_role_chk',
      sql`${table.recipientRole} IN ('receiver', 'dept', 'none')`,
    ),
  ],
);

export const counterpartOrgTransitions = sqliteTable(
  'counterpart_org_transitions',
  {
    transitionId: text('transition_id').primaryKey(),
    orgCode: text('org_code').notNull(),
    fromRevisionId: text('from_revision_id')
      .notNull()
      .references(() => counterpartOrgRevisions.revisionId, { onDelete: 'cascade' }),
    fromUnitKey: text('from_unit_key').notNull(),
    toRevisionId: text('to_revision_id')
      .notNull()
      .references(() => counterpartOrgRevisions.revisionId, { onDelete: 'cascade' }),
    toUnitKey: text('to_unit_key').notNull(),
    transitionType: text('transition_type').notNull(),
    note: text('note').notNull().default(''),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    check(
      'counterpart_org_trans_type_chk',
      sql`${table.transitionType} IN ('renamed', 'merged', 'split', 'moved', 'abolished', 'created')`,
    ),
  ],
);
