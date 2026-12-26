import {
  buildOperatingCommitteeSyncPayload,
  type CommitteeRosterSyncPayload,
} from '../domain/organ-governance.js';
import type { UnionRepositories } from '../storage/repositories.js';
import {
  normalizeSyncHttpOptions,
  postSignedCommitteeJson,
} from './committee-sync-http.js';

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
    const normalized = normalizeSyncHttpOptions({
      baseUrl: options.baseUrl,
      secret: options.secret,
      endpointPath: '/api/admin/sync-roster',
    });
    this.endpointUrl = normalized.endpointUrl;
    this.name = normalized.name;
    this.secret = normalized.secret;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async sync(payload: CommitteeRosterSyncPayload): Promise<CommitteeRosterSyncResult> {
    const data = await postSignedCommitteeJson<CommitteeRosterSyncResult>({
      endpointUrl: this.endpointUrl,
      secret: this.secret,
      payload,
      label: '원격 운영위 동기화',
      fetchImpl: this.fetchImpl,
    });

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
