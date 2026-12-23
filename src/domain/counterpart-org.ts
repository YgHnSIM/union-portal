import { sha256Hex } from './sync-auth.js';

export type CounterpartOrgRevisionStatus = 'draft' | 'active' | 'superseded';

export type CounterpartOrgNodeKind =
  | 'board'
  | 'head'
  | 'auditor'
  | 'direct_office'
  | 'division'
  | 'office'
  | 'branch'
  | 'field_office';

export type CounterpartOrgRecipientRole = 'receiver' | 'dept' | 'none';

export type CounterpartOrgTransitionType =
  | 'renamed'
  | 'merged'
  | 'split'
  | 'moved'
  | 'abolished'
  | 'created';

export const VALID_COUNTERPART_ORG_STATUSES = new Set<CounterpartOrgRevisionStatus>([
  'draft',
  'active',
  'superseded',
]);

export const VALID_COUNTERPART_ORG_NODE_KINDS = new Set<CounterpartOrgNodeKind>([
  'board',
  'head',
  'auditor',
  'direct_office',
  'division',
  'office',
  'branch',
  'field_office',
]);

export const VALID_COUNTERPART_ORG_RECIPIENT_ROLES = new Set<CounterpartOrgRecipientRole>([
  'receiver',
  'dept',
  'none',
]);

export interface CounterpartOrgRevision {
  revisionId: string;
  orgCode: string;
  orgName: string;
  versionLabel: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  status: CounterpartOrgRevisionStatus;
  regulationRef: string;
  changeSummary: string;
  snapshotHash: string;
  createdAt: string;
}

export interface CounterpartOrgUnit {
  revisionId: string;
  unitKey: string;
  parentKey: string | null;
  nodeKind: CounterpartOrgNodeKind;
  recipientRole: CounterpartOrgRecipientRole;
  groupLabel: string;
  orgName: string;
  headTitle: string;
  shortLabel: string;
  shortNote: string;
  dutiesKeywords: string;
  address: string;
  isUnionCore: boolean;
  sortOrder: number;
}

export interface CounterpartOrgTransition {
  transitionId: string;
  orgCode: string;
  fromRevisionId: string;
  fromUnitKey: string;
  toRevisionId: string;
  toUnitKey: string;
  transitionType: CounterpartOrgTransitionType;
  note: string;
  createdAt: string;
}

export interface CounterpartOrgSyncUnit {
  unitKey: string;
  parentKey: string | null;
  nodeKind: CounterpartOrgNodeKind;
  recipientRole: CounterpartOrgRecipientRole;
  groupLabel: string;
  orgName: string;
  headTitle: string;
  shortLabel: string;
  shortNote: string;
  dutiesKeywords: string;
  address: string;
  isUnionCore: boolean;
  sortOrder: number;
}

export interface CounterpartOrgSyncPayload {
  schemaVersion: 1;
  orgCode: string;
  orgName: string;
  revisionId: string;
  versionLabel: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  status: CounterpartOrgRevisionStatus;
  regulationRef: string;
  changeSummary: string;
  snapshotHash: string;
  syncedAt: string;
  units: CounterpartOrgSyncUnit[];
}

export interface CounterpartOrgHistoryEntry {
  orgCode: string;
  revisionId: string;
  versionLabel: string;
  effectiveFrom: string;
  snapshotHash: string;
  unitCount: number;
  syncedAt: string;
}

function boundedStr(raw: unknown, maxLen: number): string {
  return typeof raw === 'string' ? raw.trim().slice(0, maxLen) : '';
}

