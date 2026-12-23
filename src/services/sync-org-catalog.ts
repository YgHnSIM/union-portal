import {
  buildCounterpartOrgSyncPayload,
  computeCounterpartOrgSnapshotHash,
  createDefaultPols20260903Seed,
  diffCounterpartOrgRevisions,
  validateCounterpartOrgUnits,
  type CounterpartOrgRevision,
  type CounterpartOrgRevisionDiff,
  type CounterpartOrgSyncPayload,
  type CounterpartOrgUnit,
} from '../domain/counterpart-org.js';
import { signCommitteeSyncPayload } from '../domain/organ-governance.js';
import type { UnionRepositories } from '../storage/repositories.js';

export interface CounterpartOrgSyncResult {
  target: string;
  orgCode: string;
  revisionId: string;
  versionLabel: string;
  snapshotHash: string;
  unitCount: number;
  syncedAt: string;
}

export interface CounterpartOrgSyncTarget {
  readonly name: string;
  sync(payload: CounterpartOrgSyncPayload): Promise<CounterpartOrgSyncResult>;
}

export class HttpCounterpartOrgSyncTarget implements CounterpartOrgSyncTarget {
  readonly name: string;
  private readonly endpointUrl: string;
  private readonly secret: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: {
    baseUrl: string;
    secret: string;
    fetchImpl?: typeof fetch;
  }) {
    const cleanBase = options.baseUrl.trim().replace(/\/+$/, '');
    if (!cleanBase) {
      throw new Error('COMMITTEE_SYNC_URL(--url) 값이 필요합니다.');
    }
    if (!options.secret.trim()) {
      throw new Error('ROSTER_SYNC_SECRET 환경변수가 필요합니다.');
    }
    this.endpointUrl = `${cleanBase}/api/admin/sync-org-catalog`;
    this.name = `remote:${cleanBase}`;
    this.secret = options.secret.trim();
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async sync(payload: CounterpartOrgSyncPayload): Promise<CounterpartOrgSyncResult> {
    const rawBody = JSON.stringify(payload);
    const timestampMs = String(Date.now());
    const signature = await signCommitteeSyncPayload(this.secret, timestampMs, rawBody);

    const res = await this.fetchImpl(this.endpointUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Committee-Sync-Timestamp': timestampMs,
        'X-Committee-Sync-Signature': signature,
      },
      body: rawBody,
    });

    const data = (await res.json().catch(() => ({}))) as Partial<CounterpartOrgSyncResult> & {
      error?: string;
    };
    if (!res.ok) {
      throw new Error(
        `원격 사측 조직도 동기화 실패 (HTTP ${res.status}): ${data.error ?? '알 수 없는 오류'}`,
      );
    }

    return {
      target: this.name,
      orgCode: data.orgCode ?? payload.orgCode,
      revisionId: data.revisionId ?? payload.revisionId,
      versionLabel: data.versionLabel ?? payload.versionLabel,
      snapshotHash: data.snapshotHash ?? payload.snapshotHash,
      unitCount: data.unitCount ?? payload.units.length,
      syncedAt: data.syncedAt ?? payload.syncedAt,
    };
  }
}

export async function ensureDefaultPolsOrgRevision(
  repos: UnionRepositories,
  nowIso = new Date().toISOString(),
): Promise<{
  created: boolean;
  revision: CounterpartOrgRevision;
  units: CounterpartOrgUnit[];
}> {
  const existing = await repos.counterpartOrg.findActiveRevision('POLS');
  if (existing) {
    const units = await repos.counterpartOrg.listUnits(existing.revisionId);
    return { created: false, revision: existing, units };
  }
  const seed = await createDefaultPols20260903Seed(nowIso);
  const existingById = await repos.counterpartOrg.findRevisionById(seed.revision.revisionId);
  if (existingById) {
    const units = await repos.counterpartOrg.listUnits(existingById.revisionId);
    return { created: false, revision: existingById, units };
  }
  await repos.counterpartOrg.saveRevisionWithUnits(seed.revision, seed.units);
  return { created: true, revision: seed.revision, units: seed.units };
}

