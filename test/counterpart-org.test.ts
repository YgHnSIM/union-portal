import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildCounterpartOrgSyncPayload,
  computeCounterpartOrgSnapshotHash,
  createDefaultPols20260903Seed,
  diffCounterpartOrgRevisions,
  validateCounterpartOrgUnits,
  type CounterpartOrgUnit,
} from '../src/domain/counterpart-org.js';
import {
  signTimestampedSyncPayload,
  verifyTimestampedSyncSignature,
} from '../src/domain/sync-auth.js';
import { postSignedCommitteeJson } from '../src/services/committee-sync-http.js';
import {
  HttpCounterpartOrgSyncTarget,
  activateOrgRevision,
  compareOrgRevisions,
  createDraftOrgRevisionFromActive,
  ensureDefaultPolsOrgRevision,
  syncCounterpartOrgCatalog,
} from '../src/services/sync-org-catalog.js';
import { openSqliteConnection } from '../src/storage/sqlite/client.js';
import { LocalSqliteCounterpartOrgTarget } from '../src/storage/sqlite/committee-local-target.js';
import { migrateSqlite } from '../src/storage/sqlite/migrate.js';
import { SqliteUnionRepositories } from '../src/storage/sqlite/repositories.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS_DIR = path.join(REPO_ROOT, 'drizzle');

test('사측 조직도 도메인: 기본 시드 27노드(수신처 8·부서 18·이사회 1)·순환참조 차단을 검증한다', async () => {
  const seed = await createDefaultPols20260903Seed('2026-09-03T00:00:00.000Z');
  assert.equal(seed.revision.orgCode, 'POLS');
  assert.equal(seed.revision.status, 'active');
  assert.equal(seed.units.length, 27);
  assert.equal(seed.units.filter((u) => u.recipientRole === 'receiver').length, 8);
  assert.equal(seed.units.filter((u) => u.recipientRole === 'dept').length, 18);
  assert.equal(seed.units.filter((u) => u.recipientRole === 'none').length, 1);

  assert.throws(() =>
    validateCounterpartOrgUnits([
      {
        unitKey: 'a',
        parentKey: 'b',
        nodeKind: 'office',
        recipientRole: 'dept',
        groupLabel: 'g',
        orgName: 'A',
        headTitle: 'A장',
        shortLabel: 'A',
        shortNote: '',
        dutiesKeywords: '',
        address: '',
        isUnionCore: false,
        sortOrder: 1,
      },
      {
        unitKey: 'b',
        parentKey: 'a',
        nodeKind: 'office',
        recipientRole: 'dept',
        groupLabel: 'g',
        orgName: 'B',
        headTitle: 'B장',
        shortLabel: 'B',
        shortNote: '',
        dutiesKeywords: '',
        address: '',
        isUnionCore: false,
        sortOrder: 2,
      },
    ]),
  );

  const payload = await buildCounterpartOrgSyncPayload({
    revision: seed.revision,
    units: seed.units,
    syncedAt: '2026-12-23T00:00:00.000Z',
  });
  assert.equal(payload.snapshotHash, seed.revision.snapshotHash);
  assert.equal(payload.units.length, 27);
});

