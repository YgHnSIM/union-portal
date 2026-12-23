import {
  buildOperatingCommitteeSyncPayload,
  signCommitteeSyncPayload,
  type CommitteeRosterSyncPayload,
} from '../domain/organ-governance.js';
import type { UnionRepositories } from '../storage/repositories.js';

export interface CommitteeRosterSyncResult {
  target: string;
  sourceSnapshotHash: string;
  votingCount: number;
  observerCount: number;
  quorumRequired: number;
  created: number;
  updated: number;
  deactivated: number;
}

export interface CommitteeRosterTarget {
  readonly name: string;
  sync(payload: CommitteeRosterSyncPayload): Promise<CommitteeRosterSyncResult>;
}

export class HttpCommitteeRosterTarget implements CommitteeRosterTarget {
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
    this.endpointUrl = `${cleanBase}/api/admin/sync-roster`;
    this.name = `remote:${cleanBase}`;
    this.secret = options.secret.trim();
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async sync(payload: CommitteeRosterSyncPayload): Promise<CommitteeRosterSyncResult> {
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

    const data = (await res.json().catch(() => ({}))) as Partial<CommitteeRosterSyncResult> & {
      error?: string;
    };
    if (!res.ok) {
      throw new Error(
        `원격 운영위 동기화 실패 (HTTP ${res.status}): ${data.error ?? '알 수 없는 오류'}`,
      );
    }

    return {
      target: this.name,
      sourceSnapshotHash: data.sourceSnapshotHash ?? payload.sourceSnapshotHash,
      votingCount: data.votingCount ?? 0,
      observerCount: data.observerCount ?? 0,
      quorumRequired: data.quorumRequired ?? 0,
      created: data.created ?? 0,
      updated: data.updated ?? 0,
      deactivated: data.deactivated ?? 0,
    };
  }
}

export async function syncOperatingCommitteeRoster(options: {
  repos: UnionRepositories;
  targets: CommitteeRosterTarget[];
  currentYm?: string;
  includePublicNames?: boolean;
  initialPin?: string;
  dryRun?: boolean;
}): Promise<{
  payload: CommitteeRosterSyncPayload;
  results: CommitteeRosterSyncResult[];
}> {
  const [units, bundle] = await Promise.all([
    options.repos.units.listAll(),
    options.repos.people.getDirectoryBundle(),
  ]);

  const payload = await buildOperatingCommitteeSyncPayload({
    bundle,
    units,
    currentYm: options.currentYm,
    includePublicNames: options.includePublicNames ?? false,
    initialPin: options.initialPin,
  });

  if (options.dryRun || options.targets.length === 0) {
    return { payload, results: [] };
  }

  const results: CommitteeRosterSyncResult[] = [];
  for (const target of options.targets) {
    results.push(await target.sync(payload));
  }
  return { payload, results };
}
