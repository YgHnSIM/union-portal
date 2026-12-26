import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { computePrivacyHashes } from '../src/domain/privacy.js';
import { toClientLedgerPayload } from '../src/domain/public-projection.js';
import { buildSite } from '../src/site/build-site.js';
import { generateRedirects } from '../src/site/generate-redirects.js';
import {
  createSafeMarkdownIt,
  findMarkdownSyntaxResidues,
  sanitizeLinkUrl,
} from '../src/site/markdown.js';
import {
  formatIsoDate,
  minifyCss,
  serializeJsonForScript,
} from '../src/site/shell.js';
import { validateSite } from '../src/site/validate-site.js';
import { FileSystemContentSource } from '../src/storage/content-source.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEST_SALT = 'unit-test-hmac-salt-fixed-secret-0123';

let sharedFixturePromise: Promise<{ tmpDir: string; siteDir: string }> | undefined;
let sharedFixtureDir: string | undefined;

async function getSharedBuiltFixture(): Promise<{ tmpDir: string; siteDir: string }> {
  if (!sharedFixturePromise) {
    sharedFixturePromise = (async () => {
      const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'union-shared-site-'));
      sharedFixtureDir = tmpDir;
      await createSiteFixture(tmpDir);
      await buildSite({ projectRoot: tmpDir, currentYm: '2026-05' });
      return { tmpDir, siteDir: path.join(tmpDir, '_site') };
    })();
  }
  return sharedFixturePromise;
}