export function validateAndNormalizeCounterpartOrgPayload(
  raw: unknown,
): { ok: true; payload: CounterpartOrgSyncPayload } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: '조직도 카탈로그 페이로드가 올바른 JSON 객체가 아닙니다.' };
  }
  const obj = raw as Record<string, unknown>;
  const orgCode = boundedStr(obj.orgCode, 40).toUpperCase();
  const orgName = boundedStr(obj.orgName, 120);
  const revisionId = boundedStr(obj.revisionId, 120);
  const versionLabel = boundedStr(obj.versionLabel, 120);
  const effectiveFrom = boundedStr(obj.effectiveFrom, 32);
  const effectiveTo =
    obj.effectiveTo === null || obj.effectiveTo === undefined
      ? null
      : boundedStr(obj.effectiveTo, 32) || null;
  const statusRaw = boundedStr(obj.status, 24) as CounterpartOrgRevisionStatus;
  const status: CounterpartOrgRevisionStatus = VALID_COUNTERPART_ORG_STATUSES.has(statusRaw)
    ? statusRaw
    : 'active';
  const regulationRef = boundedStr(obj.regulationRef, 240);
  const changeSummary = boundedStr(obj.changeSummary, 400);
  const snapshotHash = boundedStr(obj.snapshotHash, 128);
  const syncedAt = boundedStr(obj.syncedAt, 64) || new Date().toISOString();

  if (!orgCode || !orgName || !revisionId || !versionLabel || !effectiveFrom || !snapshotHash) {
    return {
      ok: false,
      error: '필수 메타데이터(orgCode, orgName, revisionId, versionLabel, effectiveFrom, snapshotHash)가 누락되었습니다.',
    };
  }
  if (!Array.isArray(obj.units) || obj.units.length === 0 || obj.units.length > 500) {
    return { ok: false, error: 'units 배열은 1~500개 사이여야 합니다.' };
  }

  const normalizedUnits: CounterpartOrgSyncUnit[] = [];
  for (let i = 0; i < obj.units.length; i += 1) {
    const rawUnit = obj.units[i];
    if (!rawUnit || typeof rawUnit !== 'object' || Array.isArray(rawUnit)) {
      return { ok: false, error: `units[${i}] 항목 형식이 올바르지 않습니다.` };
    }
    const u = rawUnit as Record<string, unknown>;
    const unitKey = boundedStr(u.unitKey, 80);
    const parentKey =
      u.parentKey === null || u.parentKey === undefined
        ? null
        : boundedStr(u.parentKey, 80) || null;
    const nodeKind = boundedStr(u.nodeKind, 32) as CounterpartOrgNodeKind;
    const recipientRole = boundedStr(u.recipientRole, 24) as CounterpartOrgRecipientRole;
    const unitOrgName = boundedStr(u.orgName, 120);
    const sortNum = Number(u.sortOrder);

    normalizedUnits.push({
      unitKey,
      parentKey,
      nodeKind,
      recipientRole,
      groupLabel: boundedStr(u.groupLabel, 80),
      orgName: unitOrgName,
      headTitle: boundedStr(u.headTitle, 120),
      shortLabel: boundedStr(u.shortLabel, 80),
      shortNote: boundedStr(u.shortNote, 120),
      dutiesKeywords: boundedStr(u.dutiesKeywords, 400),
      address: boundedStr(u.address, 240),
      isUnionCore: Boolean(u.isUnionCore),
      sortOrder: Number.isFinite(sortNum) ? Math.floor(sortNum) : 100,
    });
  }

  try {
    validateCounterpartOrgUnits(normalizedUnits);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }

  return {
    ok: true,
    payload: {
      schemaVersion: 1,
      orgCode,
      orgName,
      revisionId,
      versionLabel,
      effectiveFrom,
      effectiveTo,
      status,
      regulationRef,
      changeSummary,
      snapshotHash,
      syncedAt,
      units: sortCounterpartOrgUnits(normalizedUnits),
    },
  };
}

export interface CounterpartOrgRevisionDiff {
  added: CounterpartOrgUnit[];
  removed: CounterpartOrgUnit[];
  renamed: Array<{
    unitKey: string;
    fromOrgName: string;
    toOrgName: string;
    fromHeadTitle: string;
    toHeadTitle: string;
  }>;
  moved: Array<{
    unitKey: string;
    orgName: string;
    fromParentKey: string | null;
    toParentKey: string | null;
    fromGroupLabel: string;
    toGroupLabel: string;
  }>;
  dutiesChanged: Array<{
    unitKey: string;
    orgName: string;
    fromDuties: string;
    toDuties: string;
  }>;
}

export function sortCounterpartOrgUnits<T extends Pick<CounterpartOrgUnit, 'sortOrder' | 'unitKey'>>(
  units: readonly T[],
): T[] {
  return [...units].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.unitKey.localeCompare(b.unitKey),
  );
}

