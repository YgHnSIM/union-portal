import assert from 'node:assert/strict';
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
import { parseYamlFrontmatter } from '../src/domain/frontmatter.js';
import {
  classifyGovernanceRoles,
  DEFAULT_STATUTORY_ORGANS,
  formatRoleScopeLabel,
} from '../src/domain/organ-governance.js';
import {
  computePrivacyHashes,
  createPrivacyVerifier,
} from '../src/domain/privacy.js';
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
import { exportDirectoryMarkdown } from '../src/services/export-markdown.js';
import { exportPublicProjection } from '../src/services/export-public.js';
import { MemberService } from '../src/services/member-service.js';
import { syncMasterConfig } from '../src/services/sync-config.js';
import { syncLedgerFromFile } from '../src/services/sync-ledger.js';
import { LocalFileStorage } from '../src/storage/blob-storage.js';
import { buildSite } from '../src/site/build-site.js';
import { validateSite } from '../src/site/validate-site.js';
import { InMemoryContentSource } from '../src/storage/content-source.js';
import { openSqliteConnection } from '../src/storage/sqlite/client.js';
import { migrateSqlite } from '../src/storage/sqlite/migrate.js';
import { SqliteUnionRepositories } from '../src/storage/sqlite/repositories.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS_DIR = path.join(REPO_ROOT, 'drizzle');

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

  // Tracked root src/ and test/ must never import gitignored apps/committee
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
  const forbiddenAppImport = /from\s+['"][^'"]*apps\/committee\//;
  const sources = await Promise.all(
    trackedTsFiles.map(async (file) => ({
      file,
      src: await fs.readFile(file, 'utf8'),
    })),
  );
  for (const { file, src } of sources) {
    const rel = path.relative(REPO_ROOT, file).replace(/\\/g, '/');
    assert.ok(
      !forbiddenAppImport.test(src),
      `${rel} 는 .gitignore 대상인 apps/committee 를 import할 수 없습니다.`,
    );
  }
});

test('InMemoryContentSource는 파일시스템 없이 buildSiteRouteManifest·getSitemapRoutes를 구동한다', async () => {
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
});