test.after(async () => {
  if (sharedFixtureDir) {
    await fs.rm(sharedFixtureDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

async function copyDir(src: string, dest: string): Promise<void> {
  await fs.mkdir(dest, { recursive: true });
  for (const entry of await fs.readdir(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) await copyDir(s, d);
    else if (entry.isFile()) await fs.copyFile(s, d);
  }
}

async function createSiteFixture(
  tmpDir: string,
  options?: { includeBylaws?: boolean | 'core_only' },
): Promise<void> {
  const includeBylaws = options?.includeBylaws ?? true;
  // Config & Schemas & Minimal Assets & Bylaws
  await copyDir(path.join(REPO_ROOT, '_source', 'schemas'), path.join(tmpDir, '_source', 'schemas'));
  if (includeBylaws === true) {
    await copyDir(path.join(REPO_ROOT, '_source', 'union'), path.join(tmpDir, '_source', 'union'));
  } else if (includeBylaws === 'core_only') {
    const unionDest = path.join(tmpDir, '_source', 'union');
    await fs.mkdir(unionDest, { recursive: true });
    await fs.copyFile(
      path.join(REPO_ROOT, '_source', 'union', 'bylaws.md'),
      path.join(unionDest, 'bylaws.md'),
    );
  }
  await copyDir(path.join(REPO_ROOT, 'config'), path.join(tmpDir, 'config'));
  await copyDir(path.join(REPO_ROOT, 'web', 'assets'), path.join(tmpDir, 'web', 'assets'));

  // Catalog, Topics, Sources (fictional test documents)
  await fs.writeFile(
    path.join(tmpDir, '_source', 'topics.json'),
    JSON.stringify(
      {
        topics: [
          { id: 'op-committee', label: '운영위원회' },
          { id: 'working-conditions', label: '근로조건' },
        ],
      },
      null,
      2,
    ),
    'utf8',
  );
  await fs.writeFile(
    path.join(tmpDir, '_source', 'sources.json'),
    JSON.stringify({ sources: [] }, null, 2),
    'utf8',
  );
  await fs.writeFile(
    path.join(tmpDir, '_source', 'catalog.json'),
    JSON.stringify(
      {
        $schema: 'https://yghnsim.github.io/union-portal/schema/catalog.schema.json',
        schemaVersion: 3,
        documents: [
          {
            id: 'statement:202605_test',
            category: 'statement',
            route: 'archive/statement/202605_test.html',
            title: '현장 노동조건 개선 촉구 성명서',
            summary: '근로조건 개선 요구 성명서 테스트 문서입니다.',
            dates: {
              publishedOn: '2026-05-20',
              modifiedOn: '2026-05-20',
              reviewedOn: '2026-05-20',
              eventOn: '2026-05-20',
            },
            workflow: { status: 'final', visibility: 'public' },
            topicIds: ['working-conditions'],
            evidence: {
              count: 1,
              note: '공식 성명서',
              noteVisibility: 'public',
              sourceIds: [],
              complete: true,
            },
            relatedDocumentIds: ['mom:202605'],
            displayOrder: 10,
            presentation: { print: {} },
          },
          {
            id: 'notice:unlisted_2026',
            category: 'notice',
            route: 'archive/notice/unlisted_2026.html',
            title: '미등재 안내 테스트',
            summary: '목록 및 사이트맵에서 제외되어야 하는 미등재 문서입니다.',
            dates: {
              publishedOn: '2026-05-21',
              modifiedOn: '2026-05-21',
              reviewedOn: '2026-05-21',
            },
            workflow: { status: 'final', visibility: 'unlisted' },
            topicIds: ['working-conditions'],
            evidence: {
              count: 0,
              note: '미등재 테스트',
              noteVisibility: 'public',
              sourceIds: [],
              complete: true,
            },
            relatedDocumentIds: [],
            displayOrder: 20,
            presentation: { print: {} },
          },
          {
            id: 'notice:md_notice_2026',
            category: 'notice',
            route: 'archive/notice/md_notice_2026.html',
            title: '마크다운 공지 테스트',
            summary: '마크다운 원본에서 HTML로 빌드되는 공지 테스트 문서입니다.',
            dates: {
              publishedOn: '2026-05-22',
              modifiedOn: '2026-05-22',
              reviewedOn: '2026-05-22',
            },
            workflow: { status: 'final', visibility: 'public' },
            topicIds: ['working-conditions'],
            evidence: {
              count: 1,
              note: '마크다운 테스트',
              noteVisibility: 'public',
              sourceIds: [],
              complete: true,
            },
            relatedDocumentIds: [],
            displayOrder: 30,
            presentation: { print: {} },
          },
        ],
      },
      null,
      2,
    ),
    'utf8',
  );

  // Source bodies
  await fs.mkdir(path.join(tmpDir, '_source', 'mom'), { recursive: true });
  await fs.writeFile(
    path.join(tmpDir, '_source', 'mom', '202605.md'),
    `---
id: "mom:202605"
category: "mom"
route: "archive/mom/202605.html"
title: "2026년 5월 정기 운영위원회 회의록"
summary: "5월 운영위원회 안건 및 재정 연동 테스트 회의록입니다."
dates:
  publishedOn: "2026-05-15"
  modifiedOn: "2026-05-15"
  reviewedOn: "2026-05-15"
  eventOn: "2026-05-10"
workflow:
  status: "final"
  visibility: "public"
topicIds:
  - "op-committee"
evidence:
  count: 1
  note: "운영위원회 회의록 원본"
  noteVisibility: "public"
  sourceIds: []
  complete: true
relatedDocumentIds:
  - "statement:202605_test"
displayOrder: 10
type: "minutes"
financePeriod: "2026-05"
presentation:
  print: {}
---

# 2026년 5월 정기 운영위원회 회의록

## 1. 참석 현황
- 참석 임원: 홍길동 위원장
- 소통간사: 지부 소통간사 1인 (비공개)

## 2. 안건 논의
1. 현장 근로조건 개선 건의
`,
    'utf8',
  );
  await fs.writeFile(
    path.join(tmpDir, '_source', 'mom', '202606_internal.md'),
    `---
id: "mom:202606_internal"
category: "mom"
route: "archive/mom/202606_internal.html"
title: "내부 전용 회의록 테스트"
summary: "공개 빌드에 절대 포함되어선 안 되는 내부 문서입니다."
dates:
  publishedOn: "2026-06-01"
  modifiedOn: "2026-06-01"
  reviewedOn: "2026-06-01"
  eventOn: "2026-06-01"
workflow:
  status: "draft"
  visibility: "internal_only"
topicIds:
  - "op-committee"
evidence:
  count: 0
  note: "내부 전용 초안"
  noteVisibility: "private"
  sourceIds: []
  complete: false
relatedDocumentIds: []
displayOrder: 99
type: "minutes"
presentation:
  print: {}
---

## 1. 내부 메모
- 내부 검토용: 박민수
`,
    'utf8',
  );

  await fs.mkdir(path.join(tmpDir, '_source', 'statement'), { recursive: true });
  await fs.writeFile(
    path.join(tmpDir, '_source', 'statement', '202605_test.body.html'),
    `<section class="intro-section">
  <h2 class="section-title">1. 현장의 목소리를 들어라</h2>
  <p class="body-text">노동조건 개선과 안전 인력 확충을 즉각 이행하라.</p>
</section>
<section>
  <h2 class="section-title">2. 우리의 요구</h2>
  <p class="body-text no-indent">다음 사항을 요구한다.</p>
  <div class="demands">
    <ol>
      <li>안전 인력 즉각 충원하라.</li>
    </ol>
  </div>
</section>
<div class="closing-block">
  <p class="closing-highlight">안전한 일터를 쟁취하자.</p>
  <p class="closing-text">물류노동자의 권리를 끝까지 지킨다.</p>
</div>`,
    'utf8',
  );

  await fs.mkdir(path.join(tmpDir, '_source', 'notice'), { recursive: true });
  await fs.writeFile(
    path.join(tmpDir, '_source', 'notice', 'unlisted_2026.html'),
    `<!DOCTYPE html>
<html lang="ko"><head><meta charset="utf-8"><title>미등재 안내 테스트</title></head>
<body><main class="archive-container document-article" data-skip-auto-toc="true"><header class="document-header"><h1 class="document-title">미등재 안내 테스트</h1></header><p class="body-text">미등재 본문입니다.</p></main></body></html>`,
    'utf8',
  );
  await fs.writeFile(
    path.join(tmpDir, '_source', 'notice', 'md_notice_2026.md'),
    `# 마크다운 공지 테스트\n\n## 1. 주요 안내\n- **2026.05.22.** 마크다운 원본에서 HTML을 생성하며 **'강조'**의 구문도 변환합니다.\n`,
    'utf8',
  );

  // Public projections (fictional data only)
  await fs.mkdir(path.join(tmpDir, 'data', 'public'), { recursive: true });
  await fs.writeFile(
    path.join(tmpDir, 'data', 'public', 'ledger_public.json'),
    JSON.stringify(
      {
        meta: {
          syncedAt: '2026-05-31T10:00:00',
          totalRecords: 2,
          monthsRange: ['2026-05', '2026-05'],
          sanitized: true,
        },
        records: [
          {
            tx_id: 'HQ-2026-901',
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
            inc: 1000000,
            exp: 0,
            unit_bal: 1000000,
            note: '5월 정기 조합비 수납',
            memo: '',
          },
          {
            tx_id: 'HQ-2026-902',
            unit: '본부',
            year: 2026,
            ym: '2026-05',
            date: '2026-05-12',
            gubun: '지출',
            gwan: '교섭·투쟁·권익비',
            hang: '선전·홍보',
            mok: '성명서·리플렛·공고',
            exp_type: '인쇄·제작',
            fund: '일반회계',
            target: '본조',
            attr_ym: '2026-05',
            inc: 0,
            exp: 120000,
            unit_bal: 880000,
            note: '5월 성명서 인쇄 집행',
            memo: '',
          },
        ],
      },
      null,
      2,
    ),
    'utf8',
  );

  await fs.writeFile(
    path.join(tmpDir, 'data', 'public', 'org_summary.json'),
    JSON.stringify(
      {
        generatedAt: '2026-05-31T10:00:00',
        totalActive: 10,
        totalHistorical: 12,
        units: [
          {
            code: 'AY',
            officialName: '안양지부',
            shortName: '안물',
            fullName: '안양물류센터지부',
            status: 'active',
            activeCount: 10,
            byEmployment: { 공무직: 8, 기간제: 2 },
            byShift: { 주간: 10 },
          },
          {
            code: 'HQ',
            officialName: '본조',
            shortName: '본부',
            fullName: '우체국물류지원단 물류노동조합 본조합',
            status: 'active',
            activeCount: 0,
            byEmployment: {},
            byShift: {},
          },
        ],
        monthlyFlows: [{ ym: '2026-05', joins: 1, rejoins: 0, withdraws: 0, transfers: 0 }],
      },
      null,
      2,
    ),
    'utf8',
  );

  await fs.writeFile(
    path.join(tmpDir, 'data', 'public', 'public_officials.json'),
    JSON.stringify(
      {
        officials: [
          {
            roleId: 'R-9001',
            personId: 'M-9001',
            kind: 'member',
            roleScope: 'executive',
            termLabel: '제3기',
            sortOrder: 10,
            name: '홍길동',
            org: '본조',
            title: '위원장',
            memberUnitCode: 'AY',
            memberUnitName: '안양지부',
            validFrom: '2025-01',
            validTo: null,
            isPrimary: true,
          },
          {
            roleId: 'R-9002',
            personId: 'E-9001',
            kind: 'external',
            roleScope: 'external_rep',
            termLabel: '',
            sortOrder: 100,
            name: '이영희',
            org: '교섭대표노조',
            title: '사무국장',
            memberUnitCode: null,
            memberUnitName: null,
            validFrom: null,
            validTo: null,
            isPrimary: true,
          },
        ],
      },
      null,
      2,
    ),
    'utf8',
  );

  await fs.writeFile(
    path.join(tmpDir, 'data', 'public', 'document_ledger_links.json'),
    JSON.stringify(
      {
        links: [
          {
            docId: 'mom:202605',
            txId: 'HQ-2026-902',
            relationNote: '5월 운영위원회 식비 집행',
            createdAt: '2026-05-15T00:00:00Z',
          },
          {
            docId: 'mom:202606_internal',
            txId: 'HQ-2026-901',
            relationNote: '내부문서 연계 제외 확인',
            createdAt: '2026-06-01T00:00:00Z',
          },
        ],
      },
      null,
      2,
    ),
    'utf8',
  );

  const hashes = computePrivacyHashes(
    {
      people: [
        { personId: 'M-9001', kind: 'member', name: '홍길동', phone: '', email: '', status: 'active', note: '' },
        { personId: 'M-9002', kind: 'member', name: '김철수', phone: '010-0000-0000', email: '', status: 'active', note: '' },
        { personId: 'M-9003', kind: 'member', name: '박민수', phone: '', email: '', status: 'active', note: '' },
        { personId: 'E-9001', kind: 'external', name: '이영희', phone: '', email: '', status: 'active', note: '' },
      ],
      aliases: [],
    },
    TEST_SALT,
  );
  await fs.writeFile(
    path.join(tmpDir, 'data', 'public', 'privacy_hashes.json'),
    JSON.stringify(hashes, null, 2),
    'utf8',
  );
}

test('buildSite, validateSite(--ci), 프라이버시 누출 차단 및 generateRedirects 파이프라인을 검증한다', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'union-site-'));
  try {
    await createSiteFixture(tmpDir);

    const buildRes = await buildSite({
      projectRoot: tmpDir,
      currentYm: '2026-05',
    });
    assert.equal(buildRes.docsPublished, 3);
    assert.equal(buildRes.docsUnlisted, 1);
    assert.equal(buildRes.docsSkippedInternal, 1);

    const siteDir = path.join(tmpDir, '_site');
    const mdNoticeHtml = await fs.readFile(
      path.join(siteDir, 'archive', 'notice', 'md_notice_2026.html'),
      'utf8',
    );
    assert.match(mdNoticeHtml, /마크다운 원본에서 HTML을 생성하며/);
    assert.match(mdNoticeHtml, /class="document-toc"[^>]*data-collapsed="true"/);
    assert.match(mdNoticeHtml, /aria-expanded="false"[^>]*>목차 펼치기<\/button>/);
    await assert.rejects(() =>
      fs.stat(path.join(siteDir, 'archive', 'notice', 'md_notice_2026.md')),
    );
    const momHtml = await fs.readFile(path.join(siteDir, 'archive', 'mom', '202605.html'), 'utf8');
    assert.match(momHtml, /data-privacy-zone="finance"/);
    assert.match(momHtml, /HQ-2026-902/);
    assert.match(momHtml, /880,000원/);
    assert.match(momHtml, /class="document-toc"[^>]*data-collapsed="true"/);

    const stmtHtml = await fs.readFile(
      path.join(siteDir, 'archive', 'statement', '202605_test.html'),
      'utf8',
    );
    assert.match(stmtHtml, /print-light-surface/);
    assert.match(stmtHtml, /data-print-density="short"/);

    // internal_only excluded from build, sitemap, public_links.js
    await assert.rejects(() =>
      fs.stat(path.join(siteDir, 'archive', 'mom', '202606_internal.html')),
    );
    const linksJs = await fs.readFile(
      path.join(siteDir, 'accounting', 'data', 'public_links.js'),
      'utf8',
    );
    assert.ok(!linksJs.includes('mom:202606_internal'));
    assert.ok(linksJs.includes('HQ-2026-902'));

    // unlisted has noindex,follow and absent from sitemap/index
    const unlistedHtml = await fs.readFile(
      path.join(siteDir, 'archive', 'notice', 'unlisted_2026.html'),
      'utf8',
    );
    assert.match(unlistedHtml, /noindex,follow/);
    assert.match(unlistedHtml, /data-skip-auto-toc="true"/);
    const sitemap = await fs.readFile(path.join(siteDir, 'sitemap.xml'), 'utf8');
    assert.ok(!sitemap.includes('unlisted_2026.html'));
    assert.ok(sitemap.includes('archive/mom/202605.html'));

    // /union/ includes union officer (홍길동) and branch card (안양지부), excludes external rep (이영희) and 0-member HQ card
    const unionPath = path.join(siteDir, 'union', 'index.html');
    const unionHtml = await fs.readFile(unionPath, 'utf8');
    assert.match(unionHtml, /홍길동/);
    assert.match(unionHtml, /안양지부/);
    assert.match(unionHtml, /bylaws-guide\.html/);
    assert.match(unionHtml, /bylaws\.html/);
    assert.ok(!unionHtml.includes('이영희'));
    assert.ok(!unionHtml.includes('<span class="doc-cat-badge">HQ</span>'));

    // /union/bylaws-guide.html & /union/bylaws.html are built and indexed in sitemap
    const bylawsGuidePath = path.join(siteDir, 'union', 'bylaws-guide.html');
    const bylawsFullPath = path.join(siteDir, 'union', 'bylaws.html');
    const bylawsLawPath = path.join(siteDir, 'union', 'bylaws-law.html');
    const bylawsRevDiffPath = path.join(siteDir, 'union', 'bylaws-revision-diff.html');
    const bylawsRevFullPath = path.join(siteDir, 'union', 'bylaws-revision-full.html');
    const bylawsGuideHtml = await fs.readFile(bylawsGuidePath, 'utf8');
    const bylawsFullHtml = await fs.readFile(bylawsFullPath, 'utf8');
    const bylawsLawHtml = await fs.readFile(bylawsLawPath, 'utf8');
    const bylawsRevDiffHtml = await fs.readFile(bylawsRevDiffPath, 'utf8');
    const bylawsRevFullHtml = await fs.readFile(bylawsRevFullPath, 'utf8');
    assert.match(bylawsGuideHtml, /노동조합 규약 한눈에 보기/);
    assert.match(bylawsFullHtml, /id="art-37-2"/);
    assert.match(bylawsFullHtml, /<details class="bylaws-toc-disclosure" id="bylaws-toc-disclosure" open>/);
    assert.match(bylawsLawHtml, /noindex,follow/);
    assert.match(bylawsLawHtml, /조합 규약 · 현행 노조법 비교 분석/);
    assert.match(bylawsRevDiffHtml, /noindex,follow/);
    assert.match(bylawsRevDiffHtml, /unlisted-suite-nav/);
    assert.match(bylawsRevFullHtml, /noindex,follow/);
    assert.match(bylawsRevFullHtml, /unlisted-suite-nav/);
    assert.match(bylawsRevFullHtml, /<details class="bylaws-toc-disclosure" id="rev-full-toc-disclosure" open>/);
    assert.ok(sitemap.includes('union/bylaws-guide.html'));
    assert.ok(sitemap.includes('union/bylaws.html'));
    for (const unlistedName of ['bylaws-law.html', 'bylaws-revision-diff.html', 'bylaws-revision-full.html']) {
      assert.ok(!sitemap.includes(unlistedName), `sitemap.xml must exclude ${unlistedName}`);
      assert.ok(!unionHtml.includes(unlistedName), `union/index.html must exclude ${unlistedName}`);
      assert.ok(!bylawsGuideHtml.includes(unlistedName), `union/bylaws-guide.html must exclude ${unlistedName}`);
      assert.ok(!bylawsFullHtml.includes(unlistedName), `union/bylaws.html must exclude ${unlistedName}`);
    }

    // Reuse single ContentSource across built-HTML mutation checks (sources unchanged)
    const testCs = new FileSystemContentSource(tmpDir, { memoize: true });
    const validateCurrent = () =>
      validateSite({
        projectRoot: tmpDir,
        ci: true,
        salt: TEST_SALT,
        currentYm: '2026-05',
        contentSource: testCs,
      });

    // CI validate passes on clean site
    const ciPass = await validateCurrent();
    assert.equal(ciPass.ok, true, ciPass.errors.join('\n'));

    // Removing a built monthly accounting report -> MUST fail route manifest enforcement
    const monthlyPath = path.join(siteDir, 'accounting', 'reports', 'monthly', '2026-05.html');
    const origMonthlyHtml = await fs.readFile(monthlyPath, 'utf8');
    await fs.unlink(monthlyPath);
    const ciFailMissingMonthly = await validateCurrent();
    assert.equal(ciFailMissingMonthly.ok, false);
    assert.ok(
      ciFailMissingMonthly.errors.some((e) =>
        e.includes('accounting/reports/monthly/2026-05.html'),
      ),
    );
    await fs.writeFile(monthlyPath, origMonthlyHtml, 'utf8');

    // Stale/mismatched built public_ledger.json -> MUST fail source-to-site parity check
    const builtLedgerPath = path.join(siteDir, 'accounting', 'data', 'public_ledger.json');
    const origBuiltLedger = await fs.readFile(builtLedgerPath, 'utf8');
    const tamperedLedger = JSON.parse(origBuiltLedger);
    tamperedLedger.records = tamperedLedger.records.slice(0, 1);
    await fs.writeFile(builtLedgerPath, JSON.stringify(tamperedLedger, null, 2), 'utf8');
    const ciFailStaleLedger = await validateCurrent();
    assert.equal(ciFailStaleLedger.ok, false);
    assert.ok(
      ciFailStaleLedger.errors.some((e) => e.includes('일치하지 않습니다')),
    );
    await fs.writeFile(builtLedgerPath, origBuiltLedger, 'utf8');

    // Inject link to unlisted bylaws-law.html into public /union/index.html -> MUST fail CI check
    await fs.writeFile(
      unionPath,
      unionHtml.replace('</main>', '<a href="bylaws-law.html">법령비교</a></main>'),
      'utf8',
    );
    const ciFailPublicLinkLaw = await validateCurrent();
    assert.equal(ciFailPublicLinkLaw.ok, false);
    assert.ok(
      ciFailPublicLinkLaw.errors.some(
        (e) => e.includes('union/index.html') && e.includes('bylaws-law.html'),
      ),
    );
    await fs.writeFile(unionPath, unionHtml, 'utf8');

    // Inject personal name into /union/bylaws-law.html -> MUST fail CI check (strict Zero-PII)
    await fs.writeFile(
      bylawsLawPath,
      bylawsLawHtml.replace('</main>', '<p>홍길동</p></main>'),
      'utf8',
    );
    const ciFailBylawsLaw = await validateCurrent();
    assert.equal(ciFailBylawsLaw.ok, false);
    assert.ok(
      ciFailBylawsLaw.errors.some(
        (e) => e.includes('union/bylaws-law.html') && e.includes('홍*동'),
      ),
    );
    await fs.writeFile(bylawsLawPath, bylawsLawHtml, 'utf8');

    // Inject link to unlisted bylaws-revision-diff.html into public /union/index.html -> MUST fail CI check
    await fs.writeFile(
      unionPath,
      unionHtml.replace('</main>', '<a href="bylaws-revision-diff.html">대비표</a></main>'),
      'utf8',
    );
    const ciFailPublicLinkDiff = await validateCurrent();
    assert.equal(ciFailPublicLinkDiff.ok, false);
    assert.ok(
      ciFailPublicLinkDiff.errors.some(
        (e) => e.includes('union/index.html') && e.includes('bylaws-revision-diff.html'),
      ),
    );
    await fs.writeFile(unionPath, unionHtml, 'utf8');

    // Inject personal name into /union/bylaws-revision-full.html -> MUST fail CI check (strict Zero-PII)
    await fs.writeFile(
      bylawsRevFullPath,
      bylawsRevFullHtml.replace('</main>', '<p>홍길동</p></main>'),
      'utf8',
    );
    const ciFailRevFull = await validateCurrent();
    assert.equal(ciFailRevFull.ok, false);
    assert.ok(
      ciFailRevFull.errors.some(
        (e) => e.includes('union/bylaws-revision-full.html') && e.includes('홍*동'),
      ),
    );
    await fs.writeFile(bylawsRevFullPath, bylawsRevFullHtml, 'utf8');

    // Inject personal name into /union/bylaws.html -> MUST fail CI check (strict Zero-PII)
    await fs.writeFile(
      bylawsFullPath,
      bylawsFullHtml.replace('</main>', '<p>홍길동</p></main>'),
      'utf8',
    );
    const ciFailBylaws = await validateCurrent();
    assert.equal(ciFailBylaws.ok, false);
    assert.ok(ciFailBylaws.errors.some((e) => e.includes('union/bylaws.html') && e.includes('홍*동')));
    await fs.writeFile(bylawsFullPath, bylawsFullHtml, 'utf8');

    // Inject external rep into /union/index.html -> MUST fail CI check
    await fs.writeFile(unionPath, unionHtml.replace('</main>', '<p>이영희</p></main>'), 'utf8');
    const ciFailExtUnion = await validateCurrent();
    assert.equal(ciFailExtUnion.ok, false);
    assert.ok(ciFailExtUnion.errors.some((e) => e.includes('이*희')));
    await fs.writeFile(unionPath, unionHtml, 'utf8');

    // Inject masked person leak into accounting index -> MUST fail CI check with masked token
    const accIdxPath = path.join(siteDir, 'accounting', 'index.html');
    const origAccIdx = await fs.readFile(accIdxPath, 'utf8');
    await fs.writeFile(accIdxPath, origAccIdx.replace('</main>', '<p>김철수 지급</p></main>'), 'utf8');
    const ciFailAcc = await validateCurrent();
    assert.equal(ciFailAcc.ok, false);
    assert.ok(ciFailAcc.errors.some((e) => e.includes('김*수')));
    await fs.writeFile(accIdxPath, origAccIdx, 'utf8');

    // Inject even active official into finance zone -> MUST fail CI check
    const momPath = path.join(siteDir, 'archive', 'mom', '202605.html');
    await fs.writeFile(
      momPath,
      momHtml.replace('data-privacy-zone="finance"', 'data-privacy-zone="finance" data-test="1"')
        .replace('880,000원', '880,000원 홍길동 찬조'),
      'utf8',
    );
    const ciFailFin = await validateCurrent();
    assert.equal(ciFailFin.ok, false);
    assert.ok(ciFailFin.errors.some((e) => e.includes('[finance-zone]') && e.includes('홍*동')));

    // Generate legacy redirects
    const redir = await generateRedirects({ projectRoot: tmpDir });
    assert.ok(redir.accountingRedirects >= 5);
    assert.ok(redir.workplaceRedirects >= 8);
    const momRedir = await fs.readFile(
      path.join(tmpDir, 'redirects', 'workplace', 'MoM', '202605.html'),
      'utf8',
    );
    assert.match(momRedir, /archive\/mom\/202605\.html/);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

test('학습자료 빌드·sitemap/noindex 계약 및 4종 구조 검증 게이트를 검증한다', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'union-study-'));
  try {
    await createSiteFixture(tmpDir, { includeBylaws: false });

    // Add two parent knowledge documents to catalog.json
    const catalogPath = path.join(tmpDir, '_source', 'catalog.json');
    const catalog = JSON.parse(await fs.readFile(catalogPath, 'utf8'));
    catalog.documents.push(
      {
        id: 'knowledge:sample-guide',
        category: 'knowledge',
        route: 'archive/knowledge/sample-guide.html',
        title: '샘플 교섭 가이드 해설',
        summary: '샘플 교섭 가이드 요약입니다.',
        dates: { publishedOn: '2026-05-23', modifiedOn: '2026-05-23', reviewedOn: '2026-05-23' },
        workflow: { status: 'reviewed', visibility: 'public' },
        topicIds: ['working-conditions'],
        evidence: { count: 1, note: '테스트 근거', noteVisibility: 'public', sourceIds: [], complete: true },
        relatedDocumentIds: [],
        displayOrder: 1,
        presentation: { print: {} },
      },
      {
        id: 'knowledge:sample-commentary',
        category: 'knowledge',
        route: 'archive/knowledge/sample-commentary.html',
        title: '샘플 평석 해설',
        summary: '샘플 평석 요약입니다.',
        dates: { publishedOn: '2026-05-24', modifiedOn: '2026-05-24', reviewedOn: '2026-05-24' },
        workflow: { status: 'reviewed', visibility: 'public' },
        topicIds: ['working-conditions'],
        evidence: { count: 1, note: '테스트 평석', noteVisibility: 'public', sourceIds: [], complete: true },
        relatedDocumentIds: [],
        displayOrder: 2,
        presentation: { print: {} },
      },
    );
    await fs.writeFile(catalogPath, JSON.stringify(catalog, null, 2), 'utf8');

    const knowledgeDir = path.join(tmpDir, '_source', 'knowledge');
    await fs.mkdir(knowledgeDir, { recursive: true });
    await fs.writeFile(
      path.join(knowledgeDir, 'sample-guide.html'),
      `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"></head><body><main class="archive-container document-article" data-document-category="지식"><header class="document-header"><h1 class="document-title">샘플 교섭 가이드 해설</h1></header><article class="post-article"><section class="post-summary"><a class="study-launch-btn" href="../study/sample-guide.html">학습자료 열기</a></section></article></main></body></html>`,
      'utf8',
    );
    await fs.writeFile(
      path.join(knowledgeDir, 'sample-commentary.html'),
      `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"></head><body><main class="archive-container document-article" data-document-category="지식"><header class="document-header"><h1 class="document-title">샘플 평석 해설</h1></header><article class="post-article"><section class="post-summary"><a class="study-launch-btn" href="../study/sample-commentary.html">학습자료 열기</a></section></article></main></body></html>`,
      'utf8',
    );

    const writeStudy = async (slug: string, manifest: Record<string, unknown>, bodyHtml: string) => {
      const dir = path.join(tmpDir, '_source', 'study', slug);
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, 'study.json'), JSON.stringify(manifest, null, 2), 'utf8');
      await fs.writeFile(path.join(dir, 'body.html'), bodyHtml, 'utf8');
    };

    const validBody = `
<section class="chapter" id="part-0" data-layer="briefing" data-toc="0. 브리핑">
  <div class="briefing-hero"><h2 id="part-0-heading">읽기 전 요약</h2><p>개요</p></div>
</section>
<section class="chapter" id="part-1" data-toc="1. 핵심 본문">
  <h2 class="chapter-title" id="part-1-heading">Part 1. 핵심 본문</h2>
  <div class="core-block" data-layer="core">
    <p><button type="button" class="term-btn" data-term="sample-term">샘플 용어</button> 설명입니다.</p>
  </div>
  <div tabindex="0" role="region" aria-labelledby="tbl-sample" class="table-wrapper">
    <table class="data-table" style="--col-2:'항목 A'; --col-3:'항목 B';">
      <caption id="tbl-sample">샘플 비교표</caption>
      <thead><tr><th>구분</th><th>항목 A</th><th>항목 B</th></tr></thead>
      <tbody><tr><th>기준</th><td>값 1</td><td>값 2</td></tr></tbody>
    </table>
  </div>
</section>`;

    await writeStudy(
      'sample-guide',
      {
        slug: 'sample-guide',
        route: 'archive/study/sample-guide.html',
        parentKnowledgeId: 'knowledge:sample-guide',
        preset: 'guide',
        toolbarBrand: '샘플 가이드',
        eyebrow: '테스트 교육자료',
        title: '샘플 교섭 가이드',
        subtitle: '샘플 교섭 가이드 부제',
        metaItems: ['기준일: 2026-05-23'],
        glossarySection: {
          title: 'Part 2. 용어사전',
          intro: '용어 설명입니다.',
          tocLabel: '2. 용어사전',
          searchPlaceholder: '용어 검색',
          categories: ['기초'],
        },
        glossary: {
          'sample-term': { category: '기초', term: '샘플 용어', short: '핵심 설명' },
        },
      },
      validBody,
    );

    await writeStudy(
      'sample-commentary',
      {
        slug: 'sample-commentary',
        route: 'archive/study/sample-commentary.html',
        parentKnowledgeId: 'knowledge:sample-commentary',
        preset: 'commentary',
        robots: 'noindex,nofollow',
        toolbarBrand: '샘플 평석',
        eyebrow: '테스트 평석',
        title: '샘플 평석 학습자료',
        subtitle: '샘플 평석 부제',
        metaItems: ['출전: 테스트 저널'],
        glossarySection: {
          title: 'Part 2. 용어사전',
          intro: '용어 설명입니다.',
          tocLabel: '2. 용어사전',
          searchPlaceholder: '용어 검색',
          categories: ['기초'],
        },
        glossary: {
          'sample-term': { category: '기초', term: '샘플 용어', short: '핵심 설명' },
        },
      },
      validBody,
    );

    const buildRes = await buildSite({ projectRoot: tmpDir, currentYm: '2026-05' });
    assert.ok(buildRes.pagesWritten > 0);

    const guideHtml = await fs.readFile(
      path.join(tmpDir, '_site', 'archive', 'study', 'sample-guide.html'),
      'utf8',
    );
    const commHtml = await fs.readFile(
      path.join(tmpDir, '_site', 'archive', 'study', 'sample-commentary.html'),
      'utf8',
    );
    const sitemap = await fs.readFile(path.join(tmpDir, '_site', 'sitemap.xml'), 'utf8');

    assert.match(guideHtml, /\.\.\/\.\.\/assets\/study-guide\.css\?v=/);
    assert.match(guideHtml, /\.\.\/\.\.\/assets\/study-guide\.js\?v=/);
    assert.match(guideHtml, /href="\.\.\/\.\.\/archive\/knowledge\/sample-guide\.html"/);
    assert.match(guideHtml, /<details class="toc-disclosure" open>/);
    assert.match(commHtml, /<details class="toc-disclosure" open>/);
    assert.match(commHtml, /<meta name="robots" content="noindex,nofollow">/);
    assert.ok(sitemap.includes('archive/study/sample-guide.html'));
    assert.ok(!sitemap.includes('archive/study/sample-commentary.html'));

    const valOk = await validateSite({
      projectRoot: tmpDir,
      ci: true,
      salt: TEST_SALT,
      currentYm: '2026-05',
    });
    assert.equal(valOk.ok, true, `validateSite failed: ${valOk.errors.join('; ')}`);

    // Gate 1: missing #part-0
    const cs = new FileSystemContentSource(tmpDir);
    const graph = cs.load();
    const guideBodyPath = path.join(tmpDir, '_source', 'study', 'sample-guide', 'body.html');
    await fs.writeFile(
      guideBodyPath,
      `<section class="chapter" id="part-1"><h2 id="p1">본문</h2></section>`,
      'utf8',
    );
    const missingPart0 = cs.validateStudyGuides(graph);
    assert.equal(missingPart0.success, false);
    assert.ok(missingPart0.errors.some((e) => e.includes('part-0')));

    // Gate 2: undefined data-term key
    await fs.writeFile(
      guideBodyPath,
      validBody.replace('data-term="sample-term"', 'data-term="undefined-term"'),
      'utf8',
    );
    const badTerm = cs.validateStudyGuides(graph);
    assert.equal(badTerm.success, false);
    assert.ok(badTerm.errors.some((e) => e.includes('undefined-term')));

    // Gate 3: missing --col-3 on 3-column .data-table
    await fs.writeFile(
      guideBodyPath,
      validBody.replace("--col-2:'항목 A'; --col-3:'항목 B';", "--col-2:'항목 A';"),
      'utf8',
    );
    const missingCol = cs.validateStudyGuides(graph);
    assert.equal(missingCol.success, false);
    assert.ok(missingCol.errors.some((e) => e.includes('--col-3')));

    // Restore body, then Gate 4: missing link in parent knowledge document
    await fs.writeFile(guideBodyPath, validBody, 'utf8');
    await fs.writeFile(
      path.join(knowledgeDir, 'sample-guide.html'),
      `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"></head><body><main class="archive-container document-article"><h1 class="document-title">링크 누락</h1></main></body></html>`,
      'utf8',
    );
    const missingParentLink = cs.validateStudyGuides(graph);
    assert.equal(missingParentLink.success, false);
    assert.ok(missingParentLink.errors.some((e) => e.includes('../study/sample-guide.html')));
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

test('독립 판례 발췌 HTML(_source/precedents/*.html)의 원형 복사, sitemap 제외 및 validateSite 검증을 확인한다', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'union-precedents-'));
  try {
    await createSiteFixture(tmpDir, { includeBylaws: false });

    const precedentsDir = path.join(tmpDir, '_source', 'precedents');
    await fs.mkdir(precedentsDir, { recursive: true });
    const rawPrecedentHtml = `<!DOCTYPE html>
<html lang="ko">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex,follow" />
  <title>대법원 샘플 판결 발췌</title>
</head>
<body>
  <nav class="back-nav"><a href="../notice/md_notice_2026.html">← 공지 돌아가기</a></nav>
  <div class="container">
    <header class="doc-header"><h1>샘플 판결 요지</h1></header>
    <main><p>근로시간과 휴게시간의 구분 기준에 관한 샘플 판결 발췌입니다.</p></main>
  </div>
</body>
</html>
`;
    await fs.writeFile(
      path.join(precedentsDir, 'sample-precedent.html'),
      rawPrecedentHtml,
      'utf8',
    );

    const buildRes = await buildSite({ projectRoot: tmpDir, currentYm: '2026-05' });
    assert.ok(buildRes.pagesWritten > 0);

    const builtPath = path.join(tmpDir, '_site', 'archive', 'precedents', 'sample-precedent.html');
    const builtHtml = await fs.readFile(builtPath, 'utf8');
    assert.equal(builtHtml, rawPrecedentHtml);
    assert.ok(!builtHtml.includes('site-header'), '독립 판례 HTML은 포털 셸로 감싸지지 않아야 합니다.');

    const sitemap = await fs.readFile(path.join(tmpDir, '_site', 'sitemap.xml'), 'utf8');
    assert.ok(!sitemap.includes('sample-precedent.html'), '독립 판례 HTML은 sitemap.xml에서 제외되어야 합니다.');

    const precCs = new FileSystemContentSource(tmpDir, { memoize: true });
    const valPass = await validateSite({
      projectRoot: tmpDir,
      ci: true,
      salt: TEST_SALT,
      currentYm: '2026-05',
      contentSource: precCs,
    });
    assert.equal(valPass.ok, true, `validateSite failed: ${valPass.errors.join('; ')}`);

    // Inject masked person name into built standalone precedent -> MUST fail validateSite privacy check
    await fs.writeFile(
      builtPath,
      builtHtml.replace('</main>', '<p>김철수 참고</p></main>'),
      'utf8',
    );
    const valFailPii = await validateSite({
      projectRoot: tmpDir,
      ci: true,
      salt: TEST_SALT,
      currentYm: '2026-05',
      contentSource: precCs,
    });
    assert.equal(valFailPii.ok, false);
    assert.ok(
      valFailPii.errors.some(
        (e) => e.includes('archive/precedents/sample-precedent.html') && e.includes('김*수'),
      ),
    );

    // Inject active official name (홍길동) into standalone precedent -> MUST also fail (zero_pii locked)
    await fs.writeFile(
      builtPath,
      builtHtml.replace('</main>', '<p>홍길동 참고</p></main>'),
      'utf8',
    );
    const valFailOfficial = await validateSite({
      projectRoot: tmpDir,
      ci: true,
      salt: TEST_SALT,
      currentYm: '2026-05',
      contentSource: precCs,
    });
    assert.equal(valFailOfficial.ok, false);
    assert.ok(
      valFailOfficial.errors.some(
        (e) => e.includes('archive/precedents/sample-precedent.html') && e.includes('홍*동'),
      ),
    );

    // Removing robots noindex,follow from built standalone precedent -> MUST fail routeManifest contract
    await fs.writeFile(
      builtPath,
      builtHtml.replace('<meta name="robots" content="noindex,follow" />', ''),
      'utf8',
    );
    const valFailRobots = await validateSite({
      projectRoot: tmpDir,
      ci: true,
      salt: TEST_SALT,
      currentYm: '2026-05',
      contentSource: precCs,
    });
    assert.equal(valFailRobots.ok, false);
    assert.ok(
      valFailRobots.errors.some(
        (e) =>
          e.includes('archive/precedents/sample-precedent.html') &&
          e.includes('noindex,follow'),
      ),
    );
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

test('외부감사(kind=external, roleScope=auditor)는 /union/index.html에 소속 기관과 함께 표시되고 타노조 대표(external_rep)는 계속 제외된다', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'union-ext-auditor-'));
  try {
    await createSiteFixture(tmpDir, { includeBylaws: 'core_only' });

    const officialsPath = path.join(tmpDir, 'data', 'public', 'public_officials.json');
    const officialsData = JSON.parse(await fs.readFile(officialsPath, 'utf8'));
    officialsData.officials.push({
      roleId: 'R-9003',
      personId: 'E-9002',
      kind: 'external',
      roleScope: 'auditor',
      termLabel: '제3기',
      sortOrder: 61,
      name: '박민수',
      org: '연대노조',
      title: '외부감사',
      memberUnitCode: null,
      memberUnitName: null,
      validFrom: null,
      validTo: null,
      isPrimary: true,
    });
    await fs.writeFile(officialsPath, JSON.stringify(officialsData, null, 2), 'utf8');

    await buildSite({ projectRoot: tmpDir, currentYm: '2026-05' });

    const unionHtml = await fs.readFile(
      path.join(tmpDir, '_site', 'union', 'index.html'),
      'utf8',
    );
    assert.match(unionHtml, /현 임기 조합 임원 현황 \(2명\)/);
    assert.match(unionHtml, /제3기 · 감사 · 외부감사/);
    assert.match(unionHtml, /박민수/);
    assert.match(unionHtml, /소속: 연대노조/);
    assert.ok(!unionHtml.includes('이영희'));

    const ciPass = await validateSite({
      projectRoot: tmpDir,
      ci: true,
      salt: TEST_SALT,
      currentYm: '2026-05',
    });
    assert.equal(ciPass.ok, true, ciPass.errors.join('\n'));

    // External auditor name is still strictly blocked on zero-PII pages like bylaws.html
    const bylawsPath = path.join(tmpDir, '_site', 'union', 'bylaws.html');
    const bylawsHtml = await fs.readFile(bylawsPath, 'utf8');
    await fs.writeFile(
      bylawsPath,
      bylawsHtml.replace('</main>', '<p>박민수</p></main>'),
      'utf8',
    );
    const ciFailBylaws = await validateSite({
      projectRoot: tmpDir,
      ci: true,
      salt: TEST_SALT,
      currentYm: '2026-05',
    });
    assert.equal(ciFailBylaws.ok, false);
    assert.ok(
      ciFailBylaws.errors.some(
        (e) => e.includes('union/bylaws.html') && e.includes('박*수'),
      ),
    );
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

test('minifyCss는 calc/color-mix/@container/문자열/라이선스 주석을 보존하면서 공백과 일반 주석을 축소한다', () => {
  const input = `
    /*! keep-license */
    /* strip-comment */
    @layer components {
      .box {
        width: calc(50% - 0.5rem);
        border: 1px solid color-mix(in oklab, var(--a) 18%, transparent);
        content: "a : b { c };";
        background: url('https://example.com/a.woff2') no-repeat;
      }
      @container main-panel (inline-size < 620px) {
        .box::before { color: red; }
      }
    }
  `;
  const min = minifyCss(input);
  assert.ok(min.includes('/*! keep-license */'));
  assert.ok(!min.includes('strip-comment'));
  assert.match(min, /calc\(50% - 0?\.5rem\)/);
  assert.match(min, /color-mix\(in oklab,\s*var\(--a\) 18%,\s*transparent\)/);
  assert.match(min, /content:\s*"a : b \{ c \};"/);
  assert.match(min, /url\(https:\/\/example\.com\/a\.woff2\)|url\(['"]https:\/\/example\.com\/a\.woff2['"]\)/);
  assert.match(min, /@container main-panel\s*\(inline-size\s*<\s*620px\)/);
  assert.ok(min.includes('.box:before{color:red}') || min.includes('.box::before{color:red}'));
  assert.ok(min.length < input.length);
});

test('페이지별 CSS 슬라이스, 조건부 폰트, 데이터 스크립트 캐시 해시 및 defer 속성을 검증한다', async () => {
  const { tmpDir, siteDir } = await getSharedBuiltFixture();
  const readBuilt = (rel: string) => fs.readFile(path.join(siteDir, ...rel.split('/')), 'utf8');

    const homeHtml = await readBuilt('index.html');
    assert.match(homeHtml, /assets\/app\.css\?v=[0-9a-f]{12}/);
    assert.match(homeHtml, /assets\/home\.css\?v=[0-9a-f]{12}/);
    assert.ok(!homeHtml.includes('bylaws.css'));
    assert.ok(!homeHtml.includes('bylaws-review.css'));
    assert.ok(!homeHtml.includes('accounting-charts.css'));
    assert.ok(!homeHtml.includes('fonts.googleapis.com'));
    assert.ok(!homeHtml.includes('font-maruburi.css'));
    assert.ok(!homeHtml.includes('hangeul.pstatic.net'));
    assert.match(homeHtml, /rel="preload" as="style" href="https:\/\/cdn\.jsdelivr\.net\/gh\/orioncactus\/pretendard/);
    assert.match(homeHtml, /<noscript><link rel="stylesheet" href="https:\/\/cdn\.jsdelivr\.net\/gh\/orioncactus\/pretendard/);
    assert.match(homeHtml, /<script src="assets\/nav\.js\?v=[0-9a-f]{12}" defer><\/script>/);

    const dashHtml = await readBuilt('accounting/index.html');
    assert.match(dashHtml, /assets\/accounting-charts\.css\?v=[0-9a-f]{12}/);
    assert.match(dashHtml, /<script src="\.\.\/assets\/vendor\/chart\.umd\.min\.js\?v=[0-9a-f]{12}" defer><\/script>/);
    assert.match(dashHtml, /<script src="data\/public_ledger\.js\?v=[0-9a-f]{12}" defer><\/script>/);
    assert.match(dashHtml, /<script src="\.\.\/assets\/dashboard\.js\?v=[0-9a-f]{12}" defer><\/script>/);
    assert.ok(!dashHtml.includes('fonts.googleapis.com'));

    const ledgerHtml = await readBuilt('accounting/ledger.html');
    assert.ok(!ledgerHtml.includes('accounting-charts.css'));
    assert.match(ledgerHtml, /<script src="data\/public_ledger\.js\?v=[0-9a-f]{12}" defer><\/script>/);
    assert.match(ledgerHtml, /<script src="data\/public_links\.js\?v=[0-9a-f]{12}" defer><\/script>/);
    assert.match(ledgerHtml, /<script src="\.\.\/assets\/ledger\.js\?v=[0-9a-f]{12}" defer><\/script>/);

    const coaHtml = await readBuilt('accounting/coa.html');
    assert.match(coaHtml, /assets\/coa\.css\?v=[0-9a-f]{12}/);
    assert.match(coaHtml, /assets\/coa-tabs\.js\?v=[0-9a-f]{12}" defer><\/script>/);
    assert.match(coaHtml, /assets\/coa-map\.js\?v=[0-9a-f]{12}" defer><\/script>/);

    const monthlyHtml = await readBuilt('accounting/reports/monthly/2026-05.html');
    assert.match(monthlyHtml, /assets\/app\.css\?v=[0-9a-f]{12}/);
    assert.ok(!monthlyHtml.includes('accounting-charts.css'));
    assert.ok(!monthlyHtml.includes('fonts.googleapis.com'));

    const stmtHtml = await readBuilt('archive/statement/202605_test.html');
    assert.match(stmtHtml, /assets\/archive\.css\?v=[0-9a-f]{12}/);
    assert.match(stmtHtml, /assets\/document-tools\.css\?v=[0-9a-f]{12}/);
    assert.ok(!stmtHtml.includes('fonts.googleapis.com'));
    assert.ok(!stmtHtml.includes('IBM+Plex'));
    assert.ok(!stmtHtml.includes('font-maruburi.css'));
    assert.ok(!stmtHtml.includes('hangeul.pstatic.net'));

    const bylawsGuideHtml = await readBuilt('union/bylaws-guide.html');
    assert.match(bylawsGuideHtml, /assets\/bylaws\.css\?v=[0-9a-f]{12}/);
    assert.ok(!bylawsGuideHtml.includes('font-maruburi.css'));
    assert.ok(!bylawsGuideHtml.includes('fonts.googleapis.com'));

    const bylawsFullHtml = await readBuilt('union/bylaws.html');
    assert.match(bylawsFullHtml, /assets\/bylaws\.css\?v=[0-9a-f]{12}/);
    assert.match(bylawsFullHtml, /assets\/document-tools\.css\?v=[0-9a-f]{12}/);
    assert.ok(!bylawsFullHtml.includes('font-maruburi.css'));
    assert.match(bylawsFullHtml, /assets\/portal-core\.js\?v=[0-9a-f]{12}" defer><\/script>/);
    assert.ok(!bylawsFullHtml.includes('data-search="'));
    assert.ok(!bylawsFullHtml.includes('hangeul.pstatic.net'));
    assert.ok(!bylawsFullHtml.includes('fonts.googleapis.com'));

    const bylawsRevFullHtml = await readBuilt('union/bylaws-revision-full.html');
    assert.match(bylawsRevFullHtml, /assets\/bylaws-review\.css\?v=[0-9a-f]{12}/);
    assert.ok(!bylawsRevFullHtml.includes('font-maruburi.css'));
    assert.ok(!bylawsRevFullHtml.includes('hangeul.pstatic.net'));
    assert.match(bylawsRevFullHtml, /data-revision-data-src="bylaws-revision-data\.js\?v=[0-9a-f]{12}"/);
    assert.ok(!bylawsRevFullHtml.includes('id="bylaws-revision-data"'));
    assert.ok(!bylawsRevFullHtml.includes('data-search="'));

    const revDataJs = await readBuilt('union/bylaws-revision-data.js');
    assert.ok(revDataJs.startsWith('window.__UNION_BYLAWS_REVISION_DATA__='));

    // Candidate 06: scroll-driven progress CSS, below-the-fold content-visibility, and shared portal-core
    const studyGuideCss = await readBuilt('assets/study-guide.css');
    assert.match(studyGuideCss, /animation-timeline:\s*scroll\(\)/);
    assert.match(studyGuideCss, /content-visibility:\s*auto/);
    const bylawsCssOut = await readBuilt('assets/bylaws.css');
    assert.match(bylawsCssOut, /content-visibility:\s*auto/);
    const studyGuideJs = await readBuilt('assets/study-guide.js');
    assert.ok(!studyGuideJs.includes('offsetParent'));
    assert.ok(studyGuideJs.includes('UnionPortalCore'));
    const docToolsJs = await readBuilt('assets/document-tools.js');
    assert.ok(docToolsJs.includes('UnionPortalCore'));

    // Every emitted CSS file is minified smaller than source and has balanced braces
    const builtAssetsDir = path.join(siteDir, 'assets');
    for (const name of await fs.readdir(builtAssetsDir)) {
      if (!name.endsWith('.css') || name.endsWith('.min.css')) continue;
      const srcCss = await fs.readFile(path.join(tmpDir, 'web', 'assets', name), 'utf8');
      const outCss = await fs.readFile(path.join(builtAssetsDir, name), 'utf8');
      assert.ok(outCss.length < srcCss.length, `${name} should be minified`);
      let depth = 0;
      let quote: string | null = null;
      for (let i = 0; i < outCss.length; i += 1) {
        const ch = outCss[i]!;
        if (quote) {
          if (ch === '\\') i += 1;
          else if (ch === quote) quote = null;
          continue;
        }
        if (ch === '"' || ch === "'") quote = ch;
        else if (ch === '{') depth += 1;
        else if (ch === '}') depth -= 1;
      }
      assert.equal(depth, 0, `${name} must have balanced braces`);
      assert.equal(quote, null, `${name} must have balanced quotes`);
    }
});

test('toClientLedgerPayload는 memo·unit_bal과 빈 선택 필드를 제거하고 원본 투영을 보존한다', () => {
  const pub = {
    meta: {
      syncedAt: '2026-05-31T10:00:00',
      totalRecords: 2,
      monthsRange: ['2026-05', '2026-05'] as [string, string],
      sanitized: true,
    },
    records: [
      {
        tx_id: 'HQ-2026-901',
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
        inc: 1000000,
        exp: 0,
        unit_bal: 1000000,
        note: '5월 조합비',
        memo: '내부 확인 메모',
      },
      {
        tx_id: 'HQ-2026-902',
        unit: '본부',
        year: 2026,
        ym: '2026-05',
        date: '2026-05-12',
        gubun: '지출',
        gwan: '운영비',
        hang: '회의비',
        mok: '회의 다과',
        exp_type: '식비·다과',
        fund: '일반회계',
        target: '본조',
        attr_ym: '',
        inc: 0,
        exp: 50000,
        unit_bal: 950000,
        note: '',
        memo: '내부 메모 2',
      },
    ],
  };

  const slim = toClientLedgerPayload(pub);
  assert.deepEqual(slim.meta, pub.meta);
  assert.equal(slim.records.length, 2);
  assert.equal('memo' in slim.records[0]!, false);
  assert.equal('unit_bal' in slim.records[0]!, false);
  assert.equal('exp_type' in slim.records[0]!, false);
  assert.equal('exp' in slim.records[0]!, false);
  assert.equal(slim.records[0]!.inc, 1000000);
  assert.equal(slim.records[0]!.note, '5월 조합비');

  assert.equal('inc' in slim.records[1]!, false);
  assert.equal('attr_ym' in slim.records[1]!, false);
  assert.equal('note' in slim.records[1]!, false);
  assert.equal(slim.records[1]!.exp, 50000);
  assert.equal(slim.records[1]!.exp_type, '식비·다과');

  // Source projection untouched
  assert.equal(pub.records[0]!.memo, '내부 확인 메모');
  assert.equal(pub.records[0]!.unit_bal, 1000000);
});

test('회계 대시보드 SSR KPI·집계표, 경량 public_ledger.js, 공통 accounting-widgets.js 연동을 검증한다', async () => {
  const { siteDir } = await getSharedBuiltFixture();
  const readBuilt = (rel: string) => fs.readFile(path.join(siteDir, ...rel.split('/')), 'utf8');

    const dashHtml = await readBuilt('accounting/index.html');
    // Real SSR KPI numbers rendered (no '-' placeholders)
    assert.match(dashHtml, /id="kpi-open"[^>]*>0원<\/div>/);
    assert.match(dashHtml, /id="kpi-inc"[^>]*>1,000,000원<\/div>/);
    assert.match(dashHtml, /id="kpi-exp"[^>]*>120,000원<\/div>/);
    assert.match(dashHtml, /id="kpi-tr"[^>]*>0원<\/div>/);
    assert.match(dashHtml, /id="kpi-end"[^>]*>880,000원<\/div>/);
    assert.match(dashHtml, /id="kpi-end-sub"[^>]*>이월 조정 \+0 · 2건<\/div>/);
    // SSR filter options & summary table
    assert.match(dashHtml, /<option value="2026" selected>2026년<\/option>/);
    assert.match(dashHtml, /<option value="본부">본부<\/option>/);
    assert.match(dashHtml, /<option value="일반회계">일반회계<\/option>/);
    assert.match(dashHtml, /id="summary-tbody">[\s\S]*성명서·리플렛·공고[\s\S]*120,000원/);
    assert.match(dashHtml, /assets\/accounting-widgets\.js\?v=[0-9a-f]{12}" defer><\/script>/);

    // Slim client public_ledger.js excludes memo & unit_bal while public_ledger.json keeps full schema
    const ledgerJs = await readBuilt('accounting/data/public_ledger.js');
    assert.ok(!ledgerJs.includes('"memo"'));
    assert.ok(!ledgerJs.includes('"unit_bal"'));
    assert.ok(ledgerJs.includes('HQ-2026-901'));
    const ledgerJson = await readBuilt('accounting/data/public_ledger.json');
    assert.ok(ledgerJson.includes('"unit_bal"'));

    // Annual report & reports index use shared accounting-widgets.js with zero inline body scripts
    const annualHtml = await readBuilt('accounting/reports/annual/2026.html');
    assert.match(annualHtml, /assets\/accounting-widgets\.js\?v=[0-9a-f]{12}" defer><\/script>/);
    assert.match(annualHtml, /id="annual-waffle"[^>]*data-sync-readout="annual-readout-waffle"/);
    assert.match(annualHtml, /id="annual-exptype"[^>]*data-sync-readout="annual-readout-exptype"/);
    const annualBody = annualHtml.slice(annualHtml.indexOf('<body>'));
    assert.ok(!/<script(?:\s[^>]*)?>[\s\S]+?<\/script>/.test(annualBody.replace(/<script\s[^>]*src="[^"]+"[^>]*><\/script>/g, '')));

    const reportsIdxHtml = await readBuilt('accounting/reports/index.html');
    assert.match(reportsIdxHtml, /assets\/accounting-reports\.css\?v=[0-9a-f]{12}/);
    assert.ok(!reportsIdxHtml.includes('accounting-charts.css'));
    assert.match(reportsIdxHtml, /assets\/accounting-widgets\.js\?v=[0-9a-f]{12}" defer><\/script>/);
    const reportsBody = reportsIdxHtml.slice(reportsIdxHtml.indexOf('<body>'));
    assert.ok(!/<script(?:\s[^>]*)?>[\s\S]+?<\/script>/.test(reportsBody.replace(/<script\s[^>]*src="[^"]+"[^>]*><\/script>/g, '')));

    // Union slice split, preload hints, speculationrules in <head>, SSR ledger & compact waffle cells
    const unionIdxHtml = await readBuilt('union/index.html');
    assert.match(unionIdxHtml, /assets\/union\.css\?v=[0-9a-f]{12}/);
    assert.ok(!unionIdxHtml.includes('archive.css'));
    assert.match(dashHtml, /<link rel="preload" as="script" href="\.\.\/assets\/vendor\/chart\.umd\.min\.js\?v=[0-9a-f]{12}">/);
    assert.match(dashHtml, /<link rel="preload" as="script" href="data\/public_ledger\.js\?v=[0-9a-f]{12}">/);
    const dashHead = dashHtml.slice(0, dashHtml.indexOf('</head>'));
    assert.match(dashHead, /<script type="speculationrules">/);
    const ledgerSsrHtml = await readBuilt('accounting/ledger.html');
    assert.match(ledgerSsrHtml, /id="ledger-tbody" data-ssr-year="2026"/);
    assert.match(ledgerSsrHtml, /HQ-2026-901/);
    assert.match(ledgerSsrHtml, /<link rel="preload" as="script" href="data\/public_ledger\.js\?v=[0-9a-f]{12}">/);
    assert.ok(!/class="waffle-cell"[^>]*data-label=/.test(annualHtml));
});

test('markdown.ts와 shell.ts 공통 헬퍼(URL 정화, 한글 굵게 보정, 잔재 검출, JSON 이스케이프, 날짜 포맷)를 검증한다', () => {
  assert.equal(sanitizeLinkUrl('javascript:alert(1)'), '#');
  assert.equal(sanitizeLinkUrl('//evil.example/a'), '#');
  assert.equal(sanitizeLinkUrl('vbscript:msgbox(1)'), '#');
  assert.equal(sanitizeLinkUrl('data:text/html,<script>'), '#');
  assert.equal(sanitizeLinkUrl('https://example.org/doc'), 'https://example.org/doc');
  assert.equal(sanitizeLinkUrl('./안내/문서.html'), './안내/문서.html');

  const md = createSafeMarkdownIt({ allowBr: true });
  const html = md.render("테스트 **'강조'**의 문장<br>둘째줄 <script>x</script> [나쁜](javascript:alert(1)) [우회](//evil.example/a) [안전](https://example.org)");
  assert.match(html, /<strong>'강조'<\/strong>의/);
  assert.match(html, /<br>/);
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(!/href="javascript:/i.test(html));
  assert.match(html, /href="#"[^>]*>우회<\/a>/);
  assert.match(html, /href="https:\/\/example\.org"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/);

  const residues = findMarkdownSyntaxResidues('짝 없는 **표시와 \\[잔재');
  assert.deepEqual(
    residues.map((r) => r.code),
    ['unbalanced-strong-marker', 'escaped-bracket-residue'],
  );

  const safeJson = serializeJsonForScript({ s: '</script>&>\u2028\u2029' });
  assert.ok(!safeJson.includes('</script>'));
  assert.ok(safeJson.includes('\\u003c/script\\u003e\\u0026\\u003e'));

  assert.equal(formatIsoDate('2026-12-26'), '2026.12.26');
  assert.equal(formatIsoDate('  '), '-');
  assert.equal(formatIsoDate(undefined, '미정'), '미정');
});
