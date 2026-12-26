import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildOperatingCommitteeSyncPayload,
  summarizeOrganQuorum,
} from '../src/domain/organ-governance.js';
import {
  signTimestampedSyncPayload,
  verifyTimestampedSyncSignature,
} from '../src/domain/sync-auth.js';
import { parseRoleScope } from '../src/domain/privacy.js';
import { MemberService } from '../src/services/member-service.js';
import { syncOperatingCommitteeRoster } from '../src/services/sync-committee.js';
import { LocalFileStorage } from '../src/storage/blob-storage.js';
import { openSqliteConnection } from '../src/storage/sqlite/client.js';
import { LocalSqliteCommitteeRosterTarget } from '../src/storage/sqlite/committee-local-target.js';
import { migrateSqlite } from '../src/storage/sqlite/migrate.js';
import { SqliteUnionRepositories } from '../src/storage/sqlite/repositories.js';

const MIGRATIONS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'drizzle',
);

test('SQLite 마이그레이션, 물리 FK 강제, 조합원 생애주기, BlobStorage 경로탈출 차단을 검증한다', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'union-sqlite-'));
  const rawDir = path.join(tmpDir, '_raw');
  const conn = await openSqliteConnection(':memory:');

  try {
    const applied = await migrateSqlite(conn.client, MIGRATIONS_DIR);
    assert.deepEqual(applied, [
      '0000_initial.sql',
      '0001_officer_governance.sql',
      '0002_organ_governance.sql',
      '0003_counterpart_org_catalog.sql',
    ]);

    // Idempotent rerun
    const second = await migrateSqlite(conn.client, MIGRATIONS_DIR);
    assert.deepEqual(second, []);

    const repos = new SqliteUnionRepositories(conn.db);
    const blobs = new LocalFileStorage(rawDir);
    const service = new MemberService(repos, blobs);

    await repos.units.upsertMany([
      {
        code: 'HQ',
        name: '본부',
        officialName: '본조',
        shortName: '본부',
        fullName: '본조합',
        status: 'active',
        openedOn: '2023-01',
        closedOn: null,
        ledgerSheet: '원장_본부',
        rawDir: '_raw/HQ',
        note: '',
      },
      {
        code: 'AY',
        name: '안물',
        officialName: '안양지부',
        shortName: '안물',
        fullName: '안양지부',
        status: 'active',
        openedOn: '2023-01',
        closedOn: null,
        ledgerSheet: '원장_안물',
        rawDir: '_raw/AY',
        note: '',
      },
    ]);

    // Physical FK must reject unknown personId in person_roles
    await assert.rejects(async () => {
      await repos.people.upsertRole({
        roleId: 'R-9999',
        personId: 'M-DOES-NOT-EXIST',
        org: '본조',
        title: '위원장',
        publicDisclosure: 'public_official',
        validFrom: null,
        validTo: null,
        isPrimary: true,
      });
    });

    // BlobStorage must block path traversal
    await assert.rejects(async () => {
      await blobs.put('../outside.txt', Buffer.from('nope'));
    });

    // Member lifecycle: join -> transfer -> withdraw -> auto rejoin by birthday
    const sampleDoc = path.join(tmpDir, 'sample-join.jpg');
    await fs.writeFile(sampleDoc, Buffer.from('fake-jpg-bytes'));

    const j = await service.joinMember({
      name: '홍길동',
      unit: '안양지부',
      birth: '900101',
      phone: '010-0000-0000',
      docs: [`가입서=${sampleDoc}`],
      date: '2026-01-10',
    });
    assert.equal(j.mode, 'join');
    assert.equal(j.member.personId, 'M-0001');
    assert.equal(j.member.unitCode, 'AY');
    assert.equal(await blobs.exists(j.member.applicationDocKey), true);

    const tr = await service.transferMember({
      id: 'M-0001',
      toUnit: 'HQ',
      date: '2026-03-01',
    });
    assert.equal(tr.member.unitCode, 'HQ');
    assert.equal(tr.event.fromUnit, 'AY');
    assert.equal(tr.event.toUnit, 'HQ');

    const wd = await service.withdrawMember({
      id: 'M-0001',
      category: '계약만료',
      date: '2026-05-01',
    });
    assert.equal(wd.member.status, 'withdrawn');
    assert.equal(wd.event.reasonCategory, '계약만료·퇴직');

    const rj = await service.joinMember({
      name: '홍길동',
      unit: 'AY',
      birth: '900101',
      date: '2026-07-01',
    });
    assert.equal(rj.mode, 'rejoin');
    assert.equal(rj.member.personId, 'M-0001');
    assert.equal(rj.event.rejoinCategory, '계약만료 후 재입사');

    // Officer role governance: staff_rotating guard -> appoint -> transfer -> end & auto-close on withdraw
    await assert.rejects(async () => {
      await service.appointRole({
        personId: 'M-0001',
        title: '소통간사',
        roleScope: 'staff_rotating',
        disclosure: 'public_official',
      });
    });

    const app = await service.appointRole({
      personId: 'M-0001',
      title: '조직국장',
      org: '본조',
      roleScope: 'executive',
      termLabel: '제3기',
      appointedOn: '2026-07-05',
      sortOrder: 43,
      evidenceDocId: 'mom:202607',
    });
    assert.equal(app.roleScope, 'executive');
    assert.equal(app.publicDisclosure, 'public_official');
    assert.equal(app.validFrom, '2026-07');

    const trRole = await service.transferRole({
      roleId: app.roleId,
      newTitle: '사무국장',
      date: '2026-09-01',
      sortOrder: 30,
      reason: '보직변경',
    });
    assert.equal(trRole.closedRole.validTo, '2026-09');
    assert.equal(trRole.closedRole.endReason, '보직변경');
    assert.equal(trRole.appointedRole.title, '사무국장');
    assert.equal(trRole.appointedRole.validTo, null);

    // Transferring an already-closed role must throw
    await assert.rejects(async () => {
      await service.transferRole({ roleId: app.roleId, newTitle: '중복변경' });
    });

    const j2 = await service.joinMember({
      name: '김철수',
      unit: 'AY',
      birth: '910202',
      date: '2026-08-01',
    });
    const r2 = await service.appointRole({
      personId: j2.member.personId,
      title: '운영위원',
      roleScope: 'executive',
      validFrom: '2026-08',
    });
    await service.withdrawMember({ id: j2.member.personId, date: '2026-10-15' });
    const r2After = await repos.people.findRoleById(r2.roleId);
    assert.equal(r2After?.validTo, '2026-10');
    assert.equal(r2After?.endReason, '탈퇴');

    await service.endRole({
      roleId: trRole.appointedRole.roleId,
      validTo: '2026-11',
      reason: '사임',
    });
    const closedFinal = await repos.people.findRoleById(trRole.appointedRole.roleId);
    assert.equal(closedFinal?.endReason, '사임');
    assert.equal(closedFinal?.validTo, '2026-11');
  } finally {
    conn.close();
    await fs
      .rm(tmpDir, { recursive: true, force: true })
      .catch((err: NodeJS.ErrnoException) => {
        if (err?.code !== 'EBUSY' && err?.code !== 'EPERM') throw err;
      });
  }
});

