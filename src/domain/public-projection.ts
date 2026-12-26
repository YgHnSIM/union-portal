import {
  inferRoleScope,
  isActiveOrganMembership,
  isActiveRole,
  isPortalEligibleRoleScope,
  summarizeOrganQuorum,
} from './organ-governance.js';
import {
  computePrivacyHashes,
  sanitizeLedgerRecords,
  type PrivacyHashIndex,
} from './privacy.js';
import type {
  DirectoryBundle,
  DocCategory,
  DocumentLedgerLink,
  LedgerEntry,
  OrganSeatType,
  Unit,
} from './types.js';

export interface PublicLedgerMeta {
  syncedAt: string;
  totalRecords: number;
  monthsRange: [string, string];
  sanitized: boolean;
}

export interface PublicLedgerRecord {
  tx_id: string;
  unit: string;
  year: number;
  ym: string;
  date: string;
  gubun: string;
  gwan: string;
  hang: string;
  mok: string;
  exp_type: string;
  fund: string;
  target: string;
  attr_ym: string;
  inc: number;
  exp: number;
  unit_bal: number;
  note: string;
  memo: string;
}

export interface PublicLedgerJson {
  meta: PublicLedgerMeta;
  records: PublicLedgerRecord[];
}

export type ClientLedgerRecord = Omit<
  PublicLedgerRecord,
  'memo' | 'unit_bal' | 'exp_type' | 'attr_ym' | 'note' | 'inc' | 'exp'
> & {
  exp_type?: string;
  attr_ym?: string;
  note?: string;
  inc?: number;
  exp?: number;
};

export interface ClientLedgerJson {
  meta: PublicLedgerMeta;
  records: ClientLedgerRecord[];
}

export interface OrgUnitSummary {
  code: string;
  officialName: string;
  shortName: string;
  fullName: string;
  status: string;
  activeCount: number;
  byEmployment: Record<string, number>;
  byShift: Record<string, number>;
}

export interface MonthlyMembershipFlow {
  ym: string;
  joins: number;
  rejoins: number;
  withdraws: number;
  transfers: number;
}

export interface OrgSummaryJson {
  generatedAt: string;
  totalActive: number;
  totalHistorical: number;
  units: OrgUnitSummary[];
  monthlyFlows: MonthlyMembershipFlow[];
}

export interface PublicOfficialRecord {
  roleId: string;
  personId: string;
  kind: string;
  roleScope?: string;
  opCommitteeSeat?: OrganSeatType | null;
  termLabel?: string;
  sortOrder?: number;
  name: string;
  org: string;
  title: string;
  memberUnitCode?: string | null;
  memberUnitName?: string | null;
  validFrom: string | null;
  validTo: string | null;
  isPrimary: boolean;
}

export interface PublicOrganSummary {
  code: string;
  name: string;
  votingCount: number;
  observerCount: number;
  quorumRequired: number;
}

export interface PublicOfficialsJson {
  officials: PublicOfficialRecord[];
  organs?: PublicOrganSummary[];
}

export interface PublicLinkEntry {
  txId: string;
  docId: string;
  docTitle: string;
  category: DocCategory;
  route: string;
  relationNote: string;
}

export interface PublicDocumentLinksJson {
  links: Array<{
    docId: string;
    txId: string;
    relationNote: string;
    createdAt: string;
  }>;
}

export function toPublicLedgerRecord(entry: LedgerEntry): PublicLedgerRecord {
  return {
    tx_id: entry.txId,
    unit: entry.unitName,
    year: entry.year,
    ym: entry.ym,
    date: entry.date,
    gubun: entry.gubun,
    gwan: entry.gwan,
    hang: entry.hang,
    mok: entry.mok,
    exp_type: entry.expType,
    fund: entry.fund,
    target: entry.target,
    attr_ym: entry.attrYm,
    inc: entry.inc,
    exp: entry.exp,
    unit_bal: entry.unitBal,
    note: entry.note,
    memo: entry.memo,
  };
}

export function fromPublicLedgerRecord(
  record: PublicLedgerRecord,
  unitCode = '',
): LedgerEntry {
  return {
    txId: record.tx_id,
    unitCode,
    unitName: record.unit,
    year: record.year,
    ym: record.ym,
    date: record.date,
    gubun: record.gubun,
    gwan: record.gwan,
    hang: record.hang,
    mok: record.mok,
    expType: record.exp_type,
    fund: record.fund,
    target: record.target,
    attrYm: record.attr_ym,
    inc: record.inc,
    exp: record.exp,
    unitBal: record.unit_bal,
    note: record.note,
    memo: record.memo,
  };
}