export function validateCounterpartOrgUnits(
  units: ReadonlyArray<Omit<CounterpartOrgUnit, 'revisionId'>>,
): void {
  if (!Array.isArray(units) || units.length === 0) {
    throw new Error('사측 조직도 노드는 최소 1개 이상이어야 합니다.');
  }
  const byKey = new Map<string, Omit<CounterpartOrgUnit, 'revisionId'>>();
  for (const unit of units) {
    const key = String(unit.unitKey ?? '').trim();
    if (!key) throw new Error('unitKey가 비어 있는 조직 노드가 있습니다.');
    if (byKey.has(key)) throw new Error(`중복된 unitKey입니다: ${key}`);
    if (!VALID_COUNTERPART_ORG_NODE_KINDS.has(unit.nodeKind)) {
      throw new Error(`허용되지 않은 nodeKind입니다: ${unit.nodeKind} (${key})`);
    }
    if (!VALID_COUNTERPART_ORG_RECIPIENT_ROLES.has(unit.recipientRole)) {
      throw new Error(`허용되지 않은 recipientRole입니다: ${unit.recipientRole} (${key})`);
    }
    if (!String(unit.orgName ?? '').trim()) {
      throw new Error(`orgName이 비어 있는 조직 노드입니다: ${key}`);
    }
    if (unit.parentKey !== null && unit.parentKey === key) {
      throw new Error(`자기 자신을 상위 조직으로 지정할 수 없습니다: ${key}`);
    }
    byKey.set(key, unit);
  }

  // Check parent existence
  for (const [key, unit] of byKey.entries()) {
    if (unit.parentKey !== null && unit.parentKey !== undefined) {
      const parentKey = String(unit.parentKey).trim();
      if (parentKey && !byKey.has(parentKey)) {
        throw new Error(`상위 조직(parentKey=${parentKey})을 찾을 수 없습니다: ${key}`);
      }
    }
  }

  // Cycle detection via 3-color DFS
  const state = new Map<string, 1 | 2>(); // 1=visiting, 2=done
  for (const key of byKey.keys()) {
    if (state.get(key) === 2) continue;
    let cur: string | null = key;
    const trail: string[] = [];
    while (cur) {
      const st = state.get(cur);
      if (st === 1) {
        throw new Error(`조직도 상위-하위 관계에 순환 참조가 있습니다: ${[...trail, cur].join(' -> ')}`);
      }
      if (st === 2) break;
      state.set(cur, 1);
      trail.push(cur);
      const node = byKey.get(cur);
      cur = node?.parentKey ? String(node.parentKey).trim() || null : null;
    }
    for (const k of trail) state.set(k, 2);
  }
}

export async function computeCounterpartOrgSnapshotHash(params: {
  orgCode: string;
  orgName: string;
  revisionId: string;
  versionLabel: string;
  effectiveFrom: string;
  regulationRef: string;
  units: ReadonlyArray<Omit<CounterpartOrgUnit, 'revisionId'>>;
}): Promise<string> {
  const sorted = sortCounterpartOrgUnits(params.units);
  const canonical = JSON.stringify({
    orgCode: params.orgCode.trim(),
    orgName: params.orgName.trim(),
    revisionId: params.revisionId.trim(),
    versionLabel: params.versionLabel.trim(),
    effectiveFrom: params.effectiveFrom.trim(),
    regulationRef: params.regulationRef.trim(),
    units: sorted.map((u) => ({
      unitKey: u.unitKey,
      parentKey: u.parentKey ?? null,
      nodeKind: u.nodeKind,
      recipientRole: u.recipientRole,
      groupLabel: u.groupLabel,
      orgName: u.orgName,
      headTitle: u.headTitle,
      shortLabel: u.shortLabel,
      shortNote: u.shortNote,
      dutiesKeywords: u.dutiesKeywords,
      address: u.address,
      isUnionCore: Boolean(u.isUnionCore),
      sortOrder: u.sortOrder,
    })),
  });
  return sha256Hex(canonical);
}

