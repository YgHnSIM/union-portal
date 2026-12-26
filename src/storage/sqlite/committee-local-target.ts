import { randomBytes, webcrypto } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Client } from '@libsql/client';
import {
  validateAndNormalizeCounterpartOrgPayload,
  type CounterpartOrgHistoryEntry,
  type CounterpartOrgSyncPayload,
} from '../../domain/counterpart-org.js';
import {
  hasCommitteeAdminRoleTitle,
  summarizeOrganQuorum,
  type CommitteeRosterSyncPayload,
} from '../../domain/organ-governance.js';
import { bytesToHex } from '../../domain/sync-auth.js';
import type {
  CommitteeRosterSyncResult,
  CommitteeRosterTarget,
} from '../../services/sync-committee.js';
import type {
  CounterpartOrgSyncResult,
  CounterpartOrgSyncTarget,
} from '../../services/sync-org-catalog.js';
import { openSqliteConnection, type SqliteJournalMode } from './client.js';

const DEFAULT_COMMITTEE_MIGRATIONS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../apps/committee/drizzle',
);

const encoder = new TextEncoder();

async function hashCommitteePin(pin: string): Promise<{ hashHex: string; saltHex: string }> {
  const saltBytes = webcrypto.getRandomValues(new Uint8Array(16));
  const keyMaterial = await webcrypto.subtle.importKey(
    'raw',
    encoder.encode(pin),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await webcrypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations: 100_000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256,
  );
  return {
    hashHex: bytesToHex(new Uint8Array(bits)),
    saltHex: bytesToHex(saltBytes),
  };
}

function generateAuditId(): string {
  return `aud_${randomBytes(12).toString('hex')}`;
}

async function applyCommitteeMigrationsOrBootstrap(
  client: Client,
  migrationsDir: string | undefined,
): Promise<void> {
  await client.execute('PRAGMA foreign_keys = ON;');
  const resolvedMigrations = migrationsDir ?? DEFAULT_COMMITTEE_MIGRATIONS_DIR;

  if (resolvedMigrations && fs.existsSync(resolvedMigrations)) {
    await client.execute(`
      CREATE TABLE IF NOT EXISTS __committee_migrations (
        id TEXT PRIMARY KEY,
        applied_at TEXT NOT NULL
      );
    `);
    const existing = await client.execute('SELECT id FROM __committee_migrations');
    const applied = new Set(existing.rows.map((r) => String(r.id)));
    const entries = await fsp.readdir(resolvedMigrations, { withFileTypes: true });
    const sqlFiles = entries
      .filter((e) => e.isFile() && e.name.endsWith('.sql'))
      .map((e) => e.name)
      .sort();
    for (const fileName of sqlFiles) {
      if (applied.has(fileName)) continue;
      const sql = await fsp.readFile(path.join(resolvedMigrations, fileName), 'utf8');
      await client.executeMultiple(sql);
      await client.execute({
        sql: 'INSERT INTO __committee_migrations (id, applied_at) VALUES (?, ?)',
        args: [fileName, new Date().toISOString()],
      });
    }
  }

  // Self-contained idempotent schema bootstrap for environments without gitignored apps/committee/
  await client.executeMultiple(`
    CREATE TABLE IF NOT EXISTS committee_members (
      id TEXT PRIMARY KEY,
      role_title TEXT NOT NULL,
      display_name TEXT,
      unit_code TEXT NOT NULL,
      seat_type TEXT NOT NULL DEFAULT 'voting',
      sync_source TEXT NOT NULL DEFAULT 'manual',
      pin_hash TEXT NOT NULL,
      pin_salt TEXT NOT NULL,
      failed_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT,
      recovery_hash TEXT,
      recovery_salt TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      is_admin INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 100,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS audit_events (
      id TEXT PRIMARY KEY,
      agenda_id TEXT,
      actor_id TEXT,
      event_type TEXT NOT NULL,
      detail_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
  `);

  const info = await client.execute('PRAGMA table_info(committee_members)');
  const cols = new Set(info.rows.map((r) => String(r.name)));
  if (!cols.has('display_name')) {
    await client.execute('ALTER TABLE committee_members ADD COLUMN display_name TEXT;');
  }
  if (!cols.has('seat_type')) {
    await client.execute(
      "ALTER TABLE committee_members ADD COLUMN seat_type TEXT NOT NULL DEFAULT 'voting';",
    );
  }
  if (!cols.has('sync_source')) {
    await client.execute(
      "ALTER TABLE committee_members ADD COLUMN sync_source TEXT NOT NULL DEFAULT 'manual';",
    );
  }
  if (!cols.has('failed_attempts')) {
    await client.execute(
      'ALTER TABLE committee_members ADD COLUMN failed_attempts INTEGER NOT NULL DEFAULT 0;',
    );
  }
  if (!cols.has('locked_until')) {
    await client.execute('ALTER TABLE committee_members ADD COLUMN locked_until TEXT;');
  }
  if (!cols.has('recovery_hash')) {
    await client.execute('ALTER TABLE committee_members ADD COLUMN recovery_hash TEXT;');
  }
  if (!cols.has('recovery_salt')) {
    await client.execute('ALTER TABLE committee_members ADD COLUMN recovery_salt TEXT;');
  }
  if (!cols.has('is_admin')) {
    await client.execute(
      'ALTER TABLE committee_members ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0;',
    );
  }
}

