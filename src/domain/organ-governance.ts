import {
  DEFAULT_SYNC_MAX_SKEW_MS,
  sha256Hex,
  signTimestampedSyncPayload,
  verifyTimestampedSyncSignature,
} from './sync-auth.js';
import type {
  DirectoryBundle,
  OrganMembership,
  OrganSeatType,
  PersonKind,
  PersonRole,
  RoleScope,
  Unit,
} from './types.js';

export const ROLE_SCOPE_LABELS: Record<string, string> = {
  executive: '집행부',
  branch_head: '지부장',
  auditor: '감사',
  special_committee: '특별위원회',
  committee: '특별위원회',
  staff_rotating: '순번제간사',
  external_rep: '외부대표',
  other: '기타',
};

export function formatRoleScopeLabel(
  roleScope: string | undefined,
  fallback = '기타',
): string {
  if (!roleScope) return fallback;
  return ROLE_SCOPE_LABELS[roleScope] ?? fallback;
}

export function isActiveRole(
  role: Pick<PersonRole, 'validFrom' | 'validTo' | 'endedOn'>,
  currentYm?: string,
): boolean {
  if (role.endedOn && role.endedOn.trim().length > 0) return false;
  if (!currentYm) {
    return !role.validTo;
  }
  const refYm = currentYm.trim().slice(0, 7);
  if (role.validFrom && role.validFrom.slice(0, 7) > refYm) return false;
  if (role.validTo && role.validTo.slice(0, 7) < refYm) return false;
  return true;
}

export function inferRoleScope(
  role: Pick<PersonRole, 'roleScope'>,
  personKind: PersonKind | string,
): RoleScope {
  return role.roleScope ?? (personKind === 'external' ? 'external_rep' : 'executive');
}

export function isPortalEligibleRoleScope(roleScope: string | undefined): boolean {
  return (
    roleScope !== 'external_rep' &&
    roleScope !== 'staff_rotating' &&
    roleScope !== 'other'
  );
}

export function isUnionGovernanceRole(
  role: Pick<PersonRole, 'roleScope'>,
  personKind: PersonKind | string,
): boolean {
  return (
    (personKind === 'member' && role.roleScope !== 'external_rep') ||
    role.roleScope === 'auditor'
  );
}

export interface ClassifiedGovernanceRoles {
  unionRoles: PersonRole[];
  activeOfficers: PersonRole[];
  rotatingStaff: PersonRole[];
  historicalUnionRoles: PersonRole[];
  externalRoles: PersonRole[];
}

export function classifyGovernanceRoles(
  bundle: Pick<DirectoryBundle, 'people' | 'roles'>,
): ClassifiedGovernanceRoles {
  const personById = new Map(bundle.people.map((p) => [p.personId, p]));
  const unionRoles: PersonRole[] = [];
  const activeOfficers: PersonRole[] = [];
  const rotatingStaff: PersonRole[] = [];
  const historicalUnionRoles: PersonRole[] = [];
  const externalRoles: PersonRole[] = [];

  for (const r of bundle.roles) {
    const kind = personById.get(r.personId)?.kind ?? 'member';
    if (isUnionGovernanceRole(r, kind)) {
      unionRoles.push(r);
      if (isActiveRole(r)) {
        if (isPortalEligibleRoleScope(r.roleScope)) {
          activeOfficers.push(r);
        } else if (r.roleScope === 'staff_rotating') {
          rotatingStaff.push(r);
        }
      } else {
        historicalUnionRoles.push(r);
      }
    }
    if (r.roleScope === 'external_rep' || (kind === 'external' && r.roleScope !== 'auditor')) {
      externalRoles.push(r);
    }
  }

  return {
    unionRoles,
    activeOfficers,
    rotatingStaff,
    historicalUnionRoles,
    externalRoles,
  };
}

export type CommitteeSyncSeatType = 'voting' | 'observer';

export const COMMITTEE_ADMIN_ROLE_TITLES = [
  '위원장',
  '수석부위원장',
  '사무국장',
  '교육국장',
] as const;