export function diffCounterpartOrgRevisions(
  fromUnits: readonly CounterpartOrgUnit[],
  toUnits: readonly CounterpartOrgUnit[],
): CounterpartOrgRevisionDiff {
  const fromMap = new Map(fromUnits.map((u) => [u.unitKey, u]));
  const toMap = new Map(toUnits.map((u) => [u.unitKey, u]));

  const added: CounterpartOrgUnit[] = [];
  const removed: CounterpartOrgUnit[] = [];
  const renamed: CounterpartOrgRevisionDiff['renamed'] = [];
  const moved: CounterpartOrgRevisionDiff['moved'] = [];
  const dutiesChanged: CounterpartOrgRevisionDiff['dutiesChanged'] = [];

  for (const unit of sortCounterpartOrgUnits(toUnits)) {
    const prev = fromMap.get(unit.unitKey);
    if (!prev) {
      added.push(unit);
      continue;
    }
    if (prev.orgName !== unit.orgName || prev.headTitle !== unit.headTitle) {
      renamed.push({
        unitKey: unit.unitKey,
        fromOrgName: prev.orgName,
        toOrgName: unit.orgName,
        fromHeadTitle: prev.headTitle,
        toHeadTitle: unit.headTitle,
      });
    }
    if (prev.parentKey !== unit.parentKey || prev.groupLabel !== unit.groupLabel) {
      moved.push({
        unitKey: unit.unitKey,
        orgName: unit.orgName,
        fromParentKey: prev.parentKey,
        toParentKey: unit.parentKey,
        fromGroupLabel: prev.groupLabel,
        toGroupLabel: unit.groupLabel,
      });
    }
    if (prev.dutiesKeywords !== unit.dutiesKeywords || prev.shortNote !== unit.shortNote) {
      dutiesChanged.push({
        unitKey: unit.unitKey,
        orgName: unit.orgName,
        fromDuties: prev.dutiesKeywords,
        toDuties: unit.dutiesKeywords,
      });
    }
  }

  for (const unit of sortCounterpartOrgUnits(fromUnits)) {
    if (!toMap.has(unit.unitKey)) removed.push(unit);
  }

  return { added, removed, renamed, moved, dutiesChanged };
}

export async function buildCounterpartOrgSyncPayload(params: {
  revision: CounterpartOrgRevision;
  units: readonly CounterpartOrgUnit[];
  syncedAt?: string;
}): Promise<CounterpartOrgSyncPayload> {
  const { revision } = params;
  const sorted = sortCounterpartOrgUnits(params.units);
  validateCounterpartOrgUnits(sorted);
  const snapshotHash = await computeCounterpartOrgSnapshotHash({
    orgCode: revision.orgCode,
    orgName: revision.orgName,
    revisionId: revision.revisionId,
    versionLabel: revision.versionLabel,
    effectiveFrom: revision.effectiveFrom,
    regulationRef: revision.regulationRef,
    units: sorted,
  });

  return {
    schemaVersion: 1,
    orgCode: revision.orgCode,
    orgName: revision.orgName,
    revisionId: revision.revisionId,
    versionLabel: revision.versionLabel,
    effectiveFrom: revision.effectiveFrom,
    effectiveTo: revision.effectiveTo,
    status: revision.status,
    regulationRef: revision.regulationRef,
    changeSummary: revision.changeSummary,
    snapshotHash,
    syncedAt: params.syncedAt ?? new Date().toISOString(),
    units: sorted.map((u) => ({
      unitKey: u.unitKey,
      parentKey: u.parentKey ?? null,
      nodeKind: u.nodeKind,
      recipientRole: u.recipientRole,
      groupLabel: u.groupLabel,
      orgName: u.orgName,
      headTitle: u.headTitle,
      shortLabel: u.shortLabel,
      shortNote: u.shortNote,
      dutiesKeywords: u.dutiesKeywords,
      address: u.address,
      isUnionCore: Boolean(u.isUnionCore),
      sortOrder: u.sortOrder,
    })),
  };
}

const POLS_20260903_META = {
  revisionId: 'pols-2026-09-03',
  orgCode: 'POLS',
  orgName: '(재)우체국물류지원단',
  versionLabel: '2026.09.03 개정',
  effectiveFrom: '2026-09-03',
  regulationRef: '업무규정(2026.9.3. 개정) [별표 1]·[별표 1-2]',
  changeSummary: '3처 13실 6지사 및 안양·부평 사업소 초기 기준선',
} as const;