async function withCommitteeClient<T>(
  dbPath: string,
  migrationsDir: string | undefined,
  journalMode: SqliteJournalMode | undefined,
  fn: (client: Client) => Promise<T>,
): Promise<T> {
  const conn = await openSqliteConnection(dbPath, journalMode ? { journalMode } : undefined);
  try {
    await applyCommitteeMigrationsOrBootstrap(conn.client, migrationsDir);
    return await fn(conn.client);
  } finally {
    conn.close();
  }
}

export class LocalSqliteCommitteeRosterTarget implements CommitteeRosterTarget {
  readonly name: string;
  private readonly dbPath: string;
  private readonly migrationsDir?: string;
  private readonly journalMode?: SqliteJournalMode;

  constructor(options: {
    dbPath: string;
    migrationsDir?: string;
    journalMode?: SqliteJournalMode;
  }) {
    this.dbPath = path.resolve(options.dbPath);
    this.migrationsDir = options.migrationsDir
      ? path.resolve(options.migrationsDir)
      : undefined;
    this.journalMode = options.journalMode;
    this.name = `local:${this.dbPath}`;
  }

  async sync(payload: CommitteeRosterSyncPayload): Promise<CommitteeRosterSyncResult> {
    if (!Array.isArray(payload.seats) || payload.seats.length === 0) {
      throw new Error('동기화할 운영위원회 seats 배열이 비어 있습니다.');
    }
    const defaultPin = payload.initialPin !== undefined ? String(payload.initialPin) : '1234';
    if (!/^\d{4,6}$/.test(defaultPin)) {
      throw new Error('initialPin은 4~6자리 숫자여야 합니다.');
    }

    return withCommitteeClient(
      this.dbPath,
      this.migrationsDir,
      this.journalMode,
      async (client) => {
      const nowIso = payload.syncedAt?.trim() || new Date().toISOString();
      const { votingCount, observerCount, quorumRequired } = summarizeOrganQuorum(payload.seats);
      if (votingCount === 0) {
        throw new Error('최소 1명 이상의 의결위원(voting)이 포함되어야 합니다.');
      }

      const existingRes = await client.execute('SELECT id FROM committee_members');
      const existingIds = new Set(existingRes.rows.map((r) => String(r.id)));
      let created = 0;
      let updated = 0;
      const activeIds: string[] = [];

      for (const seat of payload.seats) {
        activeIds.push(seat.memberId);
        const isAdmin = hasCommitteeAdminRoleTitle(seat.roleTitle, seat.seatType) ? 1 : 0;
        if (existingIds.has(seat.memberId)) {
          await client.execute({
            sql: `UPDATE committee_members
                  SET role_title = ?, display_name = ?, unit_code = ?, seat_type = ?, sync_source = 'union_db', is_admin = ?, sort_order = ?, is_active = 1, updated_at = ?
                  WHERE id = ?`,
            args: [
              seat.roleTitle,
              seat.displayName,
              seat.unitCode,
              seat.seatType,
              isAdmin,
              seat.sortOrder,
              nowIso,
              seat.memberId,
            ],
          });
          updated += 1;
        } else {
          const { hashHex, saltHex } = await hashCommitteePin(defaultPin);
          await client.execute({
            sql: `INSERT INTO committee_members
                    (id, role_title, display_name, unit_code, seat_type, sync_source, pin_hash, pin_salt, failed_attempts, locked_until, is_active, is_admin, sort_order, created_at, updated_at)
                  VALUES (?, ?, ?, ?, ?, 'union_db', ?, ?, 0, NULL, 1, ?, ?, ?, ?)`,
            args: [
              seat.memberId,
              seat.roleTitle,
              seat.displayName,
              seat.unitCode,
              seat.seatType,
              hashHex,
              saltHex,
              isAdmin,
              seat.sortOrder,
              nowIso,
              nowIso,
            ],
          });
          created += 1;
        }
      }

      const placeholders = activeIds.map(() => '?').join(', ');
      const deactRes = await client.execute({
        sql: `UPDATE committee_members
              SET is_active = 0, updated_at = ?
              WHERE is_active = 1 AND id NOT IN (${placeholders})`,
        args: [nowIso, ...activeIds],
      });
      const deactivated = Number(deactRes.rowsAffected ?? 0);

      const syncMeta = {
        syncedAt: nowIso,
        sourceSnapshotHash: payload.sourceSnapshotHash,
        votingCount,
        observerCount,
        quorumRequired,
      };
      await client.execute({
        sql: `INSERT INTO app_settings (key, value_json, updated_at)
              VALUES ('roster_sync_meta', ?, ?)
              ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
        args: [JSON.stringify(syncMeta), nowIso],
      });
      await client.execute({
        sql: `INSERT INTO audit_events (id, agenda_id, actor_id, event_type, detail_json, created_at)
              VALUES (?, NULL, NULL, 'roster_synced', ?, ?)`,
        args: [
          generateAuditId(),
          JSON.stringify({
            ...syncMeta,
            created,
            updated,
            deactivated,
            channel: 'local_cli',
          }),
          nowIso,
        ],
      });

      return {
        target: this.name,
        sourceSnapshotHash: payload.sourceSnapshotHash,
        votingCount,
        observerCount,
        quorumRequired,
        created,
        updated,
        deactivated,
      };
    });
  }
}

export class LocalSqliteCounterpartOrgTarget implements CounterpartOrgSyncTarget {
  readonly name: string;
  private readonly dbPath: string;
  private readonly migrationsDir?: string;
  private readonly journalMode?: SqliteJournalMode;

  constructor(options: {
    dbPath: string;
    migrationsDir?: string;
    journalMode?: SqliteJournalMode;
  }) {
    this.dbPath = path.resolve(options.dbPath);
    this.migrationsDir = options.migrationsDir
      ? path.resolve(options.migrationsDir)
      : undefined;
    this.journalMode = options.journalMode;
    this.name = `local:${this.dbPath}`;
  }

  async sync(payload: CounterpartOrgSyncPayload): Promise<CounterpartOrgSyncResult> {
    const checked = validateAndNormalizeCounterpartOrgPayload(payload);
    if (!checked.ok) {
      throw new Error(checked.error);
    }

    return withCommitteeClient(
      this.dbPath,
      this.migrationsDir,
      this.journalMode,
      async (client) => {
      const nowIso = checked.payload.syncedAt?.trim() || new Date().toISOString();
      const storedPayload: CounterpartOrgSyncPayload = {
        ...checked.payload,
        syncedAt: nowIso,
      };

      await client.execute({
        sql: `INSERT INTO app_settings (key, value_json, updated_at)
              VALUES ('counterpart_org_catalog', ?, ?)
              ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
        args: [JSON.stringify(storedPayload), nowIso],
      });

      const histRes = await client.execute({
        sql: "SELECT value_json FROM app_settings WHERE key = 'counterpart_org_catalog_history'",
        args: [],
      });
      let existingHist: CounterpartOrgHistoryEntry[] = [];
      if (histRes.rows[0]?.value_json) {
        try {
          const parsed = JSON.parse(String(histRes.rows[0].value_json));
          if (Array.isArray(parsed)) existingHist = parsed;
        } catch {
          existingHist = [];
        }
      }

      const summary: CounterpartOrgHistoryEntry = {
        orgCode: storedPayload.orgCode,
        revisionId: storedPayload.revisionId,
        versionLabel: storedPayload.versionLabel,
        effectiveFrom: storedPayload.effectiveFrom,
        snapshotHash: storedPayload.snapshotHash,
        unitCount: storedPayload.units.length,
        syncedAt: nowIso,
      };
      const nextHist = [
        summary,
        ...existingHist.filter((h) => h && h.revisionId !== storedPayload.revisionId),
      ].slice(0, 20);
      await client.execute({
        sql: `INSERT INTO app_settings (key, value_json, updated_at)
              VALUES ('counterpart_org_catalog_history', ?, ?)
              ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
        args: [JSON.stringify(nextHist), nowIso],
      });

      await client.execute({
        sql: `INSERT INTO audit_events (id, agenda_id, actor_id, event_type, detail_json, created_at)
              VALUES (?, NULL, NULL, 'org_catalog_synced', ?, ?)`,
        args: [
          generateAuditId(),
          JSON.stringify({ ...summary, channel: 'local_cli' }),
          nowIso,
        ],
      });

      return {
        target: this.name,
        orgCode: summary.orgCode,
        revisionId: summary.revisionId,
        versionLabel: summary.versionLabel,
        snapshotHash: summary.snapshotHash,
        unitCount: summary.unitCount,
        syncedAt: summary.syncedAt,
      };
    });
  }
}
