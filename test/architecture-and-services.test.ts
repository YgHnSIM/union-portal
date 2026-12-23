import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseArgs, flagOne } from '../src/cli/args.js';
import {
  summarizeAnnualCoa,
  validateLedgerRecords,
} from '../src/domain/accounting.js';
import type { ContentGraph } from '../src/domain/content-graph.js';
import type {
  KgEdge,
  KgNode,
  RawFileDescriptor,
  VaultDocRecord,
} from '../src/domain/decision-ontology.js';
import {
  classifyGovernanceRoles,
  DEFAULT_STATUTORY_ORGANS,
  formatRoleScopeLabel,
} from '../src/domain/organ-governance.js';
import { verifyContentPrivacy } from '../src/domain/privacy.js';
import {
  buildPublicProjectionSnapshot,
  isActiveUnionOfficialForPortal,
} from '../src/domain/public-projection.js';
import {
  buildSiteRouteManifest,
  getSitemapRoutes,
} from '../src/domain/site-routes.js';
import type { Account, DirectoryBundle, DocumentRecordV3, LedgerEntry, Unit } from '../src/domain/types.js';
import { runPrivacyAudit } from '../src/services/audit-privacy.js';
import {
  auditDecisionVaultAndGraph,
  distillWorkToMdVault,
} from '../src/services/decision-distill.js';
import { DecisionService } from '../src/services/decision-service.js';
import { syncDecisionGraph } from '../src/services/decision-sync.js';
import { exportDirectoryMarkdown } from '../src/services/export-markdown.js';
import { exportPublicProjection } from '../src/services/export-public.js';
import { MemberService } from '../src/services/member-service.js';
import { syncMasterConfig } from '../src/services/sync-config.js';
import { syncLedgerFromFile } from '../src/services/sync-ledger.js';
import { LocalFileStorage } from '../src/storage/blob-storage.js';
import { InMemoryContentSource } from '../src/storage/content-source.js';
import type {
  DecisionRepositories,
  WorkMdVault,
  WorkRawSource,
} from '../src/storage/decision-repositories.js';
import { openSqliteConnection } from '../src/storage/sqlite/client.js';
import { openDecisionDbConnection } from '../src/storage/sqlite/decision-repositories.js';
import { migrateSqlite } from '../src/storage/sqlite/migrate.js';
import { SqliteUnionRepositories } from '../src/storage/sqlite/repositories.js';
import { LocalWorkMdVault } from '../src/storage/work-md-vault.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS_DIR = path.join(REPO_ROOT, 'drizzle');
const DECISION_MIGRATIONS_DIR = path.join(REPO_ROOT, 'drizzle', 'decision');

async function copyDir(src: string, dest: string): Promise<void> {
  await fs.mkdir(dest, { recursive: true });
  for (const entry of await fs.readdir(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) await copyDir(s, d);
    else if (entry.isFile()) await fs.copyFile(s, d);
  }
}