export function publicLedgerToEntries(
  pub: Pick<PublicLedgerJson, 'records'>,
  unitByName?: ReadonlyMap<string, Unit>,
): LedgerEntry[] {
  return pub.records.map((r) =>
    fromPublicLedgerRecord(r, unitByName?.get(r.unit)?.code ?? ''),
  );
}

/**
 * Projects a public ledger into the slimmer client runtime payload used by
 * `_site/accounting/data/public_ledger.js` (dashboard & ledger explorer).
 * Strips client-unused `memo` and `unit_bal` fields and omits empty/zero optional
 * properties while leaving `PublicLedgerJson` (and `public_ledger.json`) untouched.
 */
export function toClientLedgerPayload(ledger: PublicLedgerJson): ClientLedgerJson {
  return {
    meta: ledger.meta,
    records: ledger.records.map((r) => {
      const rec: ClientLedgerRecord = {
        tx_id: r.tx_id,
        unit: r.unit,
        year: r.year,
        ym: r.ym,
        date: r.date,
        gubun: r.gubun,
        gwan: r.gwan,
        hang: r.hang,
        mok: r.mok,
        fund: r.fund,
        target: r.target,
      };
      if (r.exp_type) rec.exp_type = r.exp_type;
      if (r.attr_ym) rec.attr_ym = r.attr_ym;
      if (r.inc) rec.inc = r.inc;
      if (r.exp) rec.exp = r.exp;
      if (r.note) rec.note = r.note;
      return rec;
    }),
  };
}

/**
 * Determines whether a public_official record should appear on the public /union/ portal
 * (excludes external reps, rotating staff, and 'other' roles per ADR-0003;
 * permits external persons only when appointed as union auditors).
 */
export function isActiveUnionOfficialForPortal(
  official: PublicOfficialRecord,
  currentYm: string,
): boolean {
  if (!isPortalEligibleRoleScope(official.roleScope)) {
    return false;
  }
  if (official.kind !== 'member' && official.roleScope !== 'auditor') {
    return false;
  }
  if (!official.name) return false;
  return isActiveRole(
    { validFrom: official.validFrom, validTo: official.validTo },
    currentYm,
  );
}

export interface BuildPublicProjectionInput {
  units: Unit[];
  bundle: DirectoryBundle;
  ledgerEntries: LedgerEntry[];
  docLinks: DocumentLedgerLink[];
  salt: string;
  syncMeta?: { syncedAt?: string; monthsRange?: [string, string] };
  nowIso?: string;
}

export interface PublicProjectionSnapshot {
  ledger: PublicLedgerJson;
  orgSummary: OrgSummaryJson;
  officials: PublicOfficialsJson;
  documentLinks: PublicDocumentLinksJson;
  privacyHashes: PrivacyHashIndex;
}