export async function createDraftOrgRevisionFromActive(
  repos: UnionRepositories,
  params: {
    orgCode?: string;
    revisionId: string;
    versionLabel: string;
    effectiveFrom: string;
    regulationRef?: string;
    changeSummary?: string;
    createdAt?: string;
  },
): Promise<{ revision: CounterpartOrgRevision; units: CounterpartOrgUnit[] }> {
  const orgCode = (params.orgCode ?? 'POLS').trim().toUpperCase();
  const revisionId = params.revisionId.trim();
  if (!revisionId) throw new Error('새 개정판 revisionId가 필요합니다.');
  const existing = await repos.counterpartOrg.findRevisionById(revisionId);
  if (existing) {
    throw new Error(`이미 존재하는 revisionId입니다: ${revisionId}`);
  }
  const active = await repos.counterpartOrg.findActiveRevision(orgCode);
  if (!active) {
    throw new Error(`현행(active) 조직도 개정판이 없습니다: ${orgCode}`);
  }
  const prevUnits = await repos.counterpartOrg.listUnits(active.revisionId);
  const clonedUnits: CounterpartOrgUnit[] = prevUnits.map((u) => ({
    ...u,
    revisionId,
  }));
  validateCounterpartOrgUnits(clonedUnits);
  const regulationRef = (params.regulationRef ?? active.regulationRef).trim();
  const versionLabel = params.versionLabel.trim();
  const effectiveFrom = params.effectiveFrom.trim();
  const snapshotHash = await computeCounterpartOrgSnapshotHash({
    orgCode,
    orgName: active.orgName,
    revisionId,
    versionLabel,
    effectiveFrom,
    regulationRef,
    units: clonedUnits,
  });
  const revision: CounterpartOrgRevision = {
    revisionId,
    orgCode,
    orgName: active.orgName,
    versionLabel,
    effectiveFrom,
    effectiveTo: null,
    status: 'draft',
    regulationRef,
    changeSummary: (params.changeSummary ?? `${active.versionLabel}에서 복제된 초안`).trim(),
    snapshotHash,
    createdAt: params.createdAt ?? new Date().toISOString(),
  };
  await repos.counterpartOrg.saveRevisionWithUnits(revision, clonedUnits);
  return { revision, units: clonedUnits };
}

export async function activateOrgRevision(
  repos: UnionRepositories,
  revisionId: string,
  effectiveToForPrev?: string,
): Promise<CounterpartOrgRevision> {
  const target = await repos.counterpartOrg.findRevisionById(revisionId);
  if (!target) {
    throw new Error(`활성화할 조직도 개정판을 찾을 수 없습니다: ${revisionId}`);
  }
  const units = await repos.counterpartOrg.listUnits(revisionId);
  validateCounterpartOrgUnits(units);
  return repos.counterpartOrg.activateRevision(revisionId, effectiveToForPrev);
}

export async function compareOrgRevisions(
  repos: UnionRepositories,
  fromRevisionId: string,
  toRevisionId: string,
): Promise<{
  from: CounterpartOrgRevision;
  to: CounterpartOrgRevision;
  diff: CounterpartOrgRevisionDiff;
}> {
  const [from, to] = await Promise.all([
    repos.counterpartOrg.findRevisionById(fromRevisionId),
    repos.counterpartOrg.findRevisionById(toRevisionId),
  ]);
  if (!from) throw new Error(`기준 개정판을 찾을 수 없습니다: ${fromRevisionId}`);
  if (!to) throw new Error(`비교 개정판을 찾을 수 없습니다: ${toRevisionId}`);
  const [fromUnits, toUnits] = await Promise.all([
    repos.counterpartOrg.listUnits(from.revisionId),
    repos.counterpartOrg.listUnits(to.revisionId),
  ]);
  return {
    from,
    to,
    diff: diffCounterpartOrgRevisions(fromUnits, toUnits),
  };
}

export async function syncCounterpartOrgCatalog(options: {
  repos: UnionRepositories;
  orgCode?: string;
  revisionId?: string;
  targets: CounterpartOrgSyncTarget[];
  dryRun?: boolean;
  syncedAt?: string;
}): Promise<{
  payload: CounterpartOrgSyncPayload;
  results: CounterpartOrgSyncResult[];
}> {
  const orgCode = (options.orgCode ?? 'POLS').trim().toUpperCase();
  if (!options.revisionId && orgCode === 'POLS') {
    await ensureDefaultPolsOrgRevision(options.repos);
  }

  const revision = options.revisionId
    ? await options.repos.counterpartOrg.findRevisionById(options.revisionId)
    : await options.repos.counterpartOrg.findActiveRevision(orgCode);
  if (!revision) {
    throw new Error(
      options.revisionId
        ? `지정한 조직도 개정판을 찾을 수 없습니다: ${options.revisionId}`
        : `현행(active) 조직도 개정판이 없습니다: ${orgCode}`,
    );
  }
  const units = await options.repos.counterpartOrg.listUnits(revision.revisionId);
  const payload = await buildCounterpartOrgSyncPayload({
    revision,
    units,
    syncedAt: options.syncedAt,
  });

  if (options.dryRun || options.targets.length === 0) {
    return { payload, results: [] };
  }

  const results: CounterpartOrgSyncResult[] = [];
  for (const target of options.targets) {
    results.push(await target.sync(payload));
  }
  return { payload, results };
}