export function hasCommitteeAdminRoleTitle(
  roleTitle: string,
  seatType: CommitteeSyncSeatType = 'voting',
): boolean {
  if (seatType !== 'voting') return false;
  const tokens = String(roleTitle || '')
    .split(/[·/,()[\]\s]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  return tokens.some((token) =>
    (COMMITTEE_ADMIN_ROLE_TITLES as readonly string[]).includes(token),
  );
}

export interface CommitteeSyncSeat {
  memberId: string;
  roleTitle: string;
  displayName: string | null;
  unitCode: string;
  seatType: CommitteeSyncSeatType;
  sortOrder: number;
}

export interface CommitteeRosterSyncPayload {
  organCode: 'OP_COMMITTEE';
  syncedAt: string;
  sourceSnapshotHash: string;
  initialPin?: string;
  seats: CommitteeSyncSeat[];
}

export const DEFAULT_STATUTORY_ORGANS = [
  {
    code: 'OP_COMMITTEE',
    name: '운영위원회',
    bylawsRef: '제13조제2호·제23조~제25조',
    quorumRule: 'majority_of_voting_members',
    sortOrder: 10,
    isActive: true,
  },
  {
    code: 'AUDIT_COMMITTEE',
    name: '회계감사위원회',
    bylawsRef: '제13조제3호·제31조④⑤',
    quorumRule: 'audit_inspection',
    sortOrder: 20,
    isActive: true,
  },
  {
    code: 'ELECTION_COMMITTEE',
    name: '선거관리위원회',
    bylawsRef: '제13조제4호·제25조제12호',
    quorumRule: 'commission_majority',
    sortOrder: 30,
    isActive: true,
  },
];

export const VALID_ORGAN_SEAT_TYPES = new Set<OrganSeatType>(['chair', 'voting', 'observer']);

export function parseOrganSeatType(raw: string | undefined, fallback: OrganSeatType = 'voting'): OrganSeatType {
  if (!raw?.trim()) return fallback;
  const val = raw.trim() as OrganSeatType;
  if (!VALID_ORGAN_SEAT_TYPES.has(val)) {
    throw new Error(
      `허용되지 않은 좌석 구분(seat_type)입니다: ${raw} (허용: ${[...VALID_ORGAN_SEAT_TYPES].join(', ')})`,
    );
  }
  return val;
}

export function isActiveOrganMembership(
  membership: OrganMembership,
  currentYm?: string,
): boolean {
  if (membership.endedOn && membership.endedOn.trim().length > 0) return false;
  if (!currentYm) {
    return !membership.validTo;
  }
  const refYm = currentYm.trim().slice(0, 7);
  if (membership.validFrom && membership.validFrom.slice(0, 7) > refYm) return false;
  if (membership.validTo && membership.validTo.slice(0, 7) < refYm) return false;
  return true;
}

export function computeQuorumRequired(quorumTotal: number): number {
  const safeTotal = Math.max(0, Math.floor(quorumTotal));
  return Math.max(1, Math.floor(safeTotal / 2) + 1);
}

export function summarizeOrganQuorum(
  seats: ReadonlyArray<{ seatType: OrganSeatType | CommitteeSyncSeatType }>,
): { votingCount: number; observerCount: number; quorumRequired: number } {
  let votingCount = 0;
  let observerCount = 0;
  for (const s of seats) {
    if (s.seatType === 'observer') observerCount += 1;
    else votingCount += 1;
  }
  const quorumRequired = votingCount > 0 ? computeQuorumRequired(votingCount) : 0;
  return { votingCount, observerCount, quorumRequired };
}

export async function computeRosterSnapshotHash(seats: CommitteeSyncSeat[]): Promise<string> {
  const canonical = JSON.stringify(
    seats.map((s) => ({
      memberId: s.memberId,
      roleTitle: s.roleTitle,
      displayName: s.displayName,
      unitCode: s.unitCode,
      seatType: s.seatType,
      sortOrder: s.sortOrder,
    })),
  );
  return sha256Hex(canonical);
}

export async function buildOperatingCommitteeSyncPayload(params: {
  bundle: DirectoryBundle;
  units: Unit[];
  currentYm?: string;
  syncedAt?: string;
  includePublicNames?: boolean;
  initialPin?: string;
}): Promise<CommitteeRosterSyncPayload> {
  const { bundle, units } = params;
  const memberships = (bundle.organMemberships ?? [])
    .filter((m) => m.organCode === 'OP_COMMITTEE' && isActiveOrganMembership(m, params.currentYm))
    .sort(
      (a, b) =>
        a.sortOrder - b.sortOrder || a.membershipId.localeCompare(b.membershipId),
    );

  const personById = new Map(bundle.people.map((p) => [p.personId, p]));
  const memberById = new Map(bundle.members.map((m) => [m.personId, m]));
  const externalById = new Map(bundle.externals.map((e) => [e.personId, e]));
  const unitByCode = new Map(units.map((u) => [u.code, u]));
  const roleById = new Map(bundle.roles.map((r) => [r.roleId, r]));

  const seenTitleCount = new Map<string, number>();
  for (const m of memberships) {
    const t = m.seatTitle.trim();
    seenTitleCount.set(t, (seenTitleCount.get(t) ?? 0) + 1);
  }

  const seats: CommitteeSyncSeat[] = memberships.map((m) => {
    const person = personById.get(m.personId);
    const member = memberById.get(m.personId);
    const external = externalById.get(m.personId);
    const linkedRole = m.roleId ? roleById.get(m.roleId) : undefined;
    const isExternal = person?.kind === 'external';
    const unitCode = member?.unitCode ?? (isExternal ? 'EXT' : 'HQ');

    const baseTitle = m.seatTitle.trim();
    let roleTitle = baseTitle;
    if ((seenTitleCount.get(baseTitle) ?? 0) > 1) {
      const disambig = member
        ? (unitByCode.get(member.unitCode)?.officialName ?? member.unitCode)
        : (external?.org || linkedRole?.org || '외부');
      roleTitle = `${baseTitle} (${disambig})`;
    }

    const isPublicOfficial =
      linkedRole?.publicDisclosure === 'public_official' ||
      bundle.roles.some(
        (r) =>
          r.personId === m.personId &&
          r.publicDisclosure === 'public_official' &&
          isActiveRole(r),
      );

    const displayName =
      params.includePublicNames && isPublicOfficial ? (person?.name ?? null) : null;

    return {
      memberId: m.personId,
      roleTitle,
      displayName,
      unitCode,
      seatType: m.seatType === 'observer' ? 'observer' : 'voting',
      sortOrder: m.sortOrder,
    };
  });

  const payload: CommitteeRosterSyncPayload = {
    organCode: 'OP_COMMITTEE',
    syncedAt: params.syncedAt ?? new Date().toISOString(),
    sourceSnapshotHash: await computeRosterSnapshotHash(seats),
    seats,
  };
  if (params.initialPin !== undefined) {
    payload.initialPin = params.initialPin;
  }
  return payload;
}

export async function signCommitteeSyncPayload(
  secret: string,
  timestampMs: string,
  rawBody: string,
): Promise<string> {
  if (!secret) {
    throw new Error('ROSTER_SYNC_SECRET must not be empty');
  }
  return signTimestampedSyncPayload(secret, timestampMs, rawBody);
}

export async function verifyCommitteeSyncSignature(
  secret: string,
  timestampMs: string,
  rawBody: string,
  signatureHex: string,
  nowMs: number = Date.now(),
  maxSkewMs: number = DEFAULT_SYNC_MAX_SKEW_MS,
): Promise<boolean> {
  return verifyTimestampedSyncSignature(
    secret,
    timestampMs,
    rawBody,
    signatureHex,
    nowMs,
    maxSkewMs,
  );
}
