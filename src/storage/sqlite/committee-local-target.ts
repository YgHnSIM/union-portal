import { randomBytes, webcrypto } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createClient, type Client } from '@libsql/client';
import {
  hasCommitteeAdminRoleTitle,
  summarizeOrganQuorum,
  type CommitteeRosterSyncPayload,
} from '../../domain/organ-governance.js';
import type {
  CommitteeRosterSyncResult,
  CommitteeRosterTarget,
} from '../../services/sync-committee.js';

const encoder = new TextEncoder();

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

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

async function applyCommitteeMigrationsIfPresent(
  client: Client,
  migrationsDir: string,
): Promise<void> {
  if (!fs.existsSync(migrationsDir)) return;
  await client.execute('PRAGMA foreign_keys = ON;');
  await client.execute(`
    CREATE TABLE IF NOT EXISTS __committee_migrations (
      id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);
  const existing = await client.execute('SELECT id FROM __committee_migrations');
  const applied = new Set(existing.rows.map((r) => String(r.id)));
  const entries = await fsp.readdir(migrationsDir, { withFileTypes: true });
  const sqlFiles = entries
    .filter((e) => e.isFile() && e.name.endsWith('.sql'))
    .map((e) => e.name)
    .sort();
  for (const name of sqlFiles) {
    if (applied.has(name)) continue;
    const sqlText = await fsp.readFile(path.join(migrationsDir, name), 'utf8');
    await client.executeMultiple(sqlText);
    await client.execute({
      sql: 'INSERT INTO __committee_migrations (id, applied_at) VALUES (?, ?)',
      args: [name, new Date().toISOString()],
    });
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
    if (payload.organCode !== 'OP_COMMITTEE') {
      throw new Error(`지원하지 않는 기관 코드입니다: ${payload.organCode}`);
    }
    if (payload.seats.length === 0) {
      throw new Error('동기화할 운영위원회 좌석이 비어 있습니다.');
    }
    const q = summarizeOrganQuorum(payload.seats);
    if (q.votingCount === 0) {
      throw new Error('최소 1명 이상의 의결위원(voting)이 포함되어야 합니다.');
    }

    const defaultPin = payload.initialPin ?? '1234';
    if (!/^\d{4,6}$/.test(defaultPin)) {
      throw new Error('초기 PIN은 4~6자리 숫자여야 합니다.');
    }

    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    const client = createClient({ url: pathToFileURL(this.dbPath).href });
    try {
      await client.execute('PRAGMA foreign_keys = ON;');
      await client.execute('PRAGMA busy_timeout = 5000;');
      if (this.migrationsDir) {
        await applyCommitteeMigrationsIfPresent(client, this.migrationsDir);
      }

      const colRes = await client.execute('PRAGMA table_info(committee_members)');
      const hasIsAdminCol = colRes.rows.some((r) => String(r.name) === 'is_admin');

      const existingRes = await client.execute(
        'SELECT id, is_active FROM committee_members',
      );
      const existingById = new Map(
        existingRes.rows.map((r) => [String(r.id), Number(r.is_active ?? 0) === 1]),
      );

      let created = 0;
      let updated = 0;
      const nowIso = payload.syncedAt || new Date().toISOString();
      const activeIds: string[] = [];

      const tx = await client.transaction('write');
      try {
        for (const seat of payload.seats) {
          activeIds.push(seat.memberId);
          const isAdminVal = hasCommitteeAdminRoleTitle(seat.roleTitle, seat.seatType) ? 1 : 0;
          if (existingById.has(seat.memberId)) {
            // Split-Ownership Upsert: never overwrite pin_hash, pin_salt, recovery_hash, recovery_salt, failed_attempts, locked_until
            if (hasIsAdminCol) {
              await tx.execute({
                sql: `UPDATE committee_members
                      SET role_title = ?,
                          display_name = ?,
                          unit_code = ?,
                          seat_type = ?,
                          is_admin = ?,
                          sync_source = 'union_db',
                          is_active = 1,
                          sort_order = ?,
                          updated_at = ?
                      WHERE id = ?`,
                args: [
                  seat.roleTitle,
                  seat.displayName,
                  seat.unitCode,
                  seat.seatType,
                  isAdminVal,
                  seat.sortOrder,
                  nowIso,
                  seat.memberId,
                ],
              });
            } else {
              await tx.execute({
                sql: `UPDATE committee_members
                      SET role_title = ?,
                          display_name = ?,
                          unit_code = ?,
                          seat_type = ?,
                          sync_source = 'union_db',
                          is_active = 1,
                          sort_order = ?,
                          updated_at = ?
                      WHERE id = ?`,
                args: [
                  seat.roleTitle,
                  seat.displayName,
                  seat.unitCode,
                  seat.seatType,
                  seat.sortOrder,
                  nowIso,
                  seat.memberId,
                ],
              });
            }
            updated += 1;
          } else {
            const { hashHex, saltHex } = await hashCommitteePin(defaultPin);
            if (hasIsAdminCol) {
              await tx.execute({
                sql: `INSERT INTO committee_members (
                        id, role_title, display_name, unit_code, pin_hash, pin_salt,
                        failed_attempts, locked_until, is_active, sort_order,
                        seat_type, is_admin, sync_source, created_at, updated_at
                      ) VALUES (?, ?, ?, ?, ?, ?, 0, NULL, 1, ?, ?, ?, 'union_db', ?, ?)`,
                args: [
                  seat.memberId,
                  seat.roleTitle,
                  seat.displayName,
                  seat.unitCode,
                  hashHex,
                  saltHex,
                  seat.sortOrder,
                  seat.seatType,
                  isAdminVal,
                  nowIso,
                  nowIso,
                ],
              });
            } else {
              await tx.execute({
                sql: `INSERT INTO committee_members (
                        id, role_title, display_name, unit_code, pin_hash, pin_salt,
                        failed_attempts, locked_until, is_active, sort_order,
                        seat_type, sync_source, created_at, updated_at
                      ) VALUES (?, ?, ?, ?, ?, ?, 0, NULL, 1, ?, ?, 'union_db', ?, ?)`,
                args: [
                  seat.memberId,
                  seat.roleTitle,
                  seat.displayName,
                  seat.unitCode,
                  hashHex,
                  saltHex,
                  seat.sortOrder,
                  seat.seatType,
                  nowIso,
                  nowIso,
                ],
              });
            }
            created += 1;
          }
        }

        // Soft-deactivate members absent from active roster (preserve FK history)
        const placeholders = activeIds.map(() => '?').join(', ');
        const deactRes = await tx.execute({
          sql: `UPDATE committee_members
                SET is_active = 0, updated_at = ?
                WHERE is_active = 1 AND id NOT IN (${placeholders})`,
          args: [nowIso, ...activeIds],
        });
        const deactivated = deactRes.rowsAffected;

        const syncMeta = {
          syncedAt: nowIso,
          sourceSnapshotHash: payload.sourceSnapshotHash,
          votingCount: q.votingCount,
          observerCount: q.observerCount,
          quorumRequired: q.quorumRequired,
        };
        await tx.execute({
          sql: `INSERT INTO app_settings (key, value_json, updated_at)
                VALUES ('roster_sync_meta', ?, ?)
                ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
          args: [JSON.stringify(syncMeta), nowIso],
        });

        await tx.execute({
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

        await tx.commit();

        return {
          target: this.name,
          sourceSnapshotHash: payload.sourceSnapshotHash,
          votingCount: q.votingCount,
          observerCount: q.observerCount,
          quorumRequired: q.quorumRequired,
          created,
          updated,
          deactivated,
        };
      } catch (err) {
        await tx.rollback().catch(() => {});
        throw err;
      }
    } finally {
      client.close();
    }
  }
}