export function buildPublicProjectionSnapshot(
  input: BuildPublicProjectionInput,
): PublicProjectionSnapshot {
  const { units, bundle, ledgerEntries, docLinks, salt, syncMeta } = input;
  const nowStamp = (input.nowIso ?? new Date().toISOString()).slice(0, 19);

  // 1. ledger_public.json
  const sanitizedEntries = sanitizeLedgerRecords(ledgerEntries, bundle);
  const yms = sanitizedEntries.map((r) => r.ym).filter(Boolean).sort();
  const monthsRange: [string, string] = syncMeta?.monthsRange ?? [
    yms[0] ?? '',
    yms[yms.length - 1] ?? '',
  ];
  const ledger: PublicLedgerJson = {
    meta: {
      syncedAt: syncMeta?.syncedAt ?? nowStamp,
      totalRecords: sanitizedEntries.length,
      monthsRange,
      sanitized: true,
    },
    records: sanitizedEntries.map(toPublicLedgerRecord),
  };

  // 2. org_summary.json (strictly aggregated, non-PII)
  const activeMembers = bundle.members.filter((m) => m.status === 'active');
  const byUnit = units.map((u) => {
    const unitActive = activeMembers.filter((m) => m.unitCode === u.code);
    const byEmployment: Record<string, number> = {};
    const byShift: Record<string, number> = {};
    for (const m of unitActive) {
      const emp = m.employmentType || '미지정';
      const sh = m.shift || '미지정';
      byEmployment[emp] = (byEmployment[emp] ?? 0) + 1;
      byShift[sh] = (byShift[sh] ?? 0) + 1;
    }
    return {
      code: u.code,
      officialName: u.officialName,
      shortName: u.shortName,
      fullName: u.fullName,
      status: u.status,
      activeCount: unitActive.length,
      byEmployment,
      byShift,
    };
  });

  const monthlyFlowsMap = new Map<string, MonthlyMembershipFlow>();
  for (const ev of bundle.membershipEvents) {
    if (!['join', 'rejoin', 'withdraw', 'transfer'].includes(ev.eventType)) continue;
    const ym = ev.eventDate.slice(0, 7);
    const cur = monthlyFlowsMap.get(ym) ?? {
      ym,
      joins: 0,
      rejoins: 0,
      withdraws: 0,
      transfers: 0,
    };
    if (ev.eventType === 'join') cur.joins += 1;
    else if (ev.eventType === 'rejoin') cur.rejoins += 1;
    else if (ev.eventType === 'withdraw') cur.withdraws += 1;
    else if (ev.eventType === 'transfer') cur.transfers += 1;
    monthlyFlowsMap.set(ym, cur);
  }

  const orgSummary: OrgSummaryJson = {
    generatedAt: nowStamp,
    totalActive: activeMembers.length,
    totalHistorical: bundle.members.length,
    units: byUnit,
    monthlyFlows: [...monthlyFlowsMap.values()].sort((a, b) =>
      a.ym.localeCompare(b.ym),
    ),
  };

  // 3. public_officials.json (only public_official roles, no phone/email/birthDate)
  const personById = new Map(bundle.people.map((p) => [p.personId, p]));
  const memberById = new Map(bundle.members.map((m) => [m.personId, m]));
  const unitByCode = new Map(units.map((u) => [u.code, u]));
  const allMemberships = bundle.organMemberships ?? [];
  const activeOpSeatByPerson = new Map(
    allMemberships
      .filter((m) => m.organCode === 'OP_COMMITTEE' && isActiveOrganMembership(m))
      .map((m) => [m.personId, m.seatType]),
  );
  const officialEntries: PublicOfficialRecord[] = bundle.roles
    .filter((r) => r.publicDisclosure === 'public_official')
    .sort(
      (a, b) =>
        (a.sortOrder ?? 100) - (b.sortOrder ?? 100) ||
        a.roleId.localeCompare(b.roleId),
    )
    .map((r) => {
      const p = personById.get(r.personId);
      const m = memberById.get(r.personId);
      const kind = p?.kind ?? 'member';
      const inferredScope = inferRoleScope(r, kind);
      const unitObj = m ? unitByCode.get(m.unitCode) : undefined;
      const opCommitteeSeat =
        isActiveRole(r) && isPortalEligibleRoleScope(inferredScope)
          ? (activeOpSeatByPerson.get(r.personId) ?? null)
          : null;
      return {
        roleId: r.roleId,
        personId: r.personId,
        kind,
        roleScope: inferredScope,
        opCommitteeSeat,
        termLabel: r.termLabel ?? '',
        sortOrder: r.sortOrder ?? 100,
        name: p?.name ?? '',
        org: r.org,
        title: r.title,
        memberUnitCode: m?.unitCode ?? null,
        memberUnitName: m ? (unitObj?.officialName ?? m.unitCode) : null,
        validFrom: r.validFrom,
        validTo: r.validTo,
        isPrimary: r.isPrimary,
      };
    });
  const organSummaries: PublicOrganSummary[] = (bundle.organs ?? [])
    .filter((o) => o.isActive)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code))
    .map((o) => {
      const activeSeats = allMemberships.filter(
        (m) => m.organCode === o.code && isActiveOrganMembership(m),
      );
      const q = summarizeOrganQuorum(activeSeats);
      return {
        code: o.code,
        name: o.name,
        votingCount: q.votingCount,
        observerCount: q.observerCount,
        quorumRequired: q.quorumRequired,
      };
    });
  const officials: PublicOfficialsJson = {
    officials: officialEntries,
    ...(organSummaries.length > 0 ? { organs: organSummaries } : {}),
  };

  // 4. document_ledger_links.json
  const documentLinks: PublicDocumentLinksJson = { links: docLinks };

  // 5. privacy_hashes.json (HMAC-SHA256 index only, zero plaintext PII)
  const privacyHashes = computePrivacyHashes(bundle, salt);

  return {
    ledger,
    orgSummary,
    officials,
    documentLinks,
    privacyHashes,
  };
}