test('사측 조직도 DB 버전관리: 활성 유일성·초안 복제·Diff·승격·로컬 SQLite/원격 서명 동기화를 검증한다', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'union-org-catalog-'));
  const committeeDbPath = path.join(tmpDir, 'committee.db');
  const conn = await openSqliteConnection(':memory:');

  try {
    await migrateSqlite(conn.client, MIGRATIONS_DIR);
    const repos = new SqliteUnionRepositories(conn.db);

    // 1. Idempotent default seed
    const seed1 = await ensureDefaultPolsOrgRevision(repos, '2026-09-03T00:00:00.000Z');
    assert.equal(seed1.created, true);
    assert.equal(seed1.units.length, 27);
    const seed2 = await ensureDefaultPolsOrgRevision(repos, '2026-09-04T00:00:00.000Z');
    assert.equal(seed2.created, false);
    assert.equal(seed2.revision.revisionId, 'pols-2026-09-03');

    // 2. Partial unique index blocks two active revisions for same org_code
    await assert.rejects(async () => {
      await repos.counterpartOrg.saveRevisionWithUnits(
        {
          ...seed1.revision,
          revisionId: 'pols-duplicate-active',
          versionLabel: '중복 활성 테스트',
        },
        seed1.units.map((u) => ({ ...u, revisionId: 'pols-duplicate-active' })),
      );
    });

    // 3. Clone draft -> rename + add office + record transition -> diff -> activate
    const draft = await createDraftOrgRevisionFromActive(repos, {
      revisionId: 'pols-2027-01-01',
      versionLabel: '2027.01.01 개정',
      effectiveFrom: '2027-01-01',
      regulationRef: '업무규정(2027.1.1. 개정) [별표 1]',
      changeSummary: '노무법무실 명칭 변경 및 디지털안전실 신설',
      createdAt: '2026-12-23T00:00:00.000Z',
    });
    assert.equal(draft.revision.status, 'draft');

    const editedUnits: CounterpartOrgUnit[] = draft.units.map((u) =>
      u.unitKey === 'dept_ethics_labor'
        ? {
            ...u,
            orgName: '노사협력법무실',
            headTitle: '노사협력법무실장',
            dutiesKeywords: '단체교섭, 노사협의회, 법률자문',
          }
        : u,
    );
    editedUnits.push({
      revisionId: draft.revision.revisionId,
      unitKey: 'dept_digital_safety',
      parentKey: 'chair',
      nodeKind: 'direct_office',
      recipientRole: 'dept',
      groupLabel: '직속·감사',
      orgName: '디지털안전실',
      headTitle: '디지털안전실장',
      shortLabel: '디지털안전실',
      shortNote: '스마트안전',
      dutiesKeywords: '스마트 안전장비, 사고예방 데이터',
      address: '',
      isUnionCore: true,
      sortOrder: 140,
    });
    const newHash = await computeCounterpartOrgSnapshotHash({
      orgCode: draft.revision.orgCode,
      orgName: draft.revision.orgName,
      revisionId: draft.revision.revisionId,
      versionLabel: draft.revision.versionLabel,
      effectiveFrom: draft.revision.effectiveFrom,
      regulationRef: draft.revision.regulationRef,
      units: editedUnits,
    });
    await repos.counterpartOrg.saveRevisionWithUnits(
      { ...draft.revision, snapshotHash: newHash },
      editedUnits,
    );
    await repos.counterpartOrg.upsertTransition({
      transitionId: 'tr_2027_01',
      orgCode: 'POLS',
      fromRevisionId: seed1.revision.revisionId,
      fromUnitKey: 'dept_ethics_labor',
      toRevisionId: draft.revision.revisionId,
      toUnitKey: 'dept_ethics_labor',
      transitionType: 'renamed',
      note: '직제 개편 명칭 변경',
      createdAt: '2026-12-23T00:00:00.000Z',
    });

    const compared = await compareOrgRevisions(repos, seed1.revision.revisionId, draft.revision.revisionId);
    assert.equal(compared.diff.added.length, 1);
    assert.equal(compared.diff.renamed.length, 1);
    assert.equal(compared.diff.renamed[0]?.toOrgName, '노사협력법무실');
    assert.equal(diffCounterpartOrgRevisions(seed1.units, editedUnits).removed.length, 0);

    const transitions = await repos.counterpartOrg.listTransitions({ orgCode: 'POLS' });
    assert.equal(transitions.length, 1);

    const promoted = await activateOrgRevision(repos, draft.revision.revisionId, '2026-12-31');
    assert.equal(promoted.status, 'active');
    assert.equal(promoted.effectiveTo, null);

    const oldAfter = await repos.counterpartOrg.findRevisionById(seed1.revision.revisionId);
    assert.equal(oldAfter?.status, 'superseded');
    assert.equal(oldAfter?.effectiveTo, '2026-12-31');
    assert.notEqual(promoted.snapshotHash, oldAfter?.snapshotHash);

    // 4. Sync active revision to local SQLite committee.db + signed HTTP target
    const secret = 'test-org-sync-secret-123456';
    let capturedRaw = '';
    let capturedTs = '';
    let capturedSig = '';
    const httpTarget = new HttpCounterpartOrgSyncTarget({
      baseUrl: 'https://example.invalid',
      secret,
      fetchImpl: async (_url, init) => {
        capturedRaw = String(init?.body ?? '');
        const hdrs = new Headers(init?.headers);
        capturedTs = hdrs.get('X-Committee-Sync-Timestamp') ?? '';
        capturedSig = hdrs.get('X-Committee-Sync-Signature') ?? '';
        return new Response(
          JSON.stringify({
            ok: true,
            orgCode: 'POLS',
            revisionId: draft.revision.revisionId,
            versionLabel: draft.revision.versionLabel,
            snapshotHash: newHash,
            unitCount: editedUnits.length,
            syncedAt: '2026-12-23T00:00:00.000Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    const localTarget = new LocalSqliteCounterpartOrgTarget({
      dbPath: committeeDbPath,
      journalMode: 'DELETE',
    });
    const synced = await syncCounterpartOrgCatalog({
      repos,
      orgCode: 'POLS',
      targets: [localTarget, httpTarget],
      syncedAt: '2026-12-23T00:00:00.000Z',
    });
    assert.equal(synced.results.length, 2);
    assert.equal(synced.payload.revisionId, 'pols-2027-01-01');
    assert.equal(synced.payload.units.length, 28);
    assert.equal(await verifyTimestampedSyncSignature(secret, capturedTs, capturedRaw, capturedSig), true);

    // Verify committee.db app_settings + audit_events
    const cConn = await openSqliteConnection(committeeDbPath, { journalMode: 'DELETE' });
    try {
      const catRow = await cConn.client.execute(
        "SELECT value_json FROM app_settings WHERE key = 'counterpart_org_catalog'",
      );
      const parsedCat = JSON.parse(String(catRow.rows[0]?.value_json));
      assert.equal(parsedCat.revisionId, 'pols-2027-01-01');
      assert.equal(parsedCat.units.length, 28);

      const audRow = await cConn.client.execute(
        "SELECT event_type, detail_json FROM audit_events WHERE event_type = 'org_catalog_synced'",
      );
      assert.equal(audRow.rows.length, 1);
    } finally {
      cConn.close();
    }
  } finally {
    conn.close();
    await fs
      .rm(tmpDir, { recursive: true, force: true })
      .catch((err: NodeJS.ErrnoException) => {
        if (err?.code !== 'EBUSY' && err?.code !== 'EPERM') throw err;
      });
  }
});

test('sync-auth 서명 검증과 postSignedCommitteeJson HTTP 오류 처리를 검증한다', async () => {
  const secret = 'direct-sync-auth-secret';
  const ts = '1700000000000';
  const rawBody = JSON.stringify({ hello: 'world' });

  await assert.rejects(() => signTimestampedSyncPayload('   ', ts, rawBody));
  const sig = await signTimestampedSyncPayload(secret, ts, rawBody);
  assert.equal(await verifyTimestampedSyncSignature(secret, ts, rawBody, sig, 1700000001000), true);
  assert.equal(
    await verifyTimestampedSyncSignature(secret, ts, '{"hello":"tampered"}', sig, 1700000001000),
    false,
  );
  assert.equal(
    await verifyTimestampedSyncSignature(secret, ts, rawBody, sig, 1700000600000),
    false,
  );

  await assert.rejects(
    () =>
      postSignedCommitteeJson({
        endpointUrl: 'https://example.invalid/api/admin/sync',
        secret,
        payload: { ok: false },
        label: '원격 동기화 테스트',
        fetchImpl: async () =>
          new Response(JSON.stringify({ error: 'unauthorized' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
          }),
      }),
    /원격 동기화 테스트 실패 \(HTTP 401\): unauthorized/,
  );
});