test('아키텍처 경계: domain은 I/O·DB·상위 계층을 import하지 않고 services는 sqlite 구현체에 직접 결합하지 않는다', async () => {
  const domainDir = path.join(REPO_ROOT, 'src', 'domain');
  const domainFiles = (await fs.readdir(domainDir)).filter((f) => f.endsWith('.ts'));
  const forbiddenDomainImports = [
    /from\s+['"]node:fs/,
    /from\s+['"]node:child_process/,
    /from\s+['"]@libsql\/client/,
    /from\s+['"]drizzle-orm/,
    /from\s+['"]\.\.\/(?:storage|services|site|reports|pdf|cli)\//,
  ];
  for (const file of domainFiles) {
    const src = await fs.readFile(path.join(domainDir, file), 'utf8');
    for (const pat of forbiddenDomainImports) {
      assert.ok(
        !pat.test(src),
        `src/domain/${file} 에 금지된 의존성(${pat})이 포함되어 있습니다.`,
      );
    }
  }

  const servicesDir = path.join(REPO_ROOT, 'src', 'services');
  const serviceFiles = (await fs.readdir(servicesDir)).filter((f) => f.endsWith('.ts'));
  const forbiddenServiceImports = [
    /from\s+['"]@libsql\/client/,
    /from\s+['"]drizzle-orm/,
    /from\s+['"]\.\.\/storage\/sqlite\//,
  ];
  for (const file of serviceFiles) {
    const src = await fs.readFile(path.join(servicesDir, file), 'utf8');
    for (const pat of forbiddenServiceImports) {
      assert.ok(
        !pat.test(src),
        `src/services/${file} 에 금지된 저장소 구현체 의존성(${pat})이 포함되어 있습니다.`,
      );
    }
  }

  const decisionSyncSrc = await fs.readFile(
    path.join(REPO_ROOT, 'src', 'services', 'decision-sync.ts'),
    'utf8',
  );
  assert.ok(
    !/from\s+['"]node:fs/.test(decisionSyncSrc),
    'src/services/decision-sync.ts 는 node:fs 대신 ContentSource 포트를 사용해야 합니다.',
  );

  // Tracked root src/ and test/ must never import gitignored apps/committee or apps/decision
  const collectTsFiles = async (dir: string): Promise<string[]> => {
    const out: string[] = [];
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...(await collectTsFiles(full)));
      else if (entry.isFile() && entry.name.endsWith('.ts')) out.push(full);
    }
    return out;
  };
  const trackedTsFiles = [
    ...(await collectTsFiles(path.join(REPO_ROOT, 'src'))),
    ...(await collectTsFiles(path.join(REPO_ROOT, 'test'))),
  ];
  const forbiddenAppImport = /from\s+['"][^'"]*apps\/(?:committee|decision)\//;
  for (const file of trackedTsFiles) {
    const src = await fs.readFile(file, 'utf8');
    const rel = path.relative(REPO_ROOT, file).replace(/\\/g, '/');
    assert.ok(
      !forbiddenAppImport.test(src),
      `${rel} 는 .gitignore 대상인 apps/committee 또는 apps/decision 을 import할 수 없습니다.`,
    );
  }
});

test('InMemoryContentSource는 파일시스템 없이 buildSiteRouteManifest·getSitemapRoutes·syncDecisionGraph를 구동한다', async () => {
  const makeDoc = (
    id: string,
    route: string,
    visibility: 'public' | 'unlisted' | 'internal_only',
  ): DocumentRecordV3 => ({
    id,
    category: 'notice',
    route,
    title: `테스트 문서 ${id}`,
    summary: '요약',
    dates: {
      publishedOn: '2026-05-01',
      modifiedOn: '2026-05-01',
      reviewedOn: '2026-05-01',
    },
    workflow: { status: 'final', visibility },
    topicIds: ['working-conditions'],
    evidence: {
      count: 0,
      note: '',
      noteVisibility: 'public',
      sourceIds: [],
      complete: true,
    },
    relatedDocumentIds: [],
    displayOrder: 1,
    presentation: { print: {} },
  });

  const pubDoc = makeDoc('notice:pub-1', 'archive/notice/pub-1.html', 'public');
  const unlDoc = makeDoc('notice:unl-1', 'archive/notice/unl-1.html', 'unlisted');
  const intDoc = makeDoc('notice:int-1', 'archive/notice/int-1.html', 'internal_only');
  const docs = [pubDoc, unlDoc, intDoc];
  const graph: ContentGraph = {
    schemaVersion: 3,
    projectRoot: '/virtual',
    documents: docs,
    listedDocuments: [pubDoc],
    documentsById: new Map(docs.map((d) => [d.id, d])),
    topicsById: new Map(),
    sourcesById: new Map(),
    sourcePathsById: new Map(),
    momSourcesById: new Map(),
  };

  const bylawsRaw = [
    '---',
    'title: "테스트 규약"',
    'enactedOn: "2020-02-20"',
    'amendedOn: "2025-12-05"',
    '---',
    '# 규약',
    '## 제1장 총칙',
    '**제1조(명칭)** 이 조합은 테스트 조합이라 칭한다.',
  ].join('\n');

  const contentSource = new InMemoryContentSource({
    graph,
    documentSources: {
      [pubDoc.id]: {
        docId: pubDoc.id,
        content: '<p>본문</p>',
        format: 'html',
        relLabel: '_source/notice/pub-1.html',
      },
    },
    bylawsSuite: {
      bylawsRaw,
      bylawsLaw: {
        meta: {
          title: '법령비교',
          subtitle: '테스트',
          bylawsEnactedOn: '2020-02-20',
          bylawsAmendedOn: '2025-12-05',
          lawName: '노조법',
          lawEffectiveOn: '2026-03-10',
          lawMst: '1',
          decreeName: '시행령',
          decreeEffectiveOn: '2026-03-10',
          decreeMst: '2',
          verifiedOn: '2026-05-01',
          disclaimer: '',
        },
        amendment2026Highlights: [],
        mandatoryItems: [],
        comparisons: [],
        tftChecklist: [],
        chapterMapping: [],
      },
    },
    precedents: [
      {
        slug: 'sample-prec',
        filename: 'sample-prec.html',
        route: 'archive/precedents/sample-prec.html',
        relPath: '_source/precedents/sample-prec.html',
        html: '<!DOCTYPE html><html></html>',
      },
    ],
  });

  assert.equal(contentSource.readDocumentSource(pubDoc.id)?.content, '<p>본문</p>');
  assert.equal(contentSource.readDocumentSource(intDoc.id), null);

  const manifest = buildSiteRouteManifest({
    graph: contentSource.load(),
    studyGuides: contentSource.loadStudyGuides(),
    bylawsSuite: contentSource.loadBylawsSuite(),
    precedents: contentSource.loadStandalonePrecedents(),
    months: ['2026-05'],
    years: [2026],
  });
  const sitemapRoutes = getSitemapRoutes(manifest);

  assert.ok(sitemapRoutes.includes('archive/notice/pub-1.html'));
  assert.ok(sitemapRoutes.includes('union/bylaws.html'));
  assert.ok(sitemapRoutes.includes('accounting/reports/monthly/2026-05.html'));
  assert.ok(!sitemapRoutes.includes('archive/notice/unl-1.html'));
  assert.ok(!sitemapRoutes.includes('archive/notice/int-1.html'));
  assert.ok(!sitemapRoutes.includes('union/bylaws-law.html'));
  assert.ok(!sitemapRoutes.includes('archive/precedents/sample-prec.html'));

  const intContract = manifest.find((c) => c.route === intDoc.route);
  assert.equal(intContract?.mustNotExist, true);
  assert.equal(intContract?.forbidInPublicLinksJs, true);
  const lawContract = manifest.find((c) => c.route === 'union/bylaws-law.html');
  assert.equal(lawContract?.linkRestriction, 'all_public_pages');
  const precContract = manifest.find((c) => c.route === 'archive/precedents/sample-prec.html');
  assert.equal(precContract?.linkRestriction, 'index_only');
  assert.equal(precContract?.expectedRobots, 'noindex,follow');

  let capturedNodes: KgNode[] = [];
  const fakeVault: WorkMdVault = {
    rootDir: '/virtual-vault',
    listCases: async () => [],
    readCase: async () => null,
    writeCaseIfMissing: async () => false,
    saveCase: async () => {},
    upsertCaseAction: async () => {
      throw new Error('unused');
    },
    patchCaseActionStatus: async () => {
      throw new Error('unused');
    },
    addSuppressedEdge: async () => {
      throw new Error('unused');
    },
    removeSuppressedEdge: async () => {
      throw new Error('unused');
    },
    listDocs: async () => [],
    readDocByRelPath: async () => null,
    readDocById: async () => null,
    writeDoc: async () => 'written',
    updateDocFrontmatterByRelPath: async () => {
      throw new Error('unused');
    },
    readManifest: async () => null,
    writeManifest: async () => {},
  };
  const fakeDecisionRepos: DecisionRepositories = {
    replaceGraph: async ({ nodes }) => {
      capturedNodes = nodes;
    },
    listNodes: async () => capturedNodes,
    findNode: async () => null,
    listEdges: async () => [],
    searchChunks: async () => [],
    searchNodes: async () => [],
    listChunks: async () => [],
    listChunksByDoc: async () => [],
    getLatestSyncRun: async () => null,
  };

  const syncStats = await syncDecisionGraph({
    mdVault: fakeVault,
    decisionRepos: fakeDecisionRepos,
    contentSource,
    nowIso: '2026-05-01T00:00:00.000Z',
  });
  assert.ok(syncStats.nodesCount > 0);
  assert.ok(
    capturedNodes.some(
      (n) => n.kind === 'norm' && n.props.tier === 'union_bylaws' && n.label.includes('명칭'),
    ),
    'InMemoryContentSource.loadBylawsSuite()에서 읽은 규약 조항이 KG 노드로 적재되어야 합니다.',
  );
});

test('직책 공개 등급 가드, Blob 트랜잭션 보상 정리, 마스터 설정 동기화 및 문서-거래 연결 해제를 검증한다', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'union-arch-svc-'));
  const dbPath = path.join(tmpDir, 'union.db');
  const rawDir = path.join(tmpDir, '_raw');
  const conn = await openSqliteConnection(dbPath);

  try {
    await migrateSqlite(conn.client, MIGRATIONS_DIR);
    await copyDir(path.join(REPO_ROOT, 'config'), path.join(tmpDir, 'config'));

    const repos = new SqliteUnionRepositories(conn.db);
    const blobs = new LocalFileStorage(rawDir);
    const service = new MemberService(repos, blobs);

    // 1. Master config sync populates units & accounts on a fresh DB
    const cfgRes = await syncMasterConfig({ projectRoot: tmpDir, repos });
    assert.ok(cfgRes.unitsSynced >= 4);
    assert.ok(cfgRes.accountsSynced >= 40);

    // 2. Staff rotating role cannot be switched to public_official via setRoleDisclosure (service or repo)
    const joined = await service.joinMember({
      name: '홍길동',
      unit: 'AY',
      birth: '900101',
      date: '2026-01-10',
    });
    const rotatingRole = await service.appointRole({
      personId: joined.member.personId,
      title: '소통간사',
      roleScope: 'staff_rotating',
    });
    await assert.rejects(
      () => service.setRoleDisclosure(rotatingRole.roleId, 'public_official'),
      /ADR-0003/,
    );
    await assert.rejects(
      () => repos.people.setRoleDisclosure(rotatingRole.roleId, 'public_official'),
      /ADR-0003/,
    );
    await assert.rejects(
      () => repos.people.setRoleDisclosure('R-9999', 'masked'),
      /찾을 수 없습니다/,
    );

    // 3. Blob compensation deletes stored scan if DB transaction fails afterward
    const sampleDoc = path.join(tmpDir, 'withdraw-scan.jpg');
    await fs.writeFile(sampleDoc, Buffer.from('sensitive-scan'));
    const failingRepos: SqliteUnionRepositories = Object.create(repos);
    failingRepos.transaction = async (fn) => {
      return repos.transaction(async (txRepos) => {
        const proxyPeople = Object.create(txRepos.people);
        proxyPeople.addMemberDocument = async () => {
          throw new Error('forced document insert failure');
        };
        const proxyRepos = Object.create(txRepos);
        proxyRepos.people = proxyPeople;
        return fn(proxyRepos);
      });
    };
    const failingService = new MemberService(failingRepos, blobs);
    await assert.rejects(
      () =>
        failingService.withdrawMember({
          id: joined.member.personId,
          date: '2026-03-01',
          docs: [`탈퇴서=${sampleDoc}`],
        }),
      /forced document insert failure/,
    );
    const remainingBlobs = await blobs.list('applications');
    assert.equal(
      remainingBlobs.length,
      0,
      '트랜잭션 실패 시 업로드된 민감 첨부파일이 고아 파일로 남아서는 안 됩니다.',
    );

    // 4. Ledger sync + document link + unlink allows later deletion of unlinked tx
    const v1Path = path.join(tmpDir, 'ledger-v1.json');
    await fs.writeFile(
      v1Path,
      JSON.stringify([
        {
          tx_id: 'HQ-2026-901',
          unit: '본부',
          year: 2026,
          ym: '2026-01',
          date: '2026-01-10',
          gubun: '수입',
          gwan: '조합비수입',
          hang: '정기조합비',
          mok: '공무직 조합비',
          exp_type: '',
          fund: '일반회계',
          target: '조합원',
          attr_ym: '2026-01',
          inc: 100000,
          exp: 0,
          unit_bal: 100000,
          note: '',
          memo: '',
        },
        {
          tx_id: 'HQ-2026-902',
          unit: '본부',
          year: 2026,
          ym: '2026-01',
          date: '2026-01-15',
          gubun: '지출',
          gwan: '운영비',
          hang: '회의비',
          mok: '정기 운영위원회',
          exp_type: '식대',
          fund: '일반회계',
          target: '식당',
          attr_ym: '2026-01',
          inc: 0,
          exp: 20000,
          unit_bal: 80000,
          note: '1월 운영위',
          memo: '',
        },
      ]),
      'utf8',
    );
    await syncLedgerFromFile(repos, v1Path);
    await service.linkDocumentLedger({ docId: 'mom:202601', txId: 'HQ-2026-902' });
    const unlinked = await service.unlinkDocumentLedger({
      docId: 'mom:202601',
      txId: 'HQ-2026-902',
    });
    assert.equal(unlinked.removed, true);

    const v2Path = path.join(tmpDir, 'ledger-v2.json');
    await fs.writeFile(
      v2Path,
      JSON.stringify([
        {
          tx_id: 'HQ-2026-901',
          unit: '본부',
          year: 2026,
          ym: '2026-01',
          date: '2026-01-10',
          gubun: '수입',
          gwan: '조합비수입',
          hang: '정기조합비',
          mok: '공무직 조합비',
          exp_type: '',
          fund: '일반회계',
          target: '조합원',
          attr_ym: '2026-01',
          inc: 100000,
          exp: 0,
          unit_bal: 100000,
          note: '',
          memo: '',
        },
      ]),
      'utf8',
    );
    const sync2 = await syncLedgerFromFile(repos, v2Path);
    assert.equal(sync2.totalRecords, 1);
  } finally {
    conn.close();
    await fs.rm(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

test('runPrivacyAudit는 읽기 전용(.env 미생성)이며 해시 누락·HTML 블록·회계 확장 검증을 정확히 수행한다', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'union-audit-'));
  const dbPath = path.join(tmpDir, 'union.db');
  const rawDir = path.join(tmpDir, '_raw');
  const conn = await openSqliteConnection(dbPath);

  try {
    await migrateSqlite(conn.client, MIGRATIONS_DIR);
    await copyDir(path.join(REPO_ROOT, 'config'), path.join(tmpDir, 'config'));
    await copyDir(path.join(REPO_ROOT, '_source', 'schemas'), path.join(tmpDir, '_source', 'schemas'));
    await fs.writeFile(
      path.join(tmpDir, '_source', 'topics.json'),
      JSON.stringify({ topics: [{ id: 'op-committee', label: '운영위원회' }] }),
      'utf8',
    );
    await fs.writeFile(
      path.join(tmpDir, '_source', 'sources.json'),
      JSON.stringify({ sources: [] }),
      'utf8',
    );
    await fs.writeFile(
      path.join(tmpDir, '_source', 'catalog.json'),
      JSON.stringify({
        $schema: 'https://yghnsim.github.io/union-portal/schema/catalog.schema.json',
        schemaVersion: 3,
        documents: [],
      }),
      'utf8',
    );

    const repos = new SqliteUnionRepositories(conn.db);
    const blobs = new LocalFileStorage(rawDir);
    const service = new MemberService(repos, blobs);
    await syncMasterConfig({ projectRoot: tmpDir, repos });
    await service.joinMember({
      name: '홍길동',
      unit: 'AY',
      birth: '900101',
      date: '2026-01-10',
    });

    // Export public projection first (creates .env salt and hashes)
    await exportPublicProjection({ projectRoot: tmpDir, repos });

    // Remove .env and verify runPrivacyAudit does NOT recreate it
    const envPath = path.join(tmpDir, '.env');
    await fs.rm(envPath, { force: true });
    const prevEnvSalt = process.env.PRIVACY_HMAC_SALT;
    delete process.env.PRIVACY_HMAC_SALT;
    try {
      const noSaltAudit = await runPrivacyAudit({ projectRoot: tmpDir, repos });
      assert.ok(
        noSaltAudit.publicPrivacyErrors.some((e) => e.includes('PRIVACY_HMAC_SALT')),
      );
      await assert.rejects(() => fs.stat(envPath));
    } finally {
      if (prevEnvSalt !== undefined) process.env.PRIVACY_HMAC_SALT = prevEnvSalt;
    }

    // Add a new member without re-running exportPublicProjection -> missing hash detection
    process.env.PRIVACY_HMAC_SALT = 'fixed-audit-salt-for-unit-test';
    try {
      await exportPublicProjection({ projectRoot: tmpDir, repos });
      await service.joinMember({
        name: '김철수',
        unit: 'BP',
        birth: '910202',
        date: '2026-02-01',
      });
      const staleAudit = await runPrivacyAudit({ projectRoot: tmpDir, repos });
      assert.ok(
        staleAudit.publicPrivacyErrors.some((e) => e.includes('누락된 해시')),
      );
    } finally {
      delete process.env.PRIVACY_HMAC_SALT;
    }

    // HTML multiline <style> and <script> blocks should not trigger false positives and should preserve line numbers
    const testBundle: DirectoryBundle = {
      people: [
        {
          personId: 'M-9001',
          kind: 'member',
          name: '홍길동',
          phone: '',
          email: '',
          status: 'active',
          note: '',
        },
      ],
      members: [],
      externals: [],
      membershipEvents: [],
      memberDocuments: [],
      aliases: [],
      roles: [],
      stripTokens: { honorifics: [], modifiers: [], titles: [] },
      privacy: { forbiddenNames: ['홍길동'], targetMask: {}, exactNoteReplacements: {} },
      idToName: { 'M-9001': '홍길동' },
    };
    const htmlWithBlocks = [
      '<html>',
      '<head><style>',
      '/* 홍길동 스타일 주석 */',
      '</style></head>',
      '<body>',
      '<p>홍길동 노출</p>',
      '</body></html>',
    ].join('\n');
    const htmlFindings = verifyContentPrivacy(
      {
        format: 'html',
        content: htmlWithBlocks,
        policy: { mode: 'tiered_public_activity', refDate: '2026-05-01' },
      },
      { bundle: testBundle },
    );
    assert.equal(htmlFindings.length, 1);
    assert.equal(htmlFindings[0]!.line, 6);
  } finally {
    conn.close();
    await fs.rm(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

test('회계 확장 검증(중복 txId·음수·#DIV/0!·수식) 및 연간 COA 결산·CLI --flag=value 파서를 검증한다', () => {
  const accounts: Account[] = [
    {
      category: '수입',
      gwan: '조합비수입',
      hang: '정기조합비',
      mok: '공무직 조합비',
      description: '',
    },
    {
      category: '지출',
      gwan: '운영비',
      hang: '회의비',
      mok: '정기 운영위원회',
      description: '',
    },
  ];
  const badEntries: LedgerEntry[] = [
    {
      txId: 'HQ-2026-001',
      unitCode: 'HQ',
      unitName: '본부',
      year: 2026,
      ym: '2026-01',
      date: '2026-01-01',
      gubun: '수입',
      gwan: '조합비수입',
      hang: '정기조합비',
      mok: '공무직 조합비',
      expType: '',
      fund: '일반회계',
      target: '=SUM(A1:A2)',
      attrYm: '2026-01',
      inc: -100,
      exp: 0,
      unitBal: -100,
      note: '#DIV/0!',
      memo: '',
    },
    {
      txId: 'HQ-2026-001',
      unitCode: 'HQ',
      unitName: '본부',
      year: 2026,
      ym: '2026-01',
      date: '2026-01-02',
      gubun: '지출',
      gwan: '운영비',
      hang: '회의비',
      mok: '정기 운영위원회',
      expType: '식대',
      fund: '일반회계',
      target: '식당',
      attrYm: '2026-01',
      inc: 0,
      exp: 500,
      unitBal: -600,
      note: '',
      memo: '',
    },
  ];

  const val = validateLedgerRecords(badEntries, accounts);
  assert.ok(val.errors.some((e) => e.includes('Duplicate tx_id')));
  assert.ok(val.errors.some((e) => e.includes('Negative amount')));
  assert.ok(val.errors.some((e) => e.includes('Unresolved formula')));
  assert.ok(val.errors.some((e) => e.includes('#DIV/0!')));

  const clean2026: LedgerEntry[] = [
    {
      ...badEntries[0]!,
      target: '조합원',
      inc: 10000,
      unitBal: 10000,
      note: '',
    },
    {
      ...badEntries[1]!,
      txId: 'HQ-2026-002',
      exp: 4000,
      unitBal: 6000,
    },
  ];
  const annualCoa = summarizeAnnualCoa(clean2026, [], accounts);
  assert.equal(annualCoa.length, 2);
  assert.equal(annualCoa[0]!.pctText, '100.0%');
  assert.equal(annualCoa[1]!.currentAmount, 4000);

  const parsed = parseArgs([
    'member',
    'join',
    '--name=홍길동',
    '--doc=가입서=C:\\scan\\join.jpg',
    '--unit',
    'AY',
  ]);
  assert.deepEqual(parsed.positionals, ['member', 'join']);
  assert.equal(flagOne(parsed, 'name'), '홍길동');
  assert.equal(flagOne(parsed, 'doc'), '가입서=C:\\scan\\join.jpg');
  assert.equal(flagOne(parsed, 'unit'), 'AY');
});

test('exportDirectoryMarkdown은 외부감사(auditor)를 현 임기 임원 표에 소속 기관과 함께 포함하고 타노조 대표(external_rep)와 분리한다', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'union-md-officers-'));
  const dbPath = path.join(tmpDir, 'union.db');
  const rawDir = path.join(tmpDir, '_raw');
  const conn = await openSqliteConnection(dbPath);

  try {
    await migrateSqlite(conn.client, MIGRATIONS_DIR);
    await copyDir(path.join(REPO_ROOT, 'config'), path.join(tmpDir, 'config'));
    const repos = new SqliteUnionRepositories(conn.db);
    const blobs = new LocalFileStorage(rawDir);
    const service = new MemberService(repos, blobs);

    await syncMasterConfig({ projectRoot: tmpDir, repos });
    const ext = await service.addExternal({
      name: '이영희',
      org: '연대노조',
      category: '연대노조',
    });
    await service.appointRole({
      personId: ext.personId,
      title: '단장',
      org: '연대노조',
      roleScope: 'external_rep',
      sortOrder: 200,
    });
    await service.appointRole({
      personId: ext.personId,
      title: '외부감사',
      org: '연대노조',
      roleScope: 'auditor',
      termLabel: '제3기',
      sortOrder: 61,
    });

    await exportDirectoryMarkdown({ projectRoot: tmpDir, repos });
    const officersMd = await fs.readFile(
      path.join(tmpDir, 'directory', 'officers.md'),
      'utf8',
    );
    const [section1 = '', section4 = ''] = officersMd.split('## 4. 타노조');
    assert.match(section1, /현 임기 임원 `1명`/);
    assert.match(section1, /\*\*외부감사\*\* \| \*\*이영희\*\* \(`E-0001`\) \| 연대노조/);
    assert.match(section4, /이영희 \(`E-0001`\) \| 연대노조 \| 단장/);
    assert.ok(!section4.includes('외부감사'));
  } finally {
    conn.close();
    await fs.rm(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

test('classifyGovernanceRoles와 buildPublicProjectionSnapshot은 SQLite 없이 직책 분류·opCommitteeSeat·비식별 공개 투영을 수행한다', () => {
  const units: Unit[] = [
    {
      code: 'AY',
      name: '안양',
      officialName: '안양지부',
      shortName: '안물',
      fullName: '우체국물류지원단 물류노동조합 안양지부',
      status: 'active',
      openedOn: '2023-01',
      closedOn: null,
      ledgerSheet: '원장_안물',
      rawDir: '_raw/AY',
      note: '',
    },
  ];
  const bundle: DirectoryBundle = {
    people: [
      { personId: 'M-9001', kind: 'member', name: '홍길동', phone: '010-1234-5678', email: '', status: 'active', note: '' },
      { personId: 'M-9002', kind: 'member', name: '김철수', phone: '', email: '', status: 'active', note: '' },
      { personId: 'E-9001', kind: 'external', name: '이영희', phone: '', email: '', status: 'active', note: '' },
      { personId: 'E-9002', kind: 'external', name: '박민수', phone: '', email: '', status: 'active', note: '' },
    ],
    members: [
      {
        personId: 'M-9001',
        kind: 'member',
        name: '홍길동',
        phone: '010-1234-5678',
        email: '',
        status: 'active',
        note: '',
        unitCode: 'AY',
        birthDate: '900101',
        shift: '주간',
        employmentType: '공무직',
        firstJoinedOn: '2026-01-01',
        joinedOn: '2026-01-01',
        leftOn: '',
        memberWish: '',
        applicationDocKey: '',
      },
      {
        personId: 'M-9002',
        kind: 'member',
        name: '김철수',
        phone: '',
        email: '',
        status: 'active',
        note: '',
        unitCode: 'AY',
        birthDate: '910202',
        shift: '야간',
        employmentType: '기간제',
        firstJoinedOn: '2026-02-01',
        joinedOn: '2026-02-01',
        leftOn: '',
        memberWish: '',
        applicationDocKey: '',
      },
    ],
    externals: [
      { personId: 'E-9001', kind: 'external', name: '이영희', phone: '', email: '', status: 'active', note: '', org: '연대노조', category: '연대노조' },
      { personId: 'E-9002', kind: 'external', name: '박민수', phone: '', email: '', status: 'active', note: '', org: '회계법인', category: '외부전문가' },
    ],
    membershipEvents: [
      {
        eventId: 'EV-1',
        personId: 'M-9001',
        eventType: 'join',
        eventDate: '2026-01-10',
        fromUnit: null,
        toUnit: 'AY',
        reasonCategory: '',
        rejoinCategory: '',
        reason: '',
        docMdPath: '',
        refundTxId: null,
      },
    ],
    memberDocuments: [],
    aliases: [],
    roles: [
      {
        roleId: 'R-1',
        personId: 'M-9001',
        org: '본조',
        title: '위원장',
        publicDisclosure: 'public_official',
        validFrom: '2026-01-01',
        validTo: null,
        isPrimary: true,
        roleScope: 'executive',
        sortOrder: 1,
      },
      {
        roleId: 'R-2',
        personId: 'M-9002',
        org: '본조',
        title: '소통간사',
        publicDisclosure: 'masked',
        validFrom: '2026-01-01',
        validTo: null,
        isPrimary: false,
        roleScope: 'staff_rotating',
        sortOrder: 20,
      },
      {
        roleId: 'R-3',
        personId: 'M-9002',
        org: '본조',
        title: '기타위원',
        publicDisclosure: 'public_official',
        validFrom: '2026-01-01',
        validTo: null,
        isPrimary: false,
        roleScope: 'other',
        sortOrder: 30,
      },
      {
        roleId: 'R-4',
        personId: 'M-9001',
        org: '본조',
        title: '전임지부장',
        publicDisclosure: 'public_official',
        validFrom: '2024-01-01',
        validTo: '2025-12-31',
        isPrimary: false,
        roleScope: 'branch_head',
        sortOrder: 40,
      },
      {
        roleId: 'R-5',
        personId: 'E-9001',
        org: '연대노조',
        title: '단장',
        publicDisclosure: 'public_official',
        validFrom: '2026-01-01',
        validTo: null,
        isPrimary: true,
        roleScope: 'external_rep',
        sortOrder: 200,
      },
      {
        roleId: 'R-6',
        personId: 'E-9002',
        org: '회계법인',
        title: '외부감사',
        publicDisclosure: 'public_official',
        validFrom: '2026-01-01',
        validTo: null,
        isPrimary: true,
        roleScope: 'auditor',
        sortOrder: 60,
      },
    ],
    stripTokens: { honorifics: [], modifiers: [], titles: [] },
    privacy: { forbiddenNames: ['홍길동', '김철수', '이영희', '박민수'], targetMask: {}, exactNoteReplacements: {} },
    idToName: { 'M-9001': '홍길동', 'M-9002': '김철수', 'E-9001': '이영희', 'E-9002': '박민수' },
    organs: DEFAULT_STATUTORY_ORGANS,
    organMemberships: [
      {
        membershipId: 'OM-1',
        organCode: 'OP_COMMITTEE',
        personId: 'M-9001',
        roleId: 'R-1',
        seatType: 'chair',
        seatTitle: '위원장',
        termLabel: '제3기',
        validFrom: '2026-01-01',
        validTo: null,
        endedOn: null,
        endReason: '',
        sortOrder: 1,
        note: '',
      },
      {
        membershipId: 'OM-2',
        organCode: 'OP_COMMITTEE',
        personId: 'M-9002',
        roleId: 'R-2',
        seatType: 'observer',
        seatTitle: '소통간사',
        termLabel: '제3기',
        validFrom: '2026-01-01',
        validTo: null,
        endedOn: null,
        endReason: '',
        sortOrder: 2,
        note: '',
      },
    ],
  };

  const classified = classifyGovernanceRoles(bundle);
  assert.deepEqual(
    classified.activeOfficers.map((r) => r.roleId),
    ['R-1', 'R-6'],
  );
  assert.deepEqual(
    classified.rotatingStaff.map((r) => r.roleId),
    ['R-2'],
  );
  assert.deepEqual(
    classified.historicalUnionRoles.map((r) => r.roleId),
    ['R-4'],
  );
  assert.deepEqual(
    classified.externalRoles.map((r) => r.roleId),
    ['R-5'],
  );
  assert.equal(formatRoleScopeLabel('auditor'), '감사');
  assert.equal(formatRoleScopeLabel(undefined, '임원'), '임원');

  const ledgerEntries: LedgerEntry[] = [
    {
      txId: 'AY-2026-001',
      unitCode: 'AY',
      unitName: '안물',
      year: 2026,
      ym: '2026-05',
      date: '2026-05-01',
      gubun: '지출',
      gwan: '조합원복지·연대비',
      hang: '경조',
      mok: '경조사',
      expType: '계좌이체',
      fund: '일반회계',
      target: '홍길동',
      attrYm: '2026-05',
      inc: 0,
      exp: 50000,
      unitBal: -50000,
      note: '홍길동 경조 지원',
      memo: '',
    },
  ];

  const snapshot = buildPublicProjectionSnapshot({
    units,
    bundle,
    ledgerEntries,
    docLinks: [{ docId: 'mom:202605', txId: 'AY-2026-001', relationNote: '승인', createdAt: '2026-05-01' }],
    salt: 'pure-projection-test-salt',
    nowIso: '2026-05-10T12:00:00.000Z',
  });

  assert.equal(snapshot.ledger.meta.syncedAt, '2026-05-10T12:00:00');
  assert.ok(!snapshot.ledger.records[0]!.target.includes('홍길동'));
  assert.ok(!snapshot.ledger.records[0]!.note.includes('홍길동'));
  assert.equal(snapshot.orgSummary.totalActive, 2);
  assert.deepEqual(snapshot.orgSummary.units[0]!.byEmployment, { 공무직: 1, 기간제: 1 });
  assert.deepEqual(snapshot.orgSummary.monthlyFlows, [
    { ym: '2026-01', joins: 1, rejoins: 0, withdraws: 0, transfers: 0 },
  ]);

  const byRoleId = new Map(snapshot.officials.officials.map((o) => [o.roleId, o]));
  assert.equal(byRoleId.get('R-1')?.opCommitteeSeat, 'chair');
  assert.equal(byRoleId.get('R-3')?.opCommitteeSeat, null, 'other 스코프는 opCommitteeSeat를 노출하지 않아야 합니다.');
  assert.equal(byRoleId.get('R-5')?.opCommitteeSeat, null);
  assert.equal(byRoleId.get('R-2'), undefined);

  const opOrgan = snapshot.officials.organs?.find((o) => o.code === 'OP_COMMITTEE');
  assert.deepEqual(opOrgan, {
    code: 'OP_COMMITTEE',
    name: '운영위원회',
    votingCount: 1,
    observerCount: 1,
    quorumRequired: 1,
  });

  assert.equal(isActiveUnionOfficialForPortal(byRoleId.get('R-1')!, '2026-05'), true);
  assert.equal(isActiveUnionOfficialForPortal(byRoleId.get('R-6')!, '2026-05'), true);
  assert.equal(isActiveUnionOfficialForPortal(byRoleId.get('R-3')!, '2026-05'), false);
  assert.equal(isActiveUnionOfficialForPortal(byRoleId.get('R-4')!, '2026-05'), false);
  assert.equal(isActiveUnionOfficialForPortal(byRoleId.get('R-4')!, '2025-12'), true);
  assert.equal(isActiveUnionOfficialForPortal(byRoleId.get('R-5')!, '2026-05'), false);
  assert.ok(snapshot.privacyHashes.hashes.length > 0);
});

test('Slice 2: SQLite v2 마이그레이션·LocalWorkMdVault 보존·distill sha256 승계·2단계 감사', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'union-slice2-vault-'));
  const vaultDir = path.join(tmpDir, 'work-md');
  const dbPath = path.join(tmpDir, 'data', 'local', 'decision.db');
  const decConn = await openDecisionDbConnection(dbPath, DECISION_MIGRATIONS_DIR);

  try {
    // 1. SQLite 0001_decision_kg_v2.sql migration + stats persistence
    await decConn.repos.replaceGraph({
      nodes: [],
      edges: [],
      chunks: [],
      stats: {
        syncedAt: '2026-12-23T10:00:00.000Z',
        docsCount: 4,
        casesCount: 2,
        nodesCount: 10,
        edgesCount: 12,
        chunksCount: 5,
        portalLinked: 1,
        financeLinked: 2,
        undatedDocsCount: 3,
        archiveEdgesCount: 6,
        conflictsCount: 1,
      },
    });
    const latest = await decConn.repos.getLatestSyncRun();
    assert.deepEqual(latest, {
      syncedAt: '2026-12-23T10:00:00.000Z',
      docsCount: 4,
      casesCount: 2,
      nodesCount: 10,
      edgesCount: 12,
      chunksCount: 5,
      portalLinked: 1,
      financeLinked: 2,
      undatedDocsCount: 3,
      archiveEdgesCount: 6,
      conflictsCount: 1,
    });

    // 2. LocalWorkMdVault: writeDoc(force:true) confirmed date preservation,
    //    patchCaseActionStatus, removeSuppressedEdge, updateDocFrontmatterByRelPath
    const mdVault = new LocalWorkMdVault(vaultDir);
    await mdVault.writeCaseIfMissing({
      relPath: '_cases/임금교섭.md',
      frontmatter: {
        id: 'case:임금교섭',
        title: '임금교섭',
        status: 'active',
        forum: '노사교섭',
        caseNumbers: [],
        topicIds: ['wages'],
        summary: '요약',
        openedOn: '2026-10-01',
        updatedOn: '2026-10-01',
        actions: [
          {
            actionId: 'act:1',
            title: '초기 조치',
            status: 'in_progress',
            clockKind: 'reply_wait',
            dueDate: '2026-12-30',
            baseDate: '2026-12-10',
            relatedDocId: 'doc:임금교섭:s1',
            ownerRole: '사무국장',
            note: '기존 메모',
          },
        ],
        suppressedEdgeIds: ['e:sup:1', 'e:sup:2'],
        manualLinks: [],
      },
      body: '# 임금교섭\n',
    });

    const patched = await mdVault.patchCaseActionStatus(
      'case:임금교섭',
      'act:1',
      'completed',
      '2026-12-23T11:00:00.000Z',
    );
    assert.equal(patched.frontmatter.actions[0]!.status, 'completed');
    assert.equal(patched.frontmatter.actions[0]!.updatedAt, '2026-12-23T11:00:00.000Z');
    assert.equal(patched.frontmatter.actions[0]!.ownerRole, '사무국장');
    assert.equal(patched.frontmatter.actions[0]!.baseDate, '2026-12-10');
    assert.equal(patched.frontmatter.actions[0]!.relatedDocId, 'doc:임금교섭:s1');
    assert.equal(patched.frontmatter.actions[0]!.title, '초기 조치');
    assert.equal(patched.frontmatter.actions[0]!.note, '기존 메모');
    await assert.rejects(
      () => mdVault.patchCaseActionStatus('case:임금교섭', 'act:missing', 'open', '2026-12-23T11:00:00.000Z'),
      /찾을 수 없습니다/,
    );

    const unsuppressed = await mdVault.removeSuppressedEdge('case:임금교섭', 'e:sup:1');
    assert.deepEqual(unsuppressed.frontmatter.suppressedEdgeIds, ['e:sup:2']);
    const unsuppressedAgain = await mdVault.removeSuppressedEdge('case:임금교섭', 'e:sup:1');
    assert.deepEqual(unsuppressedAgain.frontmatter.suppressedEdgeIds, ['e:sup:2']);

    const confirmedDoc: VaultDocRecord = {
      relPath: 'docs/사안/임금교섭/confirmed.md',
      frontmatter: {
        id: 'doc:임금교섭:confirmed',
        title: '확정 문서',
        vaultAxis: '사안',
        sourceFolder: '임금교섭',
        caseIds: ['case:임금교섭'],
        topicIds: [],
        docRole: 'official_sent',
        issuedOn: '2026-11-05',
        datePrecision: 'exact_day',
        dateStatus: 'confirmed',
        caseNumbers: [],
        repliesTo: [],
        citesNorms: [],
        citesPrecedents: [],
        extractMethod: 'paired_md',
        reviewStatus: 'auto',
        summary: '요약',
        rawArtifacts: [],
        distilledAt: '2026-11-05T00:00:00Z',
      },
      body: '구 본문',
    };
    assert.equal(await mdVault.writeDoc(confirmedDoc), 'written');
    assert.equal(
      await mdVault.writeDoc(
        {
          ...confirmedDoc,
          frontmatter: {
            ...confirmedDoc.frontmatter,
            issuedOn: null,
            datePrecision: 'undated',
            dateStatus: 'inferred',
          },
          body: '신 본문',
        },
        { force: true },
      ),
      'written',
    );
    const afterForce = await mdVault.readDocByRelPath(confirmedDoc.relPath);
    assert.equal(afterForce?.frontmatter.issuedOn, '2026-11-05');
    assert.equal(afterForce?.frontmatter.datePrecision, 'exact_day');
    assert.equal(afterForce?.frontmatter.dateStatus, 'confirmed');
    assert.equal(afterForce?.body, '신 본문\n');

    const curatedDoc: VaultDocRecord = {
      ...confirmedDoc,
      relPath: 'docs/사안/임금교섭/curated.md',
      frontmatter: {
        ...confirmedDoc.frontmatter,
        id: 'doc:임금교섭:curated',
        reviewStatus: 'curated',
        issuedOn: null,
        datePrecision: 'undated',
        dateStatus: 'inferred',
      },
      body: '수기 교정 본문',
    };
    await mdVault.writeDoc(curatedDoc);
    await assert.rejects(
      () =>
        mdVault.updateDocFrontmatterByRelPath(curatedDoc.relPath, (fm) => ({
          ...fm,
          issuedOn: '2026-05-15',
          datePrecision: 'month_only',
          dateStatus: 'confirmed',
        })),
      /month_only/,
    );
    const unchangedCurated = await mdVault.readDocByRelPath(curatedDoc.relPath);
    assert.equal(unchangedCurated?.frontmatter.issuedOn, null);

    const updatedCurated = await mdVault.updateDocFrontmatterByRelPath(curatedDoc.relPath, (fm) => ({
      ...fm,
      issuedOn: '2026-05-01',
      datePrecision: 'month_only',
      dateStatus: 'confirmed',
    }));
    assert.equal(updatedCurated.frontmatter.issuedOn, '2026-05-01');
    assert.equal(updatedCurated.frontmatter.dateStatus, 'confirmed');
    assert.equal(updatedCurated.body, '수기 교정 본문\n');

    // 3. distillWorkToMdVault: custom case dossier + Scenario A (doc_id) + Scenario B (sha256 rename) + duplicate sha256 warning
    const distillVault = new LocalWorkMdVault(path.join(tmpDir, 'distill-vault'));
    await distillVault.writeCaseIfMissing({
      relPath: '_cases/신규2027.md',
      frontmatter: {
        id: 'case:신규2027',
        title: '신규 2027 사안',
        status: 'preparing',
        forum: '노사교섭',
        caseNumbers: [],
        topicIds: ['wages'],
        summary: '커스텀 사안',
        openedOn: '2027-01-01',
        updatedOn: '2027-01-01',
        actions: [],
        suppressedEdgeIds: [],
        manualLinks: [],
        keywords: ['신규2027키워드'],
        defaultAgendaYear: '2028',
      },
      body: '# 신규 2027 사안\n',
    });

    const shaOf = (text: string): string => crypto.createHash('sha256').update(text, 'utf8').digest('hex');
    const mkRawSource = (files: Array<{ relPath: string; body: string }>): WorkRawSource => {
      const byPath = new Map(files.map((f) => [f.relPath, f.body]));
      const descriptors: RawFileDescriptor[] = files.map((f) => ({
        relPath: f.relPath,
        ext: path.extname(f.relPath).toLowerCase(),
        sha256: shaOf(f.body),
        sizeBytes: Buffer.byteLength(f.body, 'utf8'),
        mtimeIso: '2026-12-20T00:00:00.000Z',
      }));
      return {
        rootDir: path.join(tmpDir, 'raw'),
        listFiles: async () => descriptors,
        extractContent: async (f) => ({
          text: byPath.get(f.relPath) ?? '',
          extractMethod: 'standalone_md',
          needsReview: false,
        }),
      };
    };

    const rawV1 = mkRawSource([
      { relPath: '임금교섭/문서A.md', body: '# 문서A\n초기 본문 내용입니다.' },
      { relPath: '임금교섭/문서B_구명.md', body: '# 문서B\n파일명만 바뀔 동일 내용입니다.' },
      { relPath: '신규2027/안건.md', body: '# 신규2027키워드\n커스텀 사안 폴더 문서입니다.' },
    ]);
    const res1 = await distillWorkToMdVault({ rawSource: rawV1, mdVault: distillVault, nowIso: '2026-12-20T00:00:00.000Z' });
    assert.equal(res1.docsWritten, 3);
    const docsV1 = await distillVault.listDocs();
    const docA = docsV1.find((d) => d.frontmatter.title === '문서A')!;
    const docB = docsV1.find((d) => d.frontmatter.title === '문서B')!;
    const customDoc = docsV1.find((d) => d.frontmatter.sourceFolder === '신규2027')!;
    assert.equal(customDoc.frontmatter.vaultAxis, '사안');
    assert.ok(customDoc.frontmatter.caseIds.includes('case:신규2027'));

    // Confirm dates on 문서A and 문서B
    await distillVault.updateDocFrontmatterByRelPath(docA.relPath, (fm) => ({
      ...fm,
      issuedOn: '2026-10-12',
      datePrecision: 'exact_day',
      dateStatus: 'confirmed',
    }));
    await distillVault.updateDocFrontmatterByRelPath(docB.relPath, (fm) => ({
      ...fm,
      issuedOn: '2026-10-18',
      datePrecision: 'exact_day',
      dateStatus: 'confirmed',
    }));

    // Scenario A: 문서A body edited, same filename. Scenario B: 문서B renamed, same body/sha256.
    const rawV2 = mkRawSource([
      { relPath: '임금교섭/문서A.md', body: '# 문서A\n수정된 최신 본문 내용입니다.' },
      { relPath: '임금교섭/문서B_신명.md', body: '# 문서B\n파일명만 바뀔 동일 내용입니다.' },
      { relPath: '신규2027/안건.md', body: '# 신규2027키워드\n커스텀 사안 폴더 문서입니다.' },
    ]);
    const res2 = await distillWorkToMdVault({
      rawSource: rawV2,
      mdVault: distillVault,
      force: true,
      nowIso: '2026-12-21T00:00:00.000Z',
    });
    assert.equal(res2.inheritedConfirmedDates, 2);
    assert.deepEqual(res2.renamedOrphanMdFiles, [docB.relPath]);

    const docsV2 = await distillVault.listDocs();
    const docAAfter = docsV2.find((d) => d.relPath === docA.relPath)!;
    assert.equal(docAAfter.frontmatter.issuedOn, '2026-10-12');
    assert.equal(docAAfter.frontmatter.dateStatus, 'confirmed');
    assert.ok(docAAfter.body.includes('수정된 최신 본문'));

    const docBNew = docsV2.find((d) => d.relPath !== docB.relPath && d.frontmatter.title === '문서B')!;
    assert.equal(docBNew.frontmatter.issuedOn, '2026-10-18');
    assert.equal(docBNew.frontmatter.dateStatus, 'confirmed');

    const fullAudit = await auditDecisionVaultAndGraph({
      rawSource: rawV2,
      mdVault: distillVault,
      contentSource: new InMemoryContentSource({
        graph: {
          schemaVersion: 3,
          projectRoot: tmpDir,
          documents: [],
          listedDocuments: [],
          documentsById: new Map(),
          topicsById: new Map(),
          sourcesById: new Map(),
          sourcePathsById: new Map(),
          momSourcesById: new Map(),
        },
      }),
      nowIso: '2026-12-21T00:00:00.000Z',
    });
    assert.equal(fullAudit.hasFatalViolations, false);
    assert.deepEqual(fullAudit.semanticAudit.renamedOrphanMdFiles, [docB.relPath]);

    // Duplicate sha256 confirmed docs -> ambiguousSha256Warnings (no auto-inherit)
    const dupContent = '# 중복문서\n동일 해시 본문입니다.';
    const rawDup = mkRawSource([
      { relPath: '임금교섭/중복신규.md', body: dupContent },
    ]);
    // Both docB (old) and docBNew (new) already share 문서B sha256 and are confirmed!
    const rawDupB = mkRawSource([
      { relPath: '임금교섭/문서B_제3명.md', body: '# 문서B\n파일명만 바뀔 동일 내용입니다.' },
    ]);
    const resDup = await distillWorkToMdVault({
      rawSource: rawDupB,
      mdVault: distillVault,
      force: true,
      nowIso: '2026-12-22T00:00:00.000Z',
    });
    assert.equal(resDup.ambiguousSha256Warnings.length, 1);
    assert.equal(resDup.ambiguousSha256Warnings[0]!.candidateDocIds.length, 2);
    const docsAfterDup = await distillVault.listDocs();
    const docBThird = docsAfterDup.find((d) => d.frontmatter.rawArtifacts.some((a) => a.path === '임금교섭/문서B_제3명.md'))!;
    assert.equal(docBThird.frontmatter.issuedOn, null);
    assert.equal(docBThird.frontmatter.dateStatus, 'inferred');
    void rawDup;
  } finally {
    decConn.close();
    await fs.rm(tmpDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
  }
});

test('Slice 2: DecisionService NTFS 락·재진입·listUndatedDocs 비식별·setDocDates 원자성·억제/복원·푸시 상태', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'union-slice2-svc-'));
  const vaultDir = path.join(tmpDir, 'external-vault');
  const dbPath = path.join(tmpDir, 'data', 'local', 'decision.db');
  const lockPath = path.join(tmpDir, 'data', 'local', '.decision-write.lock');
  const decConn = await openDecisionDbConnection(dbPath, DECISION_MIGRATIONS_DIR);

  try {
    const mdVault = new LocalWorkMdVault(vaultDir);
    await mdVault.writeCaseIfMissing({
      relPath: '_cases/임금교섭.md',
      frontmatter: {
        id: 'case:임금교섭',
        title: '임금교섭',
        status: 'active',
        forum: '노사교섭',
        caseNumbers: [],
        topicIds: ['wages'],
        summary: '요약',
        openedOn: '2026-10-01',
        updatedOn: '2026-10-01',
        actions: [],
        suppressedEdgeIds: [],
        manualLinks: [],
      },
      body: '# 임금교섭\n',
    });

    const mkDoc = (id: string, relPath: string, title: string, body: string, dateStatus: 'inferred' | 'confirmed_undated' = 'inferred'): VaultDocRecord => ({
      relPath,
      frontmatter: {
        id,
        title,
        vaultAxis: '사안',
        sourceFolder: '임금교섭',
        caseIds: ['case:임금교섭'],
        topicIds: [],
        docRole: 'official_sent',
        issuedOn: null,
        datePrecision: 'undated',
        dateStatus,
        dateCandidates: [
          {
            date: '2026-11-15',
            precision: 'exact_day',
            source: 'body_heading',
            snippet: '작성일 홍길동 010-1234-5678',
          },
        ],
        caseNumbers: [],
        repliesTo: [],
        citesNorms: ['근로기준법 제49조'],
        citesPrecedents: [],
        extractMethod: 'paired_md',
        reviewStatus: 'auto',
        summary: `${title} 요약`,
        rawArtifacts: [],
        distilledAt: '2026-12-01T00:00:00Z',
      },
      body,
    });
    await mdVault.writeDoc(mkDoc('doc:임금교섭:u1', 'docs/사안/임금교섭/u1.md', '홍길동 미확인 공문', '본문 연락처 010-1234-5678 홍길동'));
    await mdVault.writeDoc(mkDoc('doc:임금교섭:u2', 'docs/사안/임금교섭/u2.md', '두번째 미확인 공문', '두번째 본문'));
    await mdVault.writeDoc(mkDoc('doc:임금교섭:cu', 'docs/사안/임금교섭/cu.md', '상시 참고문서', '날짜없음 확정', 'confirmed_undated'));

    const contentSource = new InMemoryContentSource({
      graph: {
        schemaVersion: 3,
        projectRoot: tmpDir,
        documents: [],
        listedDocuments: [],
        documentsById: new Map(),
        topicsById: new Map(),
        sourcesById: new Map(),
        sourcePathsById: new Map(),
        momSourcesById: new Map(),
      },
    });

    const service = new DecisionService({
      projectRoot: tmpDir,
      decisionRepos: decConn.repos,
      mdVault,
      contentSource,
      unionRepos: {
        units: { listAll: async () => [] } as never,
        organs: { listOrgans: async () => [], listMemberships: async () => [] } as never,
        ledger: { listEntries: async () => [] } as never,
        links: { listAll: async () => [] } as never,
        people: {
          getDirectoryBundle: async () =>
            ({
              members: [
                { id: 'M-9001', name: '홍길동', phone: '010-1234-5678', email: 'hong@example.test', unitId: 'HQ', status: 'active' },
              ],
              externals: [],
              aliases: [],
            }) as unknown as DirectoryBundle,
        },
      },
      lockTimeoutMs: 2_000,
    });

    // 1. Stale dead-PID lock at data/local/.decision-write.lock is reclaimed; lock never touches vaultDir
    await fs.mkdir(path.dirname(lockPath), { recursive: true });
    await fs.writeFile(lockPath, JSON.stringify({ pid: 999999, acquiredAt: '2020-01-01T00:00:00.000Z' }), 'utf8');
    await service.sync();
    await assert.rejects(() => fs.access(lockPath));
    await assert.rejects(() => fs.access(path.join(vaultDir, '.decision-write.lock')));

    // 2. Cloud push state before/after cloud-push-state.json
    const stateBefore = await service.getCloudPushState();
    assert.equal(stateBefore.hasUnpushedChanges, true);
    assert.equal(stateBefore.lastPushedAt, null);
    await fs.writeFile(
      path.join(tmpDir, 'data', 'local', 'cloud-push-state.json'),
      JSON.stringify({ lastPushedAt: '2099-01-01T00:00:00.000Z', lastPushedSyncRunId: '1' }),
      'utf8',
    );
    const stateAfter = await service.getCloudPushState();
    assert.equal(stateAfter.hasUnpushedChanges, false);

    // 3. listUndatedDocs excludes confirmed_undated & scrubs synthetic PII
    const undated = await service.listUndatedDocs({ redactPii: true });
    assert.deepEqual(undated.map((u) => u.docId), ['doc:임금교섭:u1', 'doc:임금교섭:u2']);
    const u1Json = JSON.stringify(undated[0]);
    assert.ok(!u1Json.includes('홍길동'));
    assert.ok(!u1Json.includes('010-1234-5678'));

    // 4. setDocDates validations & all-or-nothing atomicity
    await assert.rejects(
      () =>
        service.setDocDates([
          {
            docId: 'doc:임금교섭:u1',
            issuedOn: '2026-11-15',
            datePrecision: 'exact_day',
            dateStatus: 'confirmed',
            candidateSource: 'raw_mtime_ref_only',
          },
        ]),
      /raw_mtime_ref_only/,
    );
    await assert.rejects(
      () =>
        service.setDocDates(
          Array.from({ length: 51 }, (_, i) => ({
            docId: `doc:임금교섭:x${i}`,
            issuedOn: '2026-11-15',
            datePrecision: 'exact_day' as const,
            dateStatus: 'confirmed' as const,
          })),
        ),
      /50건/,
    );
    await assert.rejects(
      () =>
        service.setDocDates([
          { docId: 'doc:임금교섭:u1', issuedOn: '2026-11-15', datePrecision: 'exact_day', dateStatus: 'confirmed' },
          { docId: 'doc:임금교섭:u2', issuedOn: '2026-11-15', datePrecision: 'month_only', dateStatus: 'confirmed' },
        ]),
      /사전 검증 실패/,
    );
    assert.equal((await mdVault.readDocByRelPath('docs/사안/임금교섭/u1.md'))?.frontmatter.issuedOn, null);

    // Valid batch succeeds with single sync (re-entrant lock does not deadlock)
    const setRes = await service.setDocDates([
      { docId: 'doc:임금교섭:u1', issuedOn: '2026-11-15', datePrecision: 'exact_day', dateStatus: 'confirmed' },
      { docId: 'doc:임금교섭:u2', issuedOn: '2026-11-01', datePrecision: 'month_only', dateStatus: 'confirmed' },
    ]);
    assert.equal(setRes.updatedCount, 2);
    assert.equal(setRes.synced, true);
    assert.equal((await service.listUndatedDocs()).length, 0);

    // 5. suppressEdge rejects curated edge; suppress + list + restore round-trip works
    const edges = await decConn.repos.listEdges();
    const curatedEdge = edges.find((e) => e.origin === 'curated');
    if (curatedEdge) {
      await assert.rejects(() => service.suppressEdge('case:임금교섭', curatedEdge.edgeId), /curated/);
    } else {
      // Seed a curated edge directly to verify guard deterministically
      const seededEdge: KgEdge = {
        edgeId: 'e:curated:guard',
        srcId: 'case:임금교섭',
        predicate: 'CONFLICTS_WITH',
        dstId: 'doc:임금교섭:u1',
        polarity: 'rebutting',
        weight: 1,
        origin: 'curated',
        chunkId: null,
        evidenceQuote: '',
        props: { visibilityTier: 'core' },
      };
      await decConn.repos.replaceGraph({
        nodes: await decConn.repos.listNodes(),
        edges: [...edges, seededEdge],
        chunks: await decConn.repos.listChunks(),
        stats: (await decConn.repos.getLatestSyncRun())!,
      });
      await assert.rejects(() => service.suppressEdge('case:임금교섭', 'e:curated:guard'), /curated/);
    }

    const autoEdge = (await decConn.repos.listEdges()).find((e) => e.origin !== 'curated' && e.predicate === 'CITES_NORM');
    assert.ok(autoEdge);
    await service.suppressEdge('case:임금교섭', autoEdge.edgeId);
    assert.deepEqual(
      (await service.listSuppressedEdges()).map((x) => x.edgeId),
      [autoEdge.edgeId],
    );
    await service.restoreSuppressedEdge('case:임금교섭', autoEdge.edgeId);
    assert.equal((await service.listSuppressedEdges()).length, 0);

    // 6. runFullAudit({ runSync: true }) clean check
    const audit = await service.runFullAudit({ runSync: true });
    assert.equal(audit.hasFatalViolations, false);
    assert.equal(audit.semanticAudit.danglingEdges, 0);
  } finally {
    decConn.close();
    await fs.rm(tmpDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
  }
});