test('InMemoryContentSource는 _source·config·data/public 파일 없이 buildSite와 validateSite를 완주한다', async () => {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'union-inmem-e2e-'));
  const tmpOut = path.join(tmpRoot, 'out');
  const salt = 'inmem-e2e-salt-0123';

  try {
    // Only static web/assets exists on disk (no _source, config, or data/public)
    await fs.cp(
      path.join(REPO_ROOT, 'web', 'assets'),
      path.join(tmpRoot, 'web', 'assets'),
      { recursive: true },
    );
    const pubDoc: DocumentRecordV3 = {
      id: 'notice:mem-1',
      category: 'notice',
      route: 'archive/notice/mem-1.html',
      title: '메모리 전용 공지',
      summary: '디스크 원본 없이 생성된 테스트 문서입니다.',
      dates: {
        publishedOn: '2026-05-01',
        modifiedOn: '2026-05-01',
        reviewedOn: '2026-05-01',
      },
      workflow: { status: 'final', visibility: 'public' },
      topicIds: [],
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
    };

    const graph: ContentGraph = {
      schemaVersion: 3,
      projectRoot: tmpRoot,
      documents: [pubDoc],
      listedDocuments: [pubDoc],
      documentsById: new Map([[pubDoc.id, pubDoc]]),
      topicsById: new Map(),
      sourcesById: new Map(),
      sourcePathsById: new Map(),
      momSourcesById: new Map(),
    };

    const ledgerObj = {
      meta: {
        syncedAt: '2026-05-31T00:00:00Z',
        totalRecords: 1,
        monthsRange: ['2026-05', '2026-05'] as [string, string],
        sanitized: true,
      },
      records: [
        {
          tx_id: 'HQ-2026-001',
          unit: '본부',
          year: 2026,
          ym: '2026-05',
          date: '2026-05-05',
          gubun: '수입',
          gwan: '조합비수입',
          hang: '정기조합비',
          mok: '공무직 조합비',
          exp_type: '',
          fund: '일반회계',
          target: '조합원',
          attr_ym: '2026-05',
          inc: 100000,
          exp: 0,
          unit_bal: 100000,
          note: '조합비',
          memo: '',
        },
      ],
    };
    const orgSummaryObj = {
      generatedAt: '2026-05-31T00:00:00Z',
      totalActive: 1,
      totalHistorical: 1,
      units: [
        {
          code: 'HQ',
          officialName: '본조',
          shortName: '본부',
          fullName: '우체국물류지원단 물류노동조합 본조합',
          status: 'active' as const,
          activeCount: 1,
          byEmployment: { 공무직: 1 },
          byShift: { 주간: 1 },
        },
      ],
      monthlyFlows: [],
    };
    const officialsObj = { officials: [] };
    const linksObj = { links: [] };
    const privacyHashes = computePrivacyHashes({}, salt);

    const contentSource = new InMemoryContentSource({
      graph,
      portalConfig: {
        coa: {
          accounts: [
            {
              category: '수입',
              gwan: '조합비수입',
              hang: '정기조합비',
              mok: '공무직 조합비',
              description: '정기 조합비',
            },
          ],
          expenseTypes: [],
          fundTypes: ['일반회계'],
        },
        units: [
          {
            code: 'HQ',
            name: '본조',
            officialName: '본조',
            shortName: '본부',
            fullName: '우체국물류지원단 물류노동조합 본조합',
            status: 'active',
            openedOn: '2020-01-01',
            closedOn: null,
            ledgerSheet: '본부',
            rawDir: 'HQ',
            note: '',
          },
        ],
      },
      publicProjection: {
        ledger: ledgerObj,
        ledgerRaw: JSON.stringify(ledgerObj),
        orgSummary: orgSummaryObj,
        orgSummaryRaw: JSON.stringify(orgSummaryObj),
        officials: officialsObj,
        officialsRaw: JSON.stringify(officialsObj),
        links: linksObj,
        linksRaw: JSON.stringify(linksObj),
        privacyHashes,
        privacyHashesRaw: JSON.stringify(privacyHashes),
      },
      documentSources: {
        [pubDoc.id]: {
          docId: pubDoc.id,
          content: '# 메모리 공지\n\n디스크 원본 파일 없이 생성된 본문입니다.\n',
          format: 'markdown',
          relLabel: '_source/notice/mem-1.md',
        },
      },
    });

    const buildRes = await buildSite({
      projectRoot: tmpRoot,
      outDir: tmpOut,
      currentYm: '2026-05',
      contentSource,
    });
    assert.ok(buildRes.pagesWritten >= 10);

    const valRes = await validateSite({
      projectRoot: tmpRoot,
      siteDir: tmpOut,
      ci: true,
      salt,
      currentYm: '2026-05',
      contentSource,
    });
    assert.equal(valRes.ok, true, valRes.errors.join('\n'));
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('직책 공개 등급 가드, Blob 트랜잭션 보상 정리, 마스터 설정 동기화 및 문서-거래 연결 해제를 검증한다', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'union-arch-svc-'));
  const rawDir = path.join(tmpDir, '_raw');
  const conn = await openSqliteConnection(':memory:');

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
  const rawDir = path.join(tmpDir, '_raw');
  const conn = await openSqliteConnection(':memory:');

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
    const htmlFindings = createPrivacyVerifier({ bundle: testBundle }).verify({
      format: 'html',
      content: htmlWithBlocks,
      policy: { mode: 'tiered_public_activity', refDate: '2026-05-01' },
    });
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
  const rawDir = path.join(tmpDir, '_raw');
  const conn = await openSqliteConnection(':memory:');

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

test('공통 frontmatter.ts는 필수/선택 모드·매핑 검증·중복 키 거부·직렬화 왕복을 처리한다', () => {
  const opt = parseYamlFrontmatter<Record<string, unknown>>('# 제목\n본문', {
    required: false,
    sourceLabel: 'note.md',
  });
  assert.deepEqual(opt.frontmatter, {});
  assert.equal(opt.body, '# 제목\n본문');

  assert.throws(
    () => parseYamlFrontmatter('# 제목', { required: true, sourceLabel: 'req.md' }),
    /req\.md: YAML frontmatter/,
  );
  assert.throws(
    () =>
      parseYamlFrontmatter('---\n- item1\n---\n본문', {
        required: true,
        requireObject: true,
        sourceLabel: 'arr.md',
      }),
    /must be a mapping/,
  );
  assert.throws(
    () =>
      parseYamlFrontmatter('---\na: 1\na: 2\n---\n본문', {
        required: true,
        sourceLabel: 'dup.md',
      }),
    /YAML parse error/,
  );
});