function buildPols20260903Units(revisionId: string): CounterpartOrgUnit[] {
  return [
    // Top (3 nodes: board + head + auditor)
    {
      revisionId,
      unitKey: 'board',
      parentKey: null,
      nodeKind: 'board',
      recipientRole: 'none',
      groupLabel: '이사회',
      orgName: '이사회',
      headTitle: '',
      shortLabel: '이사회',
      shortNote: '',
      dutiesKeywords: '이사회 의결기구',
      address: '서울특별시 광진구 자양로 76',
      isUnionCore: false,
      sortOrder: 10,
    },
    {
      revisionId,
      unitKey: 'chair',
      parentKey: 'board',
      nodeKind: 'head',
      recipientRole: 'receiver',
      groupLabel: '본사 대표',
      orgName: '이사장',
      headTitle: '우체국물류지원단이사장',
      shortLabel: '이사장 (본사)',
      shortNote: '본사 대표',
      dutiesKeywords: '대외 공식 공문 기본 수신처',
      address: '서울특별시 광진구 자양로 76',
      isUnionCore: true,
      sortOrder: 20,
    },
    {
      revisionId,
      unitKey: 'auditor',
      parentKey: 'board',
      nodeKind: 'auditor',
      recipientRole: 'receiver',
      groupLabel: '독립 감사',
      orgName: '비상임감사',
      headTitle: '우체국물류지원단 비상임감사',
      shortLabel: '비상임감사',
      shortNote: '독립 감사',
      dutiesKeywords: '업무·회계 독립 감사',
      address: '서울특별시 광진구 자양로 76',
      isUnionCore: false,
      sortOrder: 30,
    },

    // Direct offices (3 nodes)
    {
      revisionId,
      unitKey: 'dept_safety_health',
      parentKey: 'chair',
      nodeKind: 'direct_office',
      recipientRole: 'dept',
      groupLabel: '직속·감사',
      orgName: '안전보건기획실',
      headTitle: '안전보건기획실장',
      shortLabel: '안전보건기획실',
      shortNote: '산업안전·보건',
      dutiesKeywords: '안전기본계획, 산업안전·보건, 위험진단, 재난대응',
      address: '',
      isUnionCore: true,
      sortOrder: 110,
    },
    {
      revisionId,
      unitKey: 'dept_eco_coop',
      parentKey: 'chair',
      nodeKind: 'direct_office',
      recipientRole: 'dept',
      groupLabel: '직속·감사',
      orgName: '친환경상생협력실',
      headTitle: '친환경상생협력실장',
      shortLabel: '친환경상생협력실',
      shortNote: 'ESG·상생',
      dutiesKeywords: '친환경·탄소중립, 상생협력·지역발전, 목적사업',
      address: '',
      isUnionCore: false,
      sortOrder: 120,
    },
    {
      revisionId,
      unitKey: 'dept_audit',
      parentKey: 'auditor',
      nodeKind: 'direct_office',
      recipientRole: 'dept',
      groupLabel: '직속·감사',
      orgName: '감사실',
      headTitle: '감사실장',
      shortLabel: '감사실',
      shortNote: '감사·괴롭힘',
      dutiesKeywords: '자체감사, 직장 내 괴롭힘·성희롱 예방, 민원',
      address: '',
      isUnionCore: true,
      sortOrder: 130,
    },

    // 경영기획처 + 5실
    {
      revisionId,
      unitKey: 'div_mgmt_plan',
      parentKey: 'chair',
      nodeKind: 'division',
      recipientRole: 'dept',
      groupLabel: '경영기획처',
      orgName: '경영기획처',
      headTitle: '경영기획처장',
      shortLabel: '경영기획처 (5실)',
      shortNote: '',
      dutiesKeywords: '혁신성장·경영지원·재무성과·윤리경영노무법무·AI정보화기획 5실 총괄',
      address: '',
      isUnionCore: false,
      sortOrder: 200,
    },
    {
      revisionId,
      unitKey: 'dept_innovation',
      parentKey: 'div_mgmt_plan',
      nodeKind: 'office',
      recipientRole: 'dept',
      groupLabel: '경영기획처',
      orgName: '혁신성장실',
      headTitle: '혁신성장실장',
      shortLabel: '혁신성장실',
      shortNote: '조직·전략',
      dutiesKeywords: '조직·정원, 경영전략, 이사회·국회·언론홍보, 경영평가',
      address: '',
      isUnionCore: false,
      sortOrder: 210,
    },
    {
      revisionId,
      unitKey: 'dept_mgmt_support',
      parentKey: 'div_mgmt_plan',
      nodeKind: 'office',
      recipientRole: 'dept',
      groupLabel: '경영기획처',
      orgName: '경영지원실',
      headTitle: '경영지원실장',
      shortLabel: '경영지원실',
      shortNote: '인사·보수·접수',
      dutiesKeywords: '인사·보수·복무·교육훈련, 복리후생, 직인관수·문서접수',
      address: '',
      isUnionCore: true,
      sortOrder: 220,
    },
    {
      revisionId,
      unitKey: 'dept_finance_perf',
      parentKey: 'div_mgmt_plan',
      nodeKind: 'office',
      recipientRole: 'dept',
      groupLabel: '경영기획처',
      orgName: '재무성과실',
      headTitle: '재무성과실장',
      shortLabel: '재무성과실',
      shortNote: '예산·구매',
      dutiesKeywords: '예산·수지분석, 회계·세무, 물품구매·영선',
      address: '',
      isUnionCore: false,
      sortOrder: 230,
    },
    {
      revisionId,
      unitKey: 'dept_ethics_labor',
      parentKey: 'div_mgmt_plan',
      nodeKind: 'office',
      recipientRole: 'dept',
      groupLabel: '경영기획처',
      orgName: '윤리경영노무법무실',
      headTitle: '윤리경영노무법무실장',
      shortLabel: '윤리경영노무법무실',
      shortNote: '교섭·노조',
      dutiesKeywords: '단체교섭, 노사협의회, 노동조합 업무, 소송·제규정',
      address: '',
      isUnionCore: true,
      sortOrder: 240,
    },
    {
      revisionId,
      unitKey: 'dept_ai_it',
      parentKey: 'div_mgmt_plan',
      nodeKind: 'office',
      recipientRole: 'dept',
      groupLabel: '경영기획처',
      orgName: 'AI정보화기획실',
      headTitle: 'AI정보화기획실장',
      shortLabel: 'AI정보화기획실',
      shortNote: '전산·정보보호',
      dutiesKeywords: 'AI 기획·활용, 공공데이터, 정보시스템·정보보호',
      address: '',
      isUnionCore: false,
      sortOrder: 250,
    },

    // 운송사업처 + 3실
    {
      revisionId,
      unitKey: 'div_transport',
      parentKey: 'chair',
      nodeKind: 'division',
      recipientRole: 'dept',
      groupLabel: '운송사업처',
      orgName: '운송사업처',
      headTitle: '운송사업처장',
      shortLabel: '운송사업처 (3실)',
      shortNote: '',
      dutiesKeywords: '운송사업·국제물류사업·신성장사업전략 3실 총괄',
      address: '',
      isUnionCore: false,
      sortOrder: 300,
    },
    {
      revisionId,
      unitKey: 'dept_transport_ops',
      parentKey: 'div_transport',
      nodeKind: 'office',
      recipientRole: 'dept',
      groupLabel: '운송사업처',
      orgName: '운송사업실',
      headTitle: '운송사업실장',
      shortLabel: '운송사업실',
      shortNote: '운송·차량',
      dutiesKeywords: '우편운송 수탁·운영, 차량 구매·정비, 운전직원 안전·관제',
      address: '',
      isUnionCore: false,
      sortOrder: 310,
    },
    {
      revisionId,
      unitKey: 'dept_intl_logistics',
      parentKey: 'div_transport',
      nodeKind: 'office',
      recipientRole: 'dept',
      groupLabel: '운송사업처',
      orgName: '국제물류사업실',
      headTitle: '국제물류사업실장',
      shortLabel: '국제물류사업실',
      shortNote: '국제·항공',
      dutiesKeywords: '국제물류 기획·항공계약, 인력·장비, 국제물류 안전·보건',
      address: '',
      isUnionCore: false,
      sortOrder: 320,
    },
    {
      revisionId,
      unitKey: 'dept_new_biz',
      parentKey: 'div_transport',
      nodeKind: 'office',
      recipientRole: 'dept',
      groupLabel: '운송사업처',
      orgName: '신성장사업전략실',
      headTitle: '신성장사업전략실장',
      shortLabel: '신성장사업전략실',
      shortNote: '신사업',
      dutiesKeywords: '국내·국제 신사업 기획, 영업·협력사·수수료정산',
      address: '',
      isUnionCore: false,
      sortOrder: 330,
    },

    // 소포사업처 + 2실
    {
      revisionId,
      unitKey: 'div_parcel',
      parentKey: 'chair',
      nodeKind: 'division',
      recipientRole: 'dept',
      groupLabel: '소포사업처',
      orgName: '소포사업처',
      headTitle: '소포사업처장',
      shortLabel: '소포사업처 (2실)',
      shortNote: '',
      dutiesKeywords: '소포사업실·물류센터사업실 2실 총괄',
      address: '',
      isUnionCore: false,
      sortOrder: 400,
    },
    {
      revisionId,
      unitKey: 'dept_parcel_ops',
      parentKey: 'div_parcel',
      nodeKind: 'office',
      recipientRole: 'dept',
      groupLabel: '소포사업처',
      orgName: '소포사업실',
      headTitle: '소포사업실장',
      shortLabel: '소포사업실',
      shortNote: '소포·위탁',
      dutiesKeywords: '소포사업 계약·정원, 소포 노조 협약·협상, 위탁배달 처우',
      address: '',
      isUnionCore: true,
      sortOrder: 410,
    },
    {
      revisionId,
      unitKey: 'dept_center_ops',
      parentKey: 'div_parcel',
      nodeKind: 'office',
      recipientRole: 'dept',
      groupLabel: '소포사업처',
      orgName: '물류센터사업실',
      headTitle: '물류센터사업실장',
      shortLabel: '물류센터사업실',
      shortNote: '센터·인력장비',
      dutiesKeywords: '물류센터 운영전략·인력장비 소요·운용, 사업소 소통품질',
      address: '',
      isUnionCore: true,
      sortOrder: 420,
    },

    // 6 Branches
    {
      revisionId,
      unitKey: 'branch_gyeongin',
      parentKey: 'chair',
      nodeKind: 'branch',
      recipientRole: 'receiver',
      groupLabel: '지사 (6개)',
      orgName: '경인지사',
      headTitle: '우체국물류지원단 경인지사장',
      shortLabel: '경인지사장',
      shortNote: '안양·부평',
      dutiesKeywords: '안양·부평 사업소 권역',
      address: '경기도 안양시 동안구 시민대로 121',
      isUnionCore: true,
      sortOrder: 510,
    },
    {
      revisionId,
      unitKey: 'branch_seoul',
      parentKey: 'chair',
      nodeKind: 'branch',
      recipientRole: 'receiver',
      groupLabel: '지사 (6개)',
      orgName: '서울지사',
      headTitle: '우체국물류지원단 서울지사장',
      shortLabel: '서울지사장',
      shortNote: '광진구',
      dutiesKeywords: '서울 권역 현장 사안',
      address: '서울특별시 광진구 강변역로 2',
      isUnionCore: false,
      sortOrder: 520,
    },
    {
      revisionId,
      unitKey: 'branch_busan',
      parentKey: 'chair',
      nodeKind: 'branch',
      recipientRole: 'receiver',
      groupLabel: '지사 (6개)',
      orgName: '부산지사',
      headTitle: '우체국물류지원단 부산지사장',
      shortLabel: '부산지사장',
      shortNote: '강서구',
      dutiesKeywords: '부산 권역 현장 사안',
      address: '부산광역시 강서구 대저로49번길 22',
      isUnionCore: false,
      sortOrder: 530,
    },
    {
      revisionId,
      unitKey: 'branch_daejeon',
      parentKey: 'chair',
      nodeKind: 'branch',
      recipientRole: 'receiver',
      groupLabel: '지사 (6개)',
      orgName: '대전지사',
      headTitle: '우체국물류지원단 대전지사장',
      shortLabel: '대전지사장',
      shortNote: '계룡시',
      dutiesKeywords: '대전 권역 현장 사안',
      address: '충청남도 계룡시 두마면 사계로 184',
      isUnionCore: false,
      sortOrder: 540,
    },
    {
      revisionId,
      unitKey: 'branch_gwangju',
      parentKey: 'chair',
      nodeKind: 'branch',
      recipientRole: 'receiver',
      groupLabel: '지사 (6개)',
      orgName: '광주지사',
      headTitle: '우체국물류지원단 광주지사장',
      shortLabel: '광주지사장',
      shortNote: '광산구',
      dutiesKeywords: '광주 권역 현장 사안',
      address: '광주광역시 광산구 엠코로 11',
      isUnionCore: false,
      sortOrder: 550,
    },
    {
      revisionId,
      unitKey: 'branch_daegu',
      parentKey: 'chair',
      nodeKind: 'branch',
      recipientRole: 'receiver',
      groupLabel: '지사 (6개)',
      orgName: '대구지사',
      headTitle: '우체국물류지원단 대구지사장',
      shortLabel: '대구지사장',
      shortNote: '대구 북구',
      dutiesKeywords: '대구 권역 현장 사안',
      address: '대구광역시 북구 유통단지로 115',
      isUnionCore: false,
      sortOrder: 560,
    },

    // Field offices under 경인지사
    {
      revisionId,
      unitKey: 'field_anyang',
      parentKey: 'branch_gyeongin',
      nodeKind: 'field_office',
      recipientRole: 'dept',
      groupLabel: '현장 사업소',
      orgName: '안양사업소',
      headTitle: '안양사업소장',
      shortLabel: '안양사업소',
      shortNote: '안양 현장',
      dutiesKeywords: '경인지사 산하 안양물류사업소 현장 운영',
      address: '',
      isUnionCore: false,
      sortOrder: 610,
    },
    {
      revisionId,
      unitKey: 'field_bupyeong',
      parentKey: 'branch_gyeongin',
      nodeKind: 'field_office',
      recipientRole: 'dept',
      groupLabel: '현장 사업소',
      orgName: '부평사업소',
      headTitle: '부평사업소장',
      shortLabel: '부평사업소',
      shortNote: '부평 현장',
      dutiesKeywords: '경인지사 산하 부평물류사업소 현장 운영',
      address: '',
      isUnionCore: false,
      sortOrder: 620,
    },
  ];
}

