import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { OrgCatalogSyncService } from '../../../apps/committee/src/services/org-catalog-sync-service.js';
import { RosterSyncService } from '../../../apps/committee/src/services/roster-sync-service.js';
import {
  migrateLibsql,
  openLocalSqlite,
} from '../../../apps/committee/src/storage/local/libsql-driver.js';
import { SqlDeliberationRepositories } from '../../../apps/committee/src/storage/repositories.js';
import type { CounterpartOrgSyncPayload } from '../../domain/counterpart-org.js';
import type { CommitteeRosterSyncPayload } from '../../domain/organ-governance.js';
import type {
  CommitteeRosterSyncResult,
  CommitteeRosterTarget,
} from '../../services/sync-committee.js';
import type {
  CounterpartOrgSyncResult,
  CounterpartOrgSyncTarget,
} from '../../services/sync-org-catalog.js';

const DEFAULT_COMMITTEE_MIGRATIONS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../apps/committee/drizzle',
);

async function withCommitteeRepositories<T>(
  dbPath: string,
  migrationsDir: string | undefined,
  fn: (repos: SqlDeliberationRepositories) => Promise<T>,
): Promise<T> {
  const conn = await openLocalSqlite(dbPath);
  try {
    const resolvedMigrations = migrationsDir ?? DEFAULT_COMMITTEE_MIGRATIONS_DIR;
    if (resolvedMigrations && fs.existsSync(resolvedMigrations)) {
      await migrateLibsql(conn.client, resolvedMigrations);
    }
    const repos = new SqlDeliberationRepositories(conn.driver);
    return await fn(repos);
  } finally {
    conn.close();
  }
}

export class LocalSqliteCommitteeRosterTarget implements CommitteeRosterTarget {
  readonly name: string;
  private readonly dbPath: string;
  private readonly migrationsDir?: string;

  constructor(options: { dbPath: string; migrationsDir?: string }) {
    this.dbPath = path.resolve(options.dbPath);
    this.migrationsDir = options.migrationsDir
      ? path.resolve(options.migrationsDir)
      : undefined;
    this.name = `local:${this.dbPath}`;
  }

  async sync(payload: CommitteeRosterSyncPayload): Promise<CommitteeRosterSyncResult> {
    return withCommitteeRepositories(this.dbPath, this.migrationsDir, async (repos) => {
      const rosterSync = new RosterSyncService(repos);
      const res = await rosterSync.syncFromPayload(payload, 'local_cli');
      return {
        target: this.name,
        sourceSnapshotHash: res.sourceSnapshotHash,
        votingCount: res.votingCount,
        observerCount: res.observerCount,
        quorumRequired: res.quorumRequired,
        created: res.created,
        updated: res.updated,
        deactivated: res.deactivated,
      };
    });
  }
}

export class LocalSqliteCounterpartOrgTarget implements CounterpartOrgSyncTarget {
  readonly name: string;
  private readonly dbPath: string;
  private readonly migrationsDir?: string;

  constructor(options: { dbPath: string; migrationsDir?: string }) {
    this.dbPath = path.resolve(options.dbPath);
    this.migrationsDir = options.migrationsDir
      ? path.resolve(options.migrationsDir)
      : undefined;
    this.name = `local:${this.dbPath}`;
  }

  async sync(payload: CounterpartOrgSyncPayload): Promise<CounterpartOrgSyncResult> {
    return withCommitteeRepositories(this.dbPath, this.migrationsDir, async (repos) => {
      const orgCatalogSync = new OrgCatalogSyncService(repos);
      const res = await orgCatalogSync.syncFromPayload(payload, 'local_cli');
      return {
        target: this.name,
        orgCode: res.orgCode,
        revisionId: res.revisionId,
        versionLabel: res.versionLabel,
        snapshotHash: res.snapshotHash,
        unitCount: res.unitCount,
        syncedAt: res.syncedAt,
      };
    });
  }
}
