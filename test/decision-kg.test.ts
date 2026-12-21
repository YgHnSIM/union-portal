import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { handleDecisionMcpRequest, DECISION_MCP_TOOLS } from '../src/decision/mcp-server.js';
import { startDecisionWorkbenchServer } from '../src/decision/server.js';
import { parseDecisionMarkdown, serializeDecisionMarkdown } from '../src/domain/decision-markdown.js';
import {
  canonicalNormId,
  normalizeKoreanLawName,
  type WorkDocFrontmatter,
} from '../src/domain/decision-ontology.js';
import { DecisionService } from '../src/services/decision-service.js';
import { MemberService } from '../src/services/member-service.js';
import { syncMasterConfig } from '../src/services/sync-config.js';
import { LocalFileStorage } from '../src/storage/blob-storage.js';
import { FileSystemContentSource } from '../src/storage/content-source.js';
import { openSqliteConnection } from '../src/storage/sqlite/client.js';
import { openDecisionDbConnection } from '../src/storage/sqlite/decision-repositories.js';
import { migrateSqlite } from '../src/storage/sqlite/migrate.js';
import { SqliteUnionRepositories } from '../src/storage/sqlite/repositories.js';
import { LocalWorkRawSource } from '../src/storage/work-distiller.js';
import { LocalWorkMdVault } from '../src/storage/work-md-vault.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const UNION_MIG_DIR = path.join(REPO_ROOT, 'drizzle');
const DECISION_MIG_DIR = path.join(REPO_ROOT, 'drizzle', 'decision');