export const DEFAULT_POLS_20260903_UNITS: ReadonlyArray<CounterpartOrgSyncUnit> =
  buildPols20260903Units(POLS_20260903_META.revisionId).map(({ revisionId: _r, ...rest }) => rest);

export const DEFAULT_POLS_20260903_CATALOG_FALLBACK: CounterpartOrgSyncPayload = {
  schemaVersion: 1,
  orgCode: POLS_20260903_META.orgCode,
  orgName: POLS_20260903_META.orgName,
  revisionId: POLS_20260903_META.revisionId,
  versionLabel: POLS_20260903_META.versionLabel,
  effectiveFrom: POLS_20260903_META.effectiveFrom,
  effectiveTo: null,
  status: 'active',
  regulationRef: POLS_20260903_META.regulationRef,
  changeSummary: POLS_20260903_META.changeSummary,
  snapshotHash: 'builtin-pols-2026-09-03-v1',
  syncedAt: '2026-09-03T00:00:00.000Z',
  units: [...DEFAULT_POLS_20260903_UNITS],
};

export async function createDefaultPols20260903Seed(
  createdAt = '2026-09-03T00:00:00.000Z',
): Promise<{ revision: CounterpartOrgRevision; units: CounterpartOrgUnit[] }> {
  const { revisionId, orgCode, orgName, versionLabel, effectiveFrom, regulationRef, changeSummary } =
    POLS_20260903_META;
  const units = buildPols20260903Units(revisionId);
  validateCounterpartOrgUnits(units);
  const snapshotHash = await computeCounterpartOrgSnapshotHash({
    orgCode,
    orgName,
    revisionId,
    versionLabel,
    effectiveFrom,
    regulationRef,
    units,
  });

  return {
    revision: {
      revisionId,
      orgCode,
      orgName,
      versionLabel,
      effectiveFrom,
      effectiveTo: null,
      status: 'active',
      regulationRef,
      changeSummary,
      snapshotHash,
      createdAt,
    },
    units,
  };
}