test('Model B 기관 거버넌스(0002), role_scope 정비, 1인1좌석, 배석 비정족수 및 로컬 동기화 Upsert를 검증한다', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'union-organ-sync-'));
  const committeeDbPath = path.join(tmpDir, 'committee.db');
  const rawDir = path.join(tmpDir, '_raw');
  const conn = await openSqliteConnection(':memory:');

  try {
    // 1. Simulate legacy DB migrated only through 0001 with legacy 'committee' role_scope
    await conn.client.executeMultiple(
      await fs.readFile(path.join(MIGRATIONS_DIR, '0000_initial.sql'), 'utf8'),
    );
    await conn.client.executeMultiple(
      await fs.readFile(path.join(MIGRATIONS_DIR, '0001_officer_governance.sql'), 'utf8'),
    );
    await conn.client.executeMultiple(`
      CREATE TABLE IF NOT EXISTS __union_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL);
      INSERT INTO __union_migrations VALUES ('0000_initial.sql', '2026-01-01');
      INSERT INTO __union_migrations VALUES ('0001_officer_governance.sql', '2026-01-01');
    `);
    await conn.client.executeMultiple(`
      INSERT INTO units (code, name, official_name, short_name, full_name, status) VALUES
        ('HQ', '본부', '본조', '본부', '본조합', 'active'),
        ('AY', '안물', '안양지부', '안물', '안양물류센터지부', 'active'),
        ('BP', '부평물', '부평지부', '부평물', '부평물류센터지부', 'active');
      INSERT INTO people (person_id, kind, name, status) VALUES
        ('M-9001', 'member', '홍길동', 'active'),
        ('M-9002', 'member', '김철수', 'active'),
        ('M-9003', 'member', '박민수', 'active'),
        ('M-9004', 'member', '오영수', 'active'),
        ('E-9001', 'external', '이영희', 'active');
      INSERT INTO member_profiles (person_id, unit_code) VALUES
        ('M-9001', 'BP'), ('M-9002', 'AY'), ('M-9003', 'BP'), ('M-9004', 'AY');
      INSERT INTO external_profiles (person_id, org, category) VALUES
        ('E-9001', '연대노조', '연대노조');
      INSERT INTO person_roles (role_id, person_id, org, title, public_disclosure, role_scope, term_label, sort_order) VALUES
        ('R-9001', 'M-9001', '본조', '위원장', 'public_official', 'executive', '제3기', 10),
        ('R-9002', 'M-9002', '본조·안양지부', '사무국장·안양지부장', 'public_official', 'executive', '제3기', 30),
        ('R-9003', 'M-9003', '본조', '감사', 'public_official', 'auditor', '제3기', 60),
        ('R-9004', 'E-9001', '연대노조', '외부감사', 'public_official', 'auditor', '제3기', 61),
        ('R-9005', 'M-9004', '선거관리위원회', '선거관리위원장', 'public_official', 'committee', '제3기', 70);
    `);

    // 2. Apply 0002 migration
    const applied = await migrateSqlite(conn.client, MIGRATIONS_DIR);
    assert.deepEqual(applied, ['0002_organ_governance.sql', '0003_counterpart_org_catalog.sql']);
    assert.equal(parseRoleScope('committee', 'other'), 'special_committee');

    const repos = new SqliteUnionRepositories(conn.db);
    const blobs = new LocalFileStorage(rawDir);
    const service = new MemberService(repos, blobs);

    const elecRole = await repos.people.findRoleById('R-9005');
    assert.equal(elecRole?.roleScope, 'special_committee');

    const opSeats = await repos.organs.listMemberships({ organCode: 'OP_COMMITTEE' });
    assert.equal(opSeats.length, 4);
    const opQuorum = summarizeOrganQuorum(opSeats);
    assert.deepEqual(opQuorum, { votingCount: 2, observerCount: 2, quorumRequired: 2 });
    assert.equal(opSeats.find((s) => s.personId === 'M-9003')?.seatType, 'observer');
    assert.equal(opSeats.find((s) => s.personId === 'E-9001')?.seatType, 'observer');

    const auditSeats = await repos.organs.listMemberships({ organCode: 'AUDIT_COMMITTEE' });
    assert.equal(auditSeats.length, 2);
    const electionSeats = await repos.organs.listMemberships({ organCode: 'ELECTION_COMMITTEE' });
    assert.equal(electionSeats.length, 1);

    // 3. Partial unique index blocks duplicate active seat for same person in same organ
    await assert.rejects(async () => {
      await repos.organs.upsertMembership({
        membershipId: 'OM-9999',
        organCode: 'OP_COMMITTEE',
        personId: 'M-9002',
        roleId: 'R-9002',
        seatType: 'voting',
        seatTitle: '중복좌석',
        termLabel: '제3기',
        validFrom: null,
        validTo: null,
        endedOn: null,
        endReason: '',
        sortOrder: 99,
        note: '',
      });
    });

    // 4. Payload has zero PII (displayName null by default) & valid HMAC signature
    const [units, bundle] = await Promise.all([
      repos.units.listAll(),
      repos.people.getDirectoryBundle(),
    ]);
    const payload = await buildOperatingCommitteeSyncPayload({ bundle, units });
    assert.equal(payload.seats.every((s) => s.displayName === null), true);
    assert.equal(payload.seats.find((s) => s.memberId === 'E-9001')?.unitCode, 'EXT');
    assert.equal(payload.seats.find((s) => s.memberId === 'M-9001')?.unitCode, 'BP');
    const rawBody = JSON.stringify(payload);
    const ts = '1700000000000';
    const sig = await signTimestampedSyncPayload('sync-secret-test', ts, rawBody);
    assert.equal(await verifyTimestampedSyncSignature('sync-secret-test', ts, rawBody, sig, 1700000005000), true);
    assert.equal(await verifyTimestampedSyncSignature('sync-secret-test', ts, rawBody, sig, 1700000600000), false);

    // 5. LocalSqliteCommitteeRosterTarget Split-Ownership Upsert preserves existing PIN & soft-deactivates legacy row
    const cConn = await openSqliteConnection(committeeDbPath, { journalMode: 'DELETE' });
    try {
      await cConn.client.executeMultiple(`
        CREATE TABLE committee_members (
          id TEXT PRIMARY KEY,
          role_title TEXT NOT NULL,
          unit_code TEXT NOT NULL,
          pin_hash TEXT NOT NULL,
          pin_salt TEXT NOT NULL,
          is_active INTEGER NOT NULL DEFAULT 1,
          sort_order INTEGER NOT NULL DEFAULT 100,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE app_settings (
          key TEXT PRIMARY KEY,
          value_json TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE audit_events (
          id TEXT PRIMARY KEY,
          agenda_id TEXT,
          actor_id TEXT,
          event_type TEXT NOT NULL,
          detail_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL
        );
        INSERT INTO committee_members (id, role_title, unit_code, pin_hash, pin_salt, is_active, sort_order, created_at, updated_at)
        VALUES ('mem_legacy', '구직책', '본부', 'legacy_hash', 'legacy_salt', 1, 1, '2026-01-01', '2026-01-01');
      `);
    } finally {
      cConn.close();
    }

    const target = new LocalSqliteCommitteeRosterTarget({
      dbPath: committeeDbPath,
      journalMode: 'DELETE',
    });
    const firstSync = await syncOperatingCommitteeRoster({
      repos,
      targets: [target],
      initialPin: '2468',
    });
    assert.equal(firstSync.results[0]?.created, 4);
    assert.equal(firstSync.results[0]?.deactivated, 1);

    // Mutate M-9001 PIN hash and re-sync after role title change -> PIN must be preserved
    const cConn2 = await openSqliteConnection(committeeDbPath, { journalMode: 'DELETE' });
    try {
      await cConn2.client.execute({
        sql: "UPDATE committee_members SET pin_hash = 'custom_pin_hash', pin_salt = 'custom_pin_salt' WHERE id = 'M-9001'",
        args: [],
      });
    } finally {
      cConn2.close();
    }

    await service.transferRole({
      roleId: 'R-9002',
      newTitle: '사무총장',
      date: '2026-12-20',
      reason: '직제개편',
    });
    const secondSync = await syncOperatingCommitteeRoster({ repos, targets: [target] });
    assert.equal(secondSync.results[0]?.created, 0);
    assert.equal(secondSync.results[0]?.updated, 4);

    const cConn3 = await openSqliteConnection(committeeDbPath, { journalMode: 'DELETE' });
    try {
      const m1 = await cConn3.client.execute(
        "SELECT pin_hash, pin_salt, is_admin, sync_source, failed_attempts, locked_until FROM committee_members WHERE id = 'M-9001'",
      );
      assert.equal(m1.rows[0]?.pin_hash, 'custom_pin_hash');
      assert.equal(m1.rows[0]?.pin_salt, 'custom_pin_salt');
      assert.equal(Number(m1.rows[0]?.is_admin), 1);
      assert.equal(m1.rows[0]?.sync_source, 'union_db');
      assert.equal(Number(m1.rows[0]?.failed_attempts), 0);
      assert.equal(m1.rows[0]?.locked_until, null);
      const m2 = await cConn3.client.execute("SELECT role_title, sync_source FROM committee_members WHERE id = 'M-9002'");
      assert.equal(m2.rows[0]?.role_title, '사무총장');
      assert.equal(m2.rows[0]?.sync_source, 'union_db');
      const leg = await cConn3.client.execute("SELECT is_active, sync_source FROM committee_members WHERE id = 'mem_legacy'");
      assert.equal(Number(leg.rows[0]?.is_active), 0);
      assert.equal(leg.rows[0]?.sync_source, 'manual');
    } finally {
      cConn3.close();
    }

    // 6. Withdrawing a member automatically closes their active organ seat
    await service.withdrawMember({ id: 'M-9002', date: '2026-12-21' });
    const seatsAfterWithdraw = await repos.organs.listMemberships({ personId: 'M-9002' });
    assert.equal(seatsAfterWithdraw[0]?.validTo, '2026-12');
    assert.equal(seatsAfterWithdraw[0]?.endReason, '탈퇴');
  } finally {
    conn.close();
    await fs
      .rm(tmpDir, { recursive: true, force: true })
      .catch((err: NodeJS.ErrnoException) => {
        if (err?.code !== 'EBUSY' && err?.code !== 'EPERM') throw err;
      });
  }
});