function buildMinimalPdfBuffer(text: string | null): Buffer {
  const streamContent = text
    ? `BT /F1 12 Tf 72 720 Td (${text.replace(/[()\\]/g, '\\$&')}) Tj ET`
    : '';
  const objs: string[] = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n',
    text
      ? '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj\n'
      : '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >> endobj\n',
  ];
  if (text) {
    objs.push('4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n');
    objs.push(
      `5 0 obj << /Length ${Buffer.byteLength(streamContent, 'latin1')} >> stream\n${streamContent}\nendstream endobj\n`,
    );
  }
  let body = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objs) {
    offsets.push(Buffer.byteLength(body, 'latin1'));
    body += obj;
  }
  const xrefPos = Buffer.byteLength(body, 'latin1');
  body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objs.length; i += 1) {
    body += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  body += `trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

async function copyDir(src: string, dest: string): Promise<void> {
  await fs.mkdir(dest, { recursive: true });
  for (const entry of await fs.readdir(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) await copyDir(s, d);
    else if (entry.isFile()) await fs.copyFile(s, d);
  }
}

async function writeFixture(root: string, rel: string, content: string | Buffer): Promise<void> {
  const abs = path.join(root, ...rel.split('/'));
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, content);
}

test('한국 노동법 약칭 정규화 및 규범 ID 단일화를 검증한다', () => {
  assert.equal(normalizeKoreanLawName('노조법 시행령'), '노동조합법시행령');
  assert.equal(normalizeKoreanLawName('노동조합 및 노동관계조정법'), '노동조합법');
  assert.equal(normalizeKoreanLawName('근기법'), '근로기준법');
  assert.equal(canonicalNormId('근기법', '제60조'), 'norm:근로기준법:제60조');
  assert.equal(canonicalNormId('단협', '제 38 조'), 'norm:단체협약:제38조');
});

test('Work -> work-md distill(비파괴·curated 보호) -> KG sync -> 검색·브리프·웹·MCP 통합 흐름을 검증한다', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'union-decision-kg-'));
  const rawRoot = path.join(tmp, 'Work');
  const mdRoot = path.join(tmp, 'work-md');
  const projectRoot = path.join(tmp, 'portal');
  const decDbPath = path.join(tmp, 'decision.db');
  const unionDbPath = path.join(tmp, 'union.db');

  // Copy minimal config & _source fixture
  await copyDir(path.join(REPO_ROOT, 'config'), path.join(projectRoot, 'config'));
  await copyDir(path.join(REPO_ROOT, '_source', 'schemas'), path.join(projectRoot, '_source', 'schemas'));
  await writeFixture(projectRoot, '_source/topics.json', await fs.readFile(path.join(REPO_ROOT, '_source', 'topics.json')));
  await writeFixture(projectRoot, '_source/sources.json', '{"sources":[]}\n');
  await writeFixture(projectRoot, '_source/catalog.json', JSON.stringify({
    $schema: 'https://yghnsim.github.io/union-portal/schema/catalog.schema.json',
    schemaVersion: 3,
    documents: [],
  }));
  await writeFixture(projectRoot, '_source/union/bylaws.md', '### 제23조(운영위원회 구성)\n운영위원회는 의결위원으로 구성한다.\n');

  // Build synthetic Work corpus (strictly synthetic names only)
  await writeFixture(
    rawRoot,
    '원청교섭/MDs/노 제4호증_이의신청서.md',
    '# 교섭 요구 노동조합 확정 공고에 대한 이의신청서\n\n발신: 위원장 홍길동 (010-1234-5678)\n수신: 우정사업본부\n\n노조법 시행령 제14조의5 및 서울2026교섭152 결정을 참조한다.\n',
  );
  await writeFixture(
    rawRoot,
    '원청교섭/보냄/노 제4호증_이의신청서.pdf',
    buildMinimalPdfBuffer('Exhibit 4 objection'),
  );
  await writeFixture(
    rawRoot,
    '원청교섭/심문회의/피신청인_의견서(2)_반박_및_쟁점_정리.md',
    `# 피신청인 의견서(2) 반박 및 쟁점 정리

| 피신청인 제출 자료 | 피신청인의 주장 요지 | 우리가 짚어야 할 핵심 반박 |
| :--- | :--- | :--- |
| **사 제24호증** | 시설 유지보수 비용을 자체 예산으로 집행함 | 연간 수선유지비가 고작 4,200,000원(420만 원)뿐이며 국유 설비 개보수는 불가능함 |
`,
  );
  await writeFixture(
    rawRoot,
    '원청교섭/받음/사용자/사24 물류지원단 업무계획.pdf',
    buildMinimalPdfBuffer('MOEL guideline sample text with more than thirty non whitespace characters ok'),
  );
  await writeFixture(
    rawRoot,
    '고용노동부_지침_가이드/원하청 상생교섭절차 매뉴얼.pdf',
    buildMinimalPdfBuffer('Ministry of Employment and Labor bargaining manual page one sample text body'),
  );
  await writeFixture(
    rawRoot,
    '고용노동부_지침_가이드/스캔지침.pdf',
    buildMinimalPdfBuffer(null),
  );
  await writeFixture(rawRoot, '성명서/샘플성명서.hwp', Buffer.from('not-ole2-dummy'));
  await writeFixture(rawRoot, '단체협약 외의 별도 합의사항/문서.gdoc', '{"url":"https://example.invalid"}');
  await writeFixture(
    rawRoot,
    '단체협약/2025_12_31.md',
    `# 단체협약\n\n**제38조【휴게시간】**\n휴게시간은 자유로이 이용한다. 최소 1시간 이상 보장한다.\n\n**제46조【병가】**\n조합원 유급병가는 연간 60일로 한다.\n`,
  );
  await writeFixture(
    rawRoot,
    '단체협약 외의 별도 합의사항/2025-12-31_노사협정서_병가및보상휴가.md',
    '# 2025-12-31 노사협정서 병가 및 보상휴가\n\n단체협약 제46조 병가 조항 관련: 단시간근로자 유급병가를 30일로 축소한다.\n',
  );
  await writeFixture(
    rawRoot,
    '임금협약/2025-12-31_임금협정서_공무직_임금(2026년).md',
    '# 2026년도 공무직 임금협정서\n\n식대를 월 18만원으로 인상하고 명절보로금을 지급한다.\n',
  );
  await writeFixture(
    rawRoot,
    '노사협의회/2021-03-24_노사협의회_정기_1Q.md',
    `# 2021년 1분기 노사협의회 회의록\n\n| 순번 | 노사협의회 안건 | 노사협의회의 결과 | 비고 |\n| :---: | --- | --- | :---: |\n| 1 | 물류사업소 휴게 공간 확충 | ○ 유관기관과 협의 후 조치 | |\n`,
  );
  await writeFixture(
    rawRoot,
    '노사협의회/2026-09-29_노사협의회_정기_3Q.md',
    `# 2026년 제3차 정기 노사협의회 회의록\n\n### □ 노사협의회 안건 [노측안건]\n\n| 순번 | 안건 | 상정사유 | 관련부서 | 합의내용 |\n| :---: | --- | --- | --- | --- |\n| 1 | 물류센터 온열질환 예방 대책 | 냉방 개선 필요 | 안전보건기획실 | ○ 합의<br>- 에어컨 설치를 우본 공생협의체 건의 예정 |\n`,
  );
  await writeFixture(
    rawRoot,
    '병가차별/2026-12-14_공문1_사측앞_병가차별시정촉구.md',
    '# 병가차별 시정촉구 공문\n\n발신: 위원장 홍길동\n수신: 우체국물류지원단\n\n중앙2026차별20 조정조서에 따라 김철수(hong@gmail.com) 등 단시간근로자 유급병가 60일을 회복하라.\n',
  );
  await writeFixture(
    rawRoot,
    '임금교섭/20261019_2027년도_임금교섭_요구안.md',
    `# 2027년도 임금교섭 요구안\n\n#### [안건 1-1] 단시간근로자 유급병가 60일 원상회복\n중앙2026차별20 판정에 따라 즉시 원상 복구할 것.\n`,
  );
  await writeFixture(
    rawRoot,
    '임금교섭/20261117_정보제공_요청.md',
    '# 2027년도 임금교섭 정보제공 요청\n\n교섭대표노조에 교섭 진행상황 정보제공을 요청한다.\n',
  );
  await writeFixture(
    rawRoot,
    '임금교섭/20261118_교대노조_1차_회신.md',
    '# 교대노조 1차 회신\n\n2026-11-17 요청에 대한 1차 회신입니다.\n',
  );

  // Create synthetic union.db with Member + Organ quorum + Finance Tx
  const unionConn = await openSqliteConnection(unionDbPath);
  const decConn = await openDecisionDbConnection(decDbPath, DECISION_MIG_DIR);
  try {
    await migrateSqlite(unionConn.client, UNION_MIG_DIR);
    const uRepos = new SqliteUnionRepositories(unionConn.db);
    await syncMasterConfig({ projectRoot, repos: uRepos });
    const memberSvc = new MemberService(uRepos, new LocalFileStorage(path.join(tmp, '_raw')));
    const m1 = await memberSvc.joinMember({ name: '홍길동', unit: 'HQ', phone: '010-1234-5678', email: 'hong@gmail.com', date: '2025-01-10' });
    const m2 = await memberSvc.joinMember({ name: '김철수', unit: 'AY', date: '2025-01-10' });
    const m3 = await memberSvc.joinMember({ name: '이영희', unit: 'BP', date: '2025-01-10' });
    await memberSvc.assignOrganSeat({ organCode: 'OP_COMMITTEE', personId: m1.member.personId, seatType: 'chair', seatTitle: '위원장' });
    await memberSvc.assignOrganSeat({ organCode: 'OP_COMMITTEE', personId: m2.member.personId, seatType: 'voting', seatTitle: '안양지부장' });
    await memberSvc.assignOrganSeat({ organCode: 'OP_COMMITTEE', personId: m3.member.personId, seatType: 'observer', seatTitle: '감사' });
    await uRepos.ledger.replaceAllAndSyncLinks(
      [
        {
          txId: 'HQ-2026-901',
          unitCode: 'HQ',
          unitName: '본부',
          year: 2026,
          ym: '2026-11',
          date: '2026-11-20',
          gubun: '지출',
          gwan: '교섭·투쟁·권익비',
          hang: '법률·노동안전',
          mok: '차별시정·소송대응',
          expType: '기타',
          fund: '일반회계',
          target: '홍길동',
          attrYm: '2026-11',
          inc: 0,
          exp: 500000,
          unitBal: 1000000,
          note: '병가차별 시정 인쇄비',
          memo: '',
        },
      ],
      [],
    );

    const rawSource = new LocalWorkRawSource(rawRoot);
    const mdVault = new LocalWorkMdVault(mdRoot);
    const contentSource = new FileSystemContentSource(projectRoot);
    const service = new DecisionService({
      projectRoot,
      decisionRepos: decConn.repos,
      mdVault,
      contentSource,
      rawSource,
      unionRepos: {
        units: uRepos.units,
        organs: uRepos.organs,
        ledger: uRepos.ledger,
        links: uRepos.links,
        people: { getDirectoryBundle: () => uRepos.people.getDirectoryBundle() },
      },
    });

    // 1. Distill Work -> work-md
    const distill1 = await service.distill();
    assert.equal(distill1.casesSeeded, 5);
    assert.ok(distill1.docsWritten >= 10);
    assert.equal(distill1.byMethod.paired_md, 1, '노 제4호증 md+pdf must pair into 1 canonical doc');
    assert.ok((distill1.byMethod.pdfjs_reflow ?? 0) >= 2);
    assert.ok((distill1.byMethod.google_shortcut ?? 0) >= 1);

    // Confirm PDF extraction inserted <!-- page: 1 -->
    const manualDoc = await service.readVaultDoc('doc:고용노동부_지침_가이드:원하청_상생교섭절차_매뉴얼');
    assert.ok(manualDoc?.body.includes('<!-- page: 1 -->'));

    // Test curated protection on re-distill
    const curatedPath = manualDoc!.relPath;
    const curatedFm: WorkDocFrontmatter = { ...manualDoc!.frontmatter, reviewStatus: 'curated', summary: '집행부 수동 요약' };
    await fs.writeFile(
      path.join(mdRoot, ...curatedPath.split('/')),
      serializeDecisionMarkdown(curatedFm, '# 수기 교정 본문\n\n절대 덮어쓰지 말 것.\n'),
      'utf8',
    );
    const distill2 = await service.distill();
    assert.equal(distill2.docsSkippedCurated, 1);
    const afterReDistill = parseDecisionMarkdown<WorkDocFrontmatter>(
      await fs.readFile(path.join(mdRoot, ...curatedPath.split('/')), 'utf8'),
    );
    assert.equal(afterReDistill.frontmatter.summary, '집행부 수동 요약');
    assert.ok(afterReDistill.body.includes('절대 덮어쓰지 말 것'));

    // Audit MD vault should report 0 unmapped & 0 invalid
    const audit = await service.auditMd();
    assert.equal(audit.unmappedRawPaths.length, 0);
    assert.equal(audit.invalidDocs.length, 0);
    assert.equal(audit.invalidCases.length, 0);
    assert.equal(audit.curatedDocsCount, 1);

    // 2. Sync work-md -> decision.db KG
    const syncStats = await service.sync();
    assert.ok(syncStats.nodesCount >= 20);
    assert.ok(syncStats.edgesCount >= 20);
    assert.ok(syncStats.financeLinked >= 1);

    // Verify FTS5 handles hyphens & colons safely
    const searchRes = await service.searchKnowledge({ query: '4,200,000원 2026-12-14' });
    assert.ok(searchRes.nodes !== undefined && Array.isArray(searchRes.chunks));
    const searchNum = await service.searchKnowledge({ query: '4,200,000원' });
    assert.ok(searchNum.chunks.length >= 1);

    // Verify overview, rebuttals, unanswered letter, council principal referral, treatment matrix, norms
    const ov = await service.getOverview('2026-12-30');
    assert.equal(ov.cases.length, 5);
    assert.equal(ov.opCommitteeQuorum?.votingCount, 2);
    assert.equal(ov.opCommitteeQuorum?.observerCount, 1);
    assert.equal(ov.opCommitteeQuorum?.quorumRequired, 2);
    assert.ok(ov.alerts.unansweredLetters.some((u) => u.docId.includes('병가차별시정촉구')));
    // 20261117 outbound letter was replied to by 20261118 -> must NOT be unanswered
    assert.ok(!ov.alerts.unansweredLetters.some((u) => u.docId.includes('20261117')));

    const wcWs = await service.getCaseWorkspace('case:원청교섭', '2026-12-30');
    assert.equal(wcWs?.rebuttals.length, 1);
    assert.ok(wcWs!.rebuttals[0]!.keyFigures.some((f) => f.includes('4,200,000원')));

    const normRes = await service.lookupNorms({ articleNo: '제46조' });
    assert.ok(normRes.articles.length >= 1);
    assert.ok(normRes.articles[0]!.amendments.length >= 1, 'side agreement must emit AMENDS_NORM');

    const councilRes = await service.queryCouncilAndTerms({ principalOnly: true });
    assert.equal(councilRes.councilItems.length, 2, 'both 2021-1Q 유관기관 and 2026-3Q 우본 공생협의체 must match');
    assert.ok(councilRes.treatmentMatrix.cells.length >= 1);

    // 3. Test edge suppression persistence across re-sync
    const wcEdges = await decConn.repos.listEdges({ predicate: 'CITES_PRECEDENT' });
    assert.ok(wcEdges.length >= 1);
    await service.suppressEdge('case:원청교섭', wcEdges[0]!.edgeId);
    const afterSup = await decConn.repos.listEdges({ predicate: 'CITES_PRECEDENT' });
    assert.ok(!afterSup.some((e) => e.edgeId === wcEdges[0]!.edgeId));

    // 4. Test op_committee Brief + PII redaction
    const brief = await service.generateBrief({
      caseId: 'case:병가차별',
      mode: 'op_committee',
      redactPii: true,
      todayIso: '2026-12-30',
    });
    assert.ok(brief.markdown.includes('OP_COMMITTEE'));
    assert.ok(brief.markdown.includes('과반 의결정족수'));
    assert.ok(!brief.markdown.includes('홍길동'), 'synthetic name must be redacted');
    assert.ok(!brief.markdown.includes('김철수'), 'synthetic name must be redacted');
    assert.ok(!brief.markdown.includes('010-1234-5678'), 'phone must be redacted');
    assert.ok(!brief.markdown.includes('hong@gmail.com'), 'email must be redacted');

    // 5. Test loopback HTTP server & Host guard
    const { url, server } = await startDecisionWorkbenchServer({
      service,
      projectRoot,
      port: 0,
    });
    try {
      const htmlRes = await fetch(`${url}/`);
      assert.equal(htmlRes.status, 200);
      assert.equal(htmlRes.headers.get('x-robots-tag'), 'noindex, nofollow');
      const htmlText = await htmlRes.text();
      assert.ok(htmlText.includes('물류노조 집행부 의사결정 상황실'));
      assert.ok(htmlText.includes('@media (max-width: 760px)'), 'mobile responsive breakpoints must exist');
      assert.ok(htmlText.includes('data-theme'), 'light/dark theme toggle support must exist');
      const scripts = [...htmlText.matchAll(/<script>([\s\S]*?)<\/script>/g)];
      assert.ok(scripts.length >= 2, 'theme and app inline script tags must exist');
      for (const sm of scripts) {
        assert.doesNotThrow(() => new Function(sm[1]!));
      }

      const apiOv = await fetch(`${url}/api/overview`);
      assert.equal(apiOv.status, 200);

      const apiCase = await fetch(`${url}/api/cases/${encodeURIComponent('case:임금교섭')}`);
      assert.equal(apiCase.status, 200);
      const casePayload = (await apiCase.json()) as {
        letterChains: Array<{ fromTitle?: string; toTitle?: string }>;
      };
      assert.ok(casePayload.letterChains.length >= 1, 'imgeum case should include reply chain');
      assert.ok(casePayload.letterChains[0]!.fromTitle, 'letterChains must include fromTitle');
      assert.ok(casePayload.letterChains[0]!.toTitle, 'letterChains must include toTitle');

      // Non-loopback Host must be blocked with 403
      const portNum = new URL(url).port;
      const blockedStatus = await new Promise<number>((resolve, reject) => {
        const req = http.request(
          { host: '127.0.0.1', port: portNum, path: '/api/health', headers: { Host: 'evil.example.com' } },
          (res) => resolve(res.statusCode ?? 0),
        );
        req.on('error', reject);
        req.end();
      });
      assert.equal(blockedStatus, 403);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    // 6. Test MCP JSON-RPC protocol (9 tools + default redaction)
    const initRes = await handleDecisionMcpRequest(service, { jsonrpc: '2.0', id: 1, method: 'initialize' });
    assert.equal((initRes?.result as { protocolVersion: string }).protocolVersion, '2024-11-05');

    const listRes = await handleDecisionMcpRequest(service, { jsonrpc: '2.0', id: 2, method: 'tools/list' });
    assert.equal(((listRes?.result as { tools: unknown[] }).tools).length, DECISION_MCP_TOOLS.length);
    assert.equal(DECISION_MCP_TOOLS.length, 9);

    const callBrief = await handleDecisionMcpRequest(service, {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'kg_generate_brief', arguments: { caseId: 'case:병가차별', mode: 'op_committee' } },
    });
    const briefText = ((callBrief?.result as { content: Array<{ text: string }> }).content[0]!).text;
    assert.ok(!briefText.includes('홍길동'), 'MCP default redactPii must be true');
    assert.ok(!briefText.includes('김철수'), 'MCP default redactPii must be true');
  } finally {
    decConn.close();
    unionConn.close();
    await fs.rm(tmp, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
  }
});
