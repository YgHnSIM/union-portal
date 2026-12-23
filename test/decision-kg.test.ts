import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { handleDecisionMcpRequest, DECISION_MCP_TOOLS } from '../src/decision/mcp-server.js';
import { startDecisionWorkbenchServer } from '../src/decision/server.js';
import { DecisionWorkbench, InMemoryDecisionWorkbenchStore } from '../src/decision/workbench.js';
import { handleDecisionWorkbenchRequest } from '../src/decision/workbench-router.js';
import {
  buildSha256DateIndex,
  inheritConfirmedDate,
  mergeVaultDocUpdate,
} from '../src/domain/decision-distill.js';
import {
  buildCaseBriefingView,
  buildRebuttalMatrix,
  detectActionAlerts,
  evaluateGraphSemanticAudit,
  extractSubgraph,
  redactKgNode,
  redactVaultDoc,
  renderDecisionBrief,
  type BriefInputData,
} from '../src/domain/decision-engine.js';
import {
  extractCbaAmendments,
  extractCoreKeyTakeaway,
  extractDateFromTextOrName,
  extractDateWithCandidates,
  extractEffectiveOnFromClause,
  extractTreatmentTermsFromAgreement,
  inferCaseIdsFromText,
  inferLetterCounterparty,
  inferLetterReplyLinks,
  isIgnorableRawAsset,
  parseDecisionMarkdown,
  serializeDecisionMarkdown,
} from '../src/domain/decision-markdown.js';
import { extractGraphFromVaultDocs } from '../src/domain/decision-projector.js';
import {
  parseYamlFrontmatter,
  serializeYamlFrontmatter,
} from '../src/domain/frontmatter.js';
import {
  buildActionNodeProps,
  canonicalNormId,
  normalizeKoreanLawName,
  resolveAllCaseSpecs,
  validateCaseDossierFrontmatter,
  validateWorkDocFrontmatter,
  type CaseDossierRecord,
  type KgEdge,
  type KgNode,
  type VaultDocRecord,
  type WorkDocFrontmatter,
} from '../src/domain/decision-ontology.js';
import {
  signTimestampedHttpSyncRequest,
  verifyTimestampedHttpSyncRequest,
} from '../src/domain/sync-auth.js';
import { renderDecisionWorkbenchHtml } from '../src/decision/ui.js';
import { pushDecisionToCloud, signDecisionSyncPayload } from '../src/services/decision-cloud-push.js';
import { DecisionService } from '../src/services/decision-service.js';
import { MemberService } from '../src/services/member-service.js';
import { syncMasterConfig } from '../src/services/sync-config.js';
import { LocalFileStorage } from '../src/storage/blob-storage.js';
import {
  FileSystemContentSource,
  InMemoryContentSource,
} from '../src/storage/content-source.js';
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
    assert.ok(brief.markdown.includes('운영위원회'));
    assert.ok(!brief.markdown.includes('OP_COMMITTEE'));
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

    // 6. Test MCP JSON-RPC protocol (14 tools + default redaction)
    const initRes = await handleDecisionMcpRequest(service, { jsonrpc: '2.0', id: 1, method: 'initialize' });
    assert.equal((initRes?.result as { protocolVersion: string }).protocolVersion, '2024-11-05');

    const listRes = await handleDecisionMcpRequest(service, { jsonrpc: '2.0', id: 2, method: 'tools/list' });
    assert.equal(((listRes?.result as { tools: unknown[] }).tools).length, DECISION_MCP_TOOLS.length);
    assert.equal(DECISION_MCP_TOOLS.length, 14);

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

function makeSyntheticAgreement(
  id: string,
  title: string,
  docRole: 'wage_agreement' | 'side_agreement',
  issuedOn: string,
  body: string,
): VaultDocRecord {
  return {
    relPath: `docs/규범/${docRole === 'wage_agreement' ? '임금협약' : '별도합의'}/sample.md`,
    frontmatter: {
      id,
      title,
      vaultAxis: '규범',
      sourceFolder: docRole === 'wage_agreement' ? '임금협약' : '단체협약 외의 별도 합의사항',
      caseIds: [],
      topicIds: [],
      docRole,
      issuedOn,
      datePrecision: 'exact_day',
      caseNumbers: [],
      repliesTo: [],
      citesNorms: [],
      citesPrecedents: [],
      extractMethod: 'paired_md',
      reviewStatus: 'auto',
      summary: title,
      rawArtifacts: [],
      distilledAt: '2026-12-22T00:00:00Z',
    },
    body,
  };
}

test('처우 시계열 추출은 조문별 적용범위를 준수하고 가족수당 오연결·동일연도 덮어쓰기·미합의 오탐을 방지한다', () => {
  // 1. 2025-12-31 정규직 임금협정서 구조: 제8조가 제2조·제4조·제5조만 공무직·기간제에 확대 적용
  const reg2025 = makeSyntheticAgreement(
    'doc:임금협약:2025-12-31_임금협정서_정규직_임금및근로조건(2025년)',
    '2025년도 정규직 임금 및 2026년도 근로조건 개선에 관한 협정서',
    'wage_agreement',
    '2025-12-31',
    `# 2025년도 정규직 임금 및 2026년도 근로조건 개선에 관한 협정서

- **체결일**: 2025. 12. 31.
- **원본 파일명**: \`sample.pdf\`

## 노사협정서

### 전문
(재)가상지원단과 가상노동조합은 2025년도 정규직 임금 및 근로조건에 대해서 다음과 같이 협정한다.

### - 다 음 -

**제1조(기본연봉)** ① 2025년 정규직 임금인상은 기본급을 3% 인상한다.
② 재직 중인 직원에 대하여 월 80만원을 기본급에서 직무급으로 전환한다. 직무급으로 전환된 금액은 통상임금, 평균임금, 경영평가성과급 산정 시 포함한다.
③ 제1항 지급 대상은 재직자(2025. 6. 30.자 정년퇴직 후 촉탁직으로 전환된 자 포함)에 한한다.

**제2조(출산축하금)** 출산축하금을 복지포인트로 지급한다.
1. 첫째자녀: 100만원

**제3조(가족수당)** 가족수당을 다음 각 호의 금액과 같이 가산하여 지급한다.
1. 첫째자녀: 2만원
2. 둘째자녀: 1만원
3. 셋째자녀 이후: 1만원

**제4조(장기재직휴가)** 장기재직휴가를 신설한다.
1. 10년 이상 재직자: 5일

**제8조(적용범위)** 본 합의서 내용 중 제2조, 제4조 및 제5조는 정규직 외 공무직, 입사 후 3개월 이상 근무한 기간제근로자에게도 적용한다.

**제9조(적용시기)** 본 합의서 내용 중 제1조를 제외한 내용은 2026. 1. 1.자로 적용한다.

## 서명
| 이사장 홍길동 | 위원장 김철수 |
`,
  );
  const terms2025 = extractTreatmentTermsFromAgreement(reg2025);
  const fam2025 = terms2025.filter((t) => t.termCategory === '가족수당');
  assert.deepEqual(
    fam2025.map((t) => t.employmentGroup),
    ['정규직'],
    '가족수당은 제8조 확대적용 제외 조항이므로 정규직 단독이어야 한다',
  );
  assert.ok(fam2025[0]!.scopeNote?.includes('제8조'));
  assert.ok(fam2025[0]!.scopeNote?.includes('제외'));
  assert.ok(fam2025[0]!.excerpt.includes('첫째자녀: 2만원'), '조문 내 번호 호(號)가 보존되어야 한다');

  const birthGroups = terms2025
    .filter((t) => t.termCategory === '출산축하금')
    .map((t) => t.employmentGroup)
    .sort();
  const leaveGroups = terms2025
    .filter((t) => t.termCategory === '장기재직휴가')
    .map((t) => t.employmentGroup)
    .sort();
  assert.deepEqual(birthGroups, ['공무직', '기간제', '정규직']);
  assert.deepEqual(leaveGroups, ['공무직', '기간제', '정규직']);

  assert.deepEqual(
    terms2025.filter((t) => t.termCategory === '기본연봉').map((t) => t.employmentGroup),
    ['정규직'],
  );
  assert.deepEqual(
    terms2025.filter((t) => t.termCategory === '직무수당').map((t) => t.employmentGroup),
    ['정규직'],
  );
  assert.equal(
    terms2025.filter((t) => t.termCategory === '성과급평균임금').length,
    0,
    '직무급 전환 문구의 평균임금·경영평가성과급 나열은 성과급평균임금으로 오탐되면 안 된다',
  );

  // 2. 동일 연도 2022 공무직("국제정규직" + 유급병가 일액 미공제) vs 2022 정규직(가족수당·병가) 분리
  const gong2022 = makeSyntheticAgreement(
    'doc:임금협약:2022-02-22_노사합의서_공무직_임금(2022년)',
    '2022년도 노사합의서 [공무직]',
    'wage_agreement',
    '2022-02-22',
    `# 2022년도 노사합의서 [공무직]

## 노사합의서

### - 다 음 -

1. 공무직근로자 보수표 기본연봉을 인상한다.
※ 단시간근로자의 경우는 통상근로자 보수에 비례하여 지급한다.
4. 가족수당 지급 시 둘째자녀 가족수당 가산금으로 매월 4만원을 지급한다.
5. 입사 후 3개월이 지난 시점부터 직무수당과 가족수당을 지급한다. 단 단시간근로자의 직무수당과 가족수당지급은 소정근로시간에 비례해서 지급한다.
8. 국제직 중 사무장 직무 수행 근로자는 국제정규직 정원확보 후 배치할 때까지 직무수당을 21만원으로 한다.
9. 유급병가를 사용할 경우 식비, 근속수당, 직무수당, 가족수당에서 일액을 감하지 아니한다.
`,
  );
  const reg2022 = makeSyntheticAgreement(
    'doc:단체협약 외의 별도 합의사항:2022-03-25_노사합의서_정규직_임금(가족수당및병가)',
    '2022년도 노사합의서 (정규직)',
    'side_agreement',
    '2022-03-25',
    `# 2022년도 노사합의서 (정규직)

## 본문
1. 가족수당 지급 시 둘째자녀 가족수당 가산금으로 매월 4만원을 지급한다.
2. 유급병가를 사용할 경우 식비, 근속수당, 직무수당, 가족수당, 성과연봉에서 일액을 감하지 아니한다.
`,
  );
  const termsGong2022 = extractTreatmentTermsFromAgreement(gong2022);
  const termsReg2022 = extractTreatmentTermsFromAgreement(reg2022);
  assert.equal(
    termsGong2022.filter((t) => t.employmentGroup === '정규직').length,
    0,
    '국제정규직 언급으로 정규직이 오염되면 안 된다',
  );
  assert.equal(
    termsGong2022.filter((t) => t.termCategory === '식대·정액급식비').length,
    0,
    '유급병가 일액 미공제 문구는 식대·정액급식비로 오탐되면 안 된다',
  );
  assert.equal(
    termsReg2022.filter((t) => t.termCategory === '식대·정액급식비').length,
    0,
  );
  const gongFamId = termsGong2022.find((t) => t.termCategory === '가족수당' && t.employmentGroup === '공무직')?.termId;
  const regFamId = termsReg2022.find((t) => t.termCategory === '가족수당' && t.employmentGroup === '정규직')?.termId;
  assert.ok(gongFamId && regFamId && gongFamId !== regFamId);
  assert.notEqual(
    gongFamId,
    termsReg2022.find((t) => t.termCategory === '가족수당')?.termId,
  );

  // 3. 2열 협의결과표: 미합의/현행유지/추후논의 제외 및 "공무직과 동일하게" 비교 표현 오염 방지
  const pendingTable = makeSyntheticAgreement(
    'doc:단체협약 외의 별도 합의사항:2025-02-28_노사협정서_근로조건협의결과',
    '노사협정서 (근로조건에 관한 사항)',
    'side_agreement',
    '2025-02-28',
    `## 협의 결과

| 협 의(안) | 협의 결과 |
| :--- | :--- |
| ○ 식비를 현 14만원에서 20만원으로 인상 | ○ 현행유지 |
| ○ 소포위탁팀장 직무수당 개편 | ○ 추후논의 |
| ○ 무사고 보로금 확대 | ○ 수용 곤란 |
`,
  );
  assert.equal(extractTreatmentTermsFromAgreement(pendingTable).length, 0);

  const agreedTable = makeSyntheticAgreement(
    'doc:단체협약 외의 별도 합의사항:2024-02-05_노사협정서_일반정규직_복리후생',
    '노사협정서 (일반정규직)',
    'side_agreement',
    '2024-02-05',
    `## 협의 결과

| 안 건 | 협의 결과 |
| :--- | :--- |
| **<조합측>**<br>○ 정규직과 공무직 복지수준 차별해소<br>- 공무직 복지포인트 정규직과 동일하게 적용<br>- 정규직 명절보로금 공무직과 동일하게 지급액 상향 (연 110만원) | **<합의>**<br>- 정규직과 동일하게 복지포인트를 배정한다.<br>- 총 인건비 내에서 명절보로금을 공무직과 동일하게 지급하되 3년에 걸쳐 상향한다. |
`,
  );
  const agreedTerms = extractTreatmentTermsFromAgreement(agreedTable);
  assert.deepEqual(
    agreedTerms.filter((t) => t.termCategory === '명절보로금').map((t) => t.employmentGroup),
    ['정규직'],
  );
  assert.deepEqual(
    agreedTerms.filter((t) => t.termCategory === '복지포인트').map((t) => t.employmentGroup),
    ['공무직'],
  );
});

test('클라우드 UI 모드 렌더링 및 HMAC 청크 푸시 프로토콜을 검증한다', async () => {
  const cloudHtml = renderDecisionWorkbenchHtml({ mode: 'cloud' });
  assert.ok(cloudHtml.includes('비공개 클라우드'));
  assert.ok(cloudHtml.includes('id="authGate"'));
  assert.ok(cloudHtml.includes('id="btnLogout"'));
  assert.ok(!cloudHtml.includes('id="btnDistill"'));
  assert.ok(!cloudHtml.includes('id="btnSync"'));
  const scripts = [...cloudHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.ok(scripts.length >= 2);
  for (const sm of scripts) {
    assert.doesNotThrow(() => new Function(sm[1]!));
  }

  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'union-cloud-push-'));
  const decConn = await openDecisionDbConnection(path.join(tmp, 'decision.db'), DECISION_MIG_DIR);
  const mdRoot = path.join(tmp, 'work-md');
  const mdVault = new LocalWorkMdVault(mdRoot);
  try {
    const sampleDoc = makeSyntheticAgreement(
      'doc:임금협약:2025-12-31_샘플',
      '샘플 임금협정서',
      'wage_agreement',
      '2025-12-31',
      '# 샘플\n본문 텍스트입니다.\n',
    );
    await mdVault.writeDoc(sampleDoc);
    await decConn.repos.replaceGraph({
      nodes: [
        {
          nodeId: 'case:원청교섭',
          kind: 'case',
          label: '원청교섭',
          caseId: 'case:원청교섭',
          summary: '테스트',
          props: {},
          origin: 'curated',
          updatedAt: '2026-12-22T00:00:00Z',
        },
      ],
      edges: [],
      chunks: [
        {
          chunkId: 'c1',
          docNodeId: sampleDoc.frontmatter.id,
          relPath: sampleDoc.relPath,
          pageNo: 1,
          headingPath: '샘플',
          content: '본문 텍스트입니다.',
        },
      ],
      stats: {
        syncedAt: '2026-12-22T00:00:00Z',
        docsCount: 1,
        casesCount: 1,
        nodesCount: 1,
        edgesCount: 0,
        chunksCount: 1,
        portalLinked: 0,
        financeLinked: 0,
      },
    });

    const calledEndpoints: string[] = [];
    const secret = 'test-secret-key';
    const capturedHashes: Record<string, string> = {};
    const mockFetch: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      calledEndpoints.push(url.pathname);
      const headers = new Headers(init?.headers);
      const ts = headers.get('X-Decision-Sync-Timestamp') ?? '';
      const sig = headers.get('X-Decision-Sync-Signature') ?? '';
      const rawBody = String(init?.body ?? '');
      assert.equal(
        await verifyTimestampedHttpSyncRequest(secret, ts, 'POST', url.pathname, rawBody, sig, Number(ts)),
        true,
        `METHOD+PATH HMAC must verify for ${url.pathname}`,
      );
      if (url.pathname === '/api/sync/begin') {
        return new Response(
          JSON.stringify({ ok: true, schemaVersion: 2, existingDocHashes: {}, prevRedactedMode: null }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.pathname === '/api/sync/docs') {
        const parsed = JSON.parse(rawBody) as { docs: Array<{ doc: VaultDocRecord; contentSha256: string }> };
        for (const item of parsed.docs) capturedHashes[item.doc.frontmatter.id] = item.contentSha256;
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const pushStatePath = path.join(tmp, 'data', 'local', 'cloud-push-state.json');

    // dryRun performs zero network calls and zero push-state writes
    const dryRes = await pushDecisionToCloud({
      projectRoot: tmp,
      decisionRepos: decConn.repos,
      mdVault,
      opCommitteeQuorum: { votingCount: 9, observerCount: 2, quorumRequired: 5 },
      baseUrl: 'https://example.pages.dev',
      secret,
      dryRun: true,
      fetchImpl: mockFetch,
    });
    assert.equal(dryRes.dryRun, true);
    assert.equal(calledEndpoints.length, 0);
    await assert.rejects(() => fs.access(pushStatePath));

    // 1st live push: docs BEFORE chunks, writes cloud-push-state.json
    const res = await pushDecisionToCloud({
      projectRoot: tmp,
      decisionRepos: decConn.repos,
      mdVault,
      opCommitteeQuorum: { votingCount: 9, observerCount: 2, quorumRequired: 5 },
      baseUrl: 'https://example.pages.dev',
      secret,
      fetchImpl: mockFetch,
    });
    assert.deepEqual(calledEndpoints, [
      '/api/sync/begin',
      '/api/sync/docs',
      '/api/sync/chunks',
      '/api/sync/nodes',
      '/api/sync/commit',
    ]);
    assert.equal(res.nodesCount, 1);
    assert.equal(res.chunksCount, 1);
    assert.equal(res.docsCount, 1);
    assert.equal(res.changedDocsCount, 1);
    assert.equal(res.skippedUnchangedDocsCount, 0);
    assert.equal(res.requestsSent, 5);
    const savedState = JSON.parse(await fs.readFile(pushStatePath, 'utf8')) as { lastPushedSyncRunId: string };
    assert.equal(savedState.lastPushedSyncRunId, res.syncToken);

    // 2nd push with matching existingDocHashes skips /docs & /chunks
    const secondEndpoints: string[] = [];
    const res2 = await pushDecisionToCloud({
      projectRoot: tmp,
      decisionRepos: decConn.repos,
      mdVault,
      opCommitteeQuorum: null,
      baseUrl: 'https://example.pages.dev',
      secret,
      fetchImpl: async (input) => {
        const url = new URL(String(input));
        secondEndpoints.push(url.pathname);
        if (url.pathname === '/api/sync/begin') {
          return new Response(
            JSON.stringify({ ok: true, schemaVersion: 2, existingDocHashes: capturedHashes, prevRedactedMode: false }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });
    assert.deepEqual(secondEndpoints, ['/api/sync/begin', '/api/sync/nodes', '/api/sync/commit']);
    assert.equal(res2.changedDocsCount, 0);
    assert.equal(res2.skippedUnchangedDocsCount, 1);

    // Redact mode flip (false -> true) forces resend and scrubs synthetic PII
    const piiDoc: VaultDocRecord = {
      ...sampleDoc,
      frontmatter: {
        ...sampleDoc.frontmatter,
        id: 'doc:임금협약:2025-12-31_샘플',
        title: '홍길동 임금협정서',
        sender: '홍길동',
      },
      body: '연락처 010-1234-5678 홍길동',
    };
    await mdVault.writeDoc(piiDoc, { force: true });
    let resentDocsBody = '';
    const resFlip = await pushDecisionToCloud({
      projectRoot: tmp,
      decisionRepos: decConn.repos,
      mdVault,
      opCommitteeQuorum: null,
      baseUrl: 'https://example.pages.dev',
      secret,
      redactPii: true,
      directoryBundle: {
        people: [{ personId: 'M-9001', kind: 'member', name: '홍길동', phone: '010-1234-5678', email: '', status: 'active', note: '' }],
        aliases: [],
        privacy: { forbiddenNames: ['홍길동'], targetMask: {}, exactNoteReplacements: {} },
      },
      fetchImpl: async (input, init) => {
        const url = new URL(String(input));
        if (url.pathname === '/api/sync/begin') {
          return new Response(
            JSON.stringify({ ok: true, schemaVersion: 2, existingDocHashes: capturedHashes, prevRedactedMode: false }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.pathname === '/api/sync/docs') resentDocsBody = String(init?.body ?? '');
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });
    assert.equal(resFlip.changedDocsCount, 1);
    assert.ok(!resentDocsBody.includes('홍길동'));
    assert.ok(!resentDocsBody.includes('010-1234-5678'));

    // 409 Conflict aborts immediately (1 request)
    let conflictCalls = 0;
    await assert.rejects(
      () =>
        pushDecisionToCloud({
          decisionRepos: decConn.repos,
          mdVault,
          opCommitteeQuorum: null,
          baseUrl: 'https://example.pages.dev',
          secret,
          fetchImpl: async () => {
            conflictCalls += 1;
            return new Response(JSON.stringify({ error: 'schema mismatch' }), {
              status: 409,
              headers: { 'Content-Type': 'application/json' },
            });
          },
        }),
      /409/,
    );
    assert.equal(conflictCalls, 1);

    // Transient 502 retries and succeeds
    let beginAttempts = 0;
    const resRetry = await pushDecisionToCloud({
      decisionRepos: decConn.repos,
      mdVault,
      opCommitteeQuorum: null,
      baseUrl: 'https://example.pages.dev',
      secret,
      retryDelayMs: 1,
      fetchImpl: async (input) => {
        const url = new URL(String(input));
        if (url.pathname === '/api/sync/begin') {
          beginAttempts += 1;
          if (beginAttempts === 1) {
            return new Response(JSON.stringify({ error: 'bad gateway' }), {
              status: 502,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return new Response(
            JSON.stringify({ ok: true, schemaVersion: 2, existingDocHashes: capturedHashes, prevRedactedMode: false }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });
    assert.equal(beginAttempts, 2);
    assert.ok(resRetry.requestsSent >= 4);
  } finally {
    decConn.close();
    await fs.rm(tmp, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
  }
});

test('공문 회신 연결은 상대방을 일치시키고 주 사안 우선·타 폴더 인용·2차 재요청 연쇄 해소를 처리한다', () => {
  // 1. 주 사안 폴더 우선 보존 (사전순 왜곡 방지)
  const inferred = inferCaseIdsFromText(
    '임금교섭',
    '2027년도 임금교섭 진행 상황 정보제공 요청',
    '단시간근로자 유급병가 60일 회복과 퇴직자 미사용 연차수당 안건 포함',
  );
  assert.equal(inferred[0], 'case:임금교섭');
  assert.ok(inferred.includes('case:병가차별'));
  assert.ok(inferred.includes('case:연차수당'));

  const makeLetter = (params: {
    id: string;
    title: string;
    sourceFolder: string;
    caseIds: string[];
    docRole: 'official_sent' | 'official_received';
    submittedBy: 'union' | 'employer';
    issuedOn: string;
    sender?: string | null;
    receiver?: string | null;
    body: string;
  }): VaultDocRecord => ({
    relPath: `docs/사안/${params.sourceFolder}/${params.id}.md`,
    frontmatter: {
      id: params.id,
      title: params.title,
      vaultAxis: '사안',
      sourceFolder: params.sourceFolder,
      caseIds: params.caseIds,
      topicIds: [],
      docRole: params.docRole,
      submittedBy: params.submittedBy,
      sender: params.sender ?? null,
      receiver: params.receiver ?? null,
      issuedOn: params.issuedOn,
      datePrecision: 'exact_day',
      caseNumbers: [],
      repliesTo: [],
      citesNorms: [],
      citesPrecedents: [],
      extractMethod: 'paired_md',
      reviewStatus: 'auto',
      summary: params.title,
      rawArtifacts: [],
      distilledAt: '2026-12-22T00:00:00Z',
    },
    body: params.body,
  });

  const sentRep = makeLetter({
    id: 'doc:임금교섭:20261117_의견수렴_요청',
    title: '물류노동조합 공문 (교섭대표노조 앞)',
    sourceFolder: '임금교섭',
    caseIds: ['case:병가차별', 'case:임금교섭'],
    docRole: 'official_sent',
    submittedBy: 'union',
    issuedOn: '2026-11-17',
    body: '수신: 교섭대표노동조합위원장\n제목: 진행 상황 정보제공 및 의견수렴 요청\n사측 제시안 공유 요청',
  });
  const sentEmp1 = makeLetter({
    id: 'doc:임금교섭:20261117_협조_요청',
    title: '물류노동조합 공문 (사측 앞)',
    sourceFolder: '임금교섭',
    caseIds: ['case:병가차별', 'case:임금교섭'],
    docRole: 'official_sent',
    submittedBy: 'union',
    issuedOn: '2026-11-17',
    body: '수신: 우체국물류지원단이사장\n제목: 진행 상황 정보제공 협조 요청',
  });
  // 회신이 다른 폴더(병가차별)에 있어도 상대방·caseIds 교집합으로 연결되는지 함께 검증
  const recvRep = makeLetter({
    id: 'doc:병가차별:20261118_교대노조_1차_회신',
    title: '교섭대표노조 공문 (1차 회신)',
    sourceFolder: '병가차별',
    caseIds: ['case:임금교섭'],
    docRole: 'official_received',
    submittedBy: 'union',
    issuedOn: '2026-11-18',
    sender: '우체국물류지원단노동조합위원장',
    body: '교섭대표노동조합으로서 진행과정을 공유합니다.',
  });
  const sentEmp2 = makeLetter({
    id: 'doc:임금교섭:20261130_2차공문_재요청',
    title: '물류노동조합 2차 공문 (사측 앞)',
    sourceFolder: '임금교섭',
    caseIds: ['case:임금교섭'],
    docRole: 'official_sent',
    submittedBy: 'union',
    issuedOn: '2026-11-30',
    body: '문서번호: 물류노조2026-52호\n수신: 우체국물류지원단이사장\n2. 관련: 2026. 11. 17. 협조 요청 재요청',
  });
  const recvEmp = makeLetter({
    id: 'doc:임금교섭:20261130_사측_회신',
    title: '우체국물류지원단 공문 (임금교섭 일정 등 회신)',
    sourceFolder: '임금교섭',
    caseIds: ['case:임금교섭'],
    docRole: 'official_received',
    submittedBy: 'employer',
    issuedOn: '2026-11-30',
    body: '발신명의: 우체국물류지원단 이사장\n1. 물류노조2026-52호 (2026.11.30.) 관련\n교섭대표노동조합에 요청할 사안입니다.',
  });
  const sentDec14 = makeLetter({
    id: 'doc:병가차별:20261214_공문1_사측앞',
    title: '공문1 사측앞 병가차별시정촉구',
    sourceFolder: '병가차별',
    caseIds: ['case:병가차별', 'case:임금교섭'],
    docRole: 'official_sent',
    submittedBy: 'union',
    issuedOn: '2026-12-14',
    body: '수신: 우체국물류지원단이사장',
  });

  assert.equal(inferLetterCounterparty(sentRep), 'rep_union');
  assert.equal(inferLetterCounterparty(sentEmp1), 'employer');
  assert.equal(inferLetterCounterparty(recvRep), 'rep_union');
  assert.equal(inferLetterCounterparty(recvEmp), 'employer');

  const links = inferLetterReplyLinks([sentRep, sentEmp1, recvRep, sentEmp2, recvEmp, sentDec14]);
  const byRecv = (id: string) => links.filter((l) => l.recvDocId === id).map((l) => l.sentDocId);

  assert.deepEqual(byRecv(recvRep.frontmatter.id), [sentRep.frontmatter.id]);
  assert.ok(byRecv(recvEmp.frontmatter.id).includes(sentEmp2.frontmatter.id));
  assert.ok(byRecv(recvEmp.frontmatter.id).includes(sentEmp1.frontmatter.id));
  assert.ok(!links.some((l) => l.sentDocId === sentDec14.frontmatter.id));
});

test('근로시간면제 처우 제외·AMENDS_NORM 정밀화·본문 일자 복원·Asset 이미지 제외를 검증한다', () => {
  // 1. 근로시간면제한도협약서는 처우 시계열 0건 & AMENDS_NORM 0건
  const timeoffDoc = makeSyntheticAgreement(
    'doc:단체협약 외의 별도 합의사항:2023-12-28_근로시간면제한도협약서',
    '근로시간면제한도 협약서',
    'side_agreement',
    '2023-12-28',
    '# 근로시간면제한도 협약서\n\n**제1조 (근로시간면제 한도)** 노조법 제24조 제4항에 따라 연간 11,000시간 이내로 한다.\n**제3조 (유급인정 범위 및 처우)** 실적시간을 계산한다.\n',
  );
  assert.equal(extractTreatmentTermsFromAgreement(timeoffDoc).length, 0);
  assert.deepEqual(extractCbaAmendments(timeoffDoc.frontmatter.title, timeoffDoc.body), []);

  // 2. AMENDS_NORM은 단체협약/단협 명시 조문만 추출 (징계양정세칙·자체 제N조 배제)
  const amendBody = `| 안 건 | 협의 결과 |\n| :--- | :--- |\n| 단체협약(2023.12.28.) 제41조(유급휴일) 개정 | <합의> |\n| 징계양정세칙 제12조 개정(안) | <합의> |\n제1조(목적) 본 합의는 근로기준법 제56조에 따른다.`;
  assert.deepEqual(
    extractCbaAmendments('노사협정서 (일반정규직)', amendBody),
    ['norm:단체협약:제41조'],
  );
  assert.deepEqual(
    extractCbaAmendments('2021-01-29_보충협약서_단체협약_근무제도변경(제40조)', '본문 없음'),
    ['norm:단체협약:제40조'],
  );

  // 3. 본문 일자 복원 & 취업규칙 개정연혁 날짜 배제
  assert.deepEqual(
    extractDateFromTextOrName('사_제11호증_결정서', '| **결 정 일** | 2026. 9. 14. |'),
    { issuedOn: '2026-09-14', datePrecision: 'exact_day' },
  );
  assert.deepEqual(
    extractDateFromTextOrName('접수통지', '* **시행:** 사무국-17438 (2026. 11. 3.)'),
    { issuedOn: '2026-11-03', datePrecision: 'exact_day' },
  );
  assert.deepEqual(
    extractDateFromTextOrName('이의신청회신', '| 노사협력담당관 | 홍길동 | 전결 2026. 10. 30. |'),
    { issuedOn: '2026-10-30', datePrecision: 'exact_day' },
  );
  assert.deepEqual(
    extractDateFromTextOrName('1_노1_시정신청서', '# 신청서\n본문\n**2026년 11월 2일**\n'),
    { issuedOn: '2026-11-02', datePrecision: 'exact_day' },
  );
  assert.deepEqual(
    extractDateFromTextOrName('대법원2026다202306_참고자료', '> 대법원 2026.6.25. 선고 2026다202306 판결'),
    { issuedOn: '2026-06-25', datePrecision: 'exact_day' },
  );
  assert.deepEqual(
    extractDateFromTextOrName('취업규칙', '② 봉급 <개정 2005.10.9., 2026.1.19.>\n[본조신설 2024.12.31.]'),
    { issuedOn: null, datePrecision: 'undated' },
  );
  assert.deepEqual(
    extractDateFromTextOrName(
      '연차수당_신고서_초안',
      `${Array.from({ length: 55 }, (_, i) => `본문 줄 ${i + 1}`).join('\n')}\n- 참고 판례: 대법원 2020다12345 (선고일 2024. 12. 12.)`,
    ),
    { issuedOn: null, datePrecision: 'undated' },
  );
  assert.deepEqual(
    extractDateFromTextOrName(
      '노_제1호증_교섭_요구_사실의_공고',
      '* **최초 교섭요구 일자:** 2026. 5. 29.\n\n**2026. 10. 16.**',
    ),
    { issuedOn: '2026-10-16', datePrecision: 'exact_day' },
  );

  // 4. Asset 순수 이미지 제외 vs 문서·피켓 유지
  assert.equal(isIgnorableRawAsset({ relPath: 'Asset/logo.png', ext: '.png' }), true);
  assert.equal(isIgnorableRawAsset({ relPath: 'Asset/stamp.png', ext: '.png' }), true);
  assert.equal(isIgnorableRawAsset({ relPath: 'Asset/규약.md', ext: '.md' }), false);
  assert.equal(isIgnorableRawAsset({ relPath: '피켓/gem병가.png', ext: '.png' }), false);
});

test('DecisionWorkbench와 공통 Fetch 라우터는 InMemory 어댑터에서 워크스페이스·검색 마스킹·브리프·MCP·액션/억제를 수행한다', async () => {
  const store = new InMemoryDecisionWorkbenchStore({
    nodes: [
      {
        nodeId: 'case:임금교섭',
        kind: 'case',
        label: '임금교섭',
        caseId: 'case:임금교섭',
        summary: '담당 연락 010-0000-0000',
        props: { status: 'active' },
        origin: 'curated',
        updatedAt: '2026-12-23T00:00:00Z',
      },
      {
        nodeId: 'doc:test:1',
        kind: 'document',
        label: '교섭안내 010-0000-0000',
        caseId: 'case:임금교섭',
        summary: 'hong@example.org 회신 요청',
        props: { issuedOn: '2026-12-20', isPortalDoc: false },
        origin: 'frontmatter',
        updatedAt: '2026-12-23T00:00:00Z',
      },
      {
        nodeId: 'norm:단체협약:제46조',
        kind: 'norm',
        label: '단체협약 제46조',
        caseId: null,
        summary: '가족수당 조항',
        props: { tier: 'cba', articleNo: '제46조', articleText: '가족수당 지급' },
        origin: 'frontmatter',
        updatedAt: '2026-12-23T00:00:00Z',
      },
    ],
    edges: [
      {
        edgeId: 'e:auto:1',
        srcId: 'doc:test:1',
        predicate: 'BELONGS_TO_CASE',
        dstId: 'case:임금교섭',
        polarity: 'neutral',
        weight: 1,
        origin: 'regex_mention',
        chunkId: null,
        evidenceQuote: '',
        props: {},
      },
      {
        edgeId: 'e:norm:1',
        srcId: 'doc:test:1',
        predicate: 'CITES_NORM',
        dstId: 'norm:단체협약:제46조',
        polarity: 'supporting',
        weight: 1,
        origin: 'frontmatter',
        chunkId: null,
        evidenceQuote: '',
        props: {},
      },
    ],
    chunks: [
      {
        chunkId: 'chk:1',
        docNodeId: 'doc:test:1',
        relPath: 'docs/사안/임금교섭/test.md',
        pageNo: 1,
        headingPath: '안내',
        content: '가족수당 담당 010-0000-0000 확인',
      },
    ],
    opCommitteeQuorum: { votingCount: 9, observerCount: 2, quorumRequired: 5 },
    directoryBundle: {
      people: [
        {
          personId: 'M-9001',
          kind: 'member',
          name: '홍길동',
          phone: '010-0000-0000',
          email: 'hong@example.org',
          status: 'active',
          note: '',
        },
      ],
      aliases: [],
      privacy: { forbiddenNames: ['홍길동'], targetMask: {}, exactNoteReplacements: {} },
    },
  });

  const wb = new DecisionWorkbench(store);

  // 1. Overview & CaseWorkspace
  const ovRes = await handleDecisionWorkbenchRequest(
    wb,
    new Request('http://local/api/overview'),
    { mode: 'local' },
  );
  assert.equal(ovRes?.status, 200);
  const ov = (await ovRes!.json()) as { cases: Array<{ docCount: number }>; opCommitteeQuorum: { quorumRequired: number } };
  assert.equal(ov.cases[0]?.docCount, 1);
  assert.equal(ov.opCommitteeQuorum.quorumRequired, 5);

  // 2. Search redaction via ?redact=1
  const searchRes = await handleDecisionWorkbenchRequest(
    wb,
    new Request('http://local/api/search?q=' + encodeURIComponent('가족수당') + '&redact=1'),
    { mode: 'local' },
  );
  assert.equal(searchRes?.status, 200);
  const searchJson = (await searchRes!.json()) as { chunks: Array<{ snippet: string }> };
  assert.equal(searchJson.chunks.length, 1);
  assert.ok(!searchJson.chunks[0]!.snippet.includes('010-0000-0000'));
  assert.ok(searchJson.chunks[0]!.snippet.includes('[연락처 비식별]'));

  // 3. Norms lookup & Brief (404 on unknown case, 200 on known case)
  const normsRes = await handleDecisionWorkbenchRequest(
    wb,
    new Request('http://local/api/norms?articleNo=' + encodeURIComponent('제46조')),
    { mode: 'local' },
  );
  const normsJson = (await normsRes!.json()) as { articles: Array<{ citedBy: unknown[] }> };
  assert.equal(normsJson.articles.length, 1);
  assert.equal(normsJson.articles[0]!.citedBy.length, 1);

  const missingBrief = await handleDecisionWorkbenchRequest(
    wb,
    new Request('http://local/api/brief', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ caseId: 'case:없는사안', mode: 'negotiation' }),
    }),
    { mode: 'local' },
  );
  assert.equal(missingBrief?.status, 404);

  const okBrief = await handleDecisionWorkbenchRequest(
    wb,
    new Request('http://local/api/brief', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ caseId: 'case:임금교섭', mode: 'op_committee', redactPii: true }),
    }),
    { mode: 'local' },
  );
  assert.equal(okBrief?.status, 200);
  const briefJson = (await okBrief!.json()) as { markdown: string };
  assert.ok(briefJson.markdown.includes('운영위원회'));
  assert.ok(!briefJson.markdown.includes('OP_COMMITTEE'));

  // 4. MCP works directly against DecisionWorkbench
  const mcpRes = await handleDecisionMcpRequest(wb, {
    jsonrpc: '2.0',
    id: 7,
    method: 'tools/call',
    params: { name: 'kg_overview', arguments: {} },
  });
  assert.ok(mcpRes && 'result' in mcpRes);

  // 5. Actions & edge suppression mutate through the store seam
  const actRes = await handleDecisionWorkbenchRequest(
    wb,
    new Request('http://local/api/actions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        caseId: '임금교섭',
        action: { actionId: 'act:mem:1', title: '메모리 후속조치', status: 'open', clockKind: 'general', dueDate: null, note: '' },
      }),
    }),
    { mode: 'local' },
  );
  assert.equal(actRes?.status, 200);
  assert.ok(store.nodes.some((n) => n.nodeId === 'act:mem:1' && n.caseId === 'case:임금교섭'));

  const supRes = await handleDecisionWorkbenchRequest(
    wb,
    new Request('http://local/api/suppress-edge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ caseId: '임금교섭', edgeId: 'e:auto:1' }),
    }),
    { mode: 'local' },
  );
  assert.equal(supRes?.status, 200);
  assert.ok(!store.edges.some((e) => e.edgeId === 'e:auto:1'));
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

  const md = serializeYamlFrontmatter({ id: 'doc:1', title: '테스트' }, '\n# 본문');
  const roundTrip = parseYamlFrontmatter<{ id: string; title: string }>(md, {
    required: true,
    stripLeadingBlankLine: true,
  });
  assert.deepEqual(roundTrip.frontmatter, { id: 'doc:1', title: '테스트' });
  assert.equal(roundTrip.body, '# 본문\n');
});

test('mergeVaultDocUpdate는 curated 문서 보호 및 repliesTo 비파괴 보존 규칙을 순수하게 수행한다', () => {
  const baseFm: WorkDocFrontmatter = {
    id: 'doc:임금교섭:1',
    title: '테스트 공문',
    vaultAxis: '사안',
    sourceFolder: '임금교섭',
    caseIds: ['case:임금교섭'],
    topicIds: [],
    docRole: 'official_received',
    submittedBy: 'employer',
    sender: null,
    receiver: null,
    issuedOn: '2026-05-01',
    datePrecision: 'exact_day',
    caseNumbers: [],
    repliesTo: ['doc:임금교섭:sent-1'],
    citesNorms: [],
    citesPrecedents: [],
    extractMethod: 'paired_md',
    reviewStatus: 'curated',
    summary: '요약',
    rawArtifacts: [],
    distilledAt: '2026-05-01T00:00:00Z',
  };
  const existingCurated: VaultDocRecord = {
    relPath: 'docs/사안/임금교섭/1.md',
    frontmatter: baseFm,
    body: '기존 본문',
  };
  const incomingAuto: VaultDocRecord = {
    relPath: 'docs/사안/임금교섭/1.md',
    frontmatter: { ...baseFm, reviewStatus: 'auto', repliesTo: [] },
    body: '신규 본문',
  };

  assert.deepEqual(mergeVaultDocUpdate(existingCurated, incomingAuto), {
    action: 'skip_curated',
  });
  const forced = mergeVaultDocUpdate(existingCurated, incomingAuto, { force: true });
  assert.equal(forced.action, 'write');
  if (forced.action === 'write') {
    assert.deepEqual(forced.record.frontmatter.repliesTo, []);
  }

  const existingAuto: VaultDocRecord = {
    ...existingCurated,
    frontmatter: { ...baseFm, reviewStatus: 'auto', repliesTo: ['doc:임금교섭:sent-1'] },
  };
  const preserved = mergeVaultDocUpdate(existingAuto, incomingAuto);
  assert.equal(preserved.action, 'write');
  if (preserved.action === 'write') {
    assert.deepEqual(preserved.record.frontmatter.repliesTo, ['doc:임금교섭:sent-1']);
    assert.deepEqual(incomingAuto.frontmatter.repliesTo, [], '원본 incoming 객체는 변경되지 않아야 합니다.');
  }

  const incomingWithReplies: VaultDocRecord = {
    ...incomingAuto,
    frontmatter: { ...incomingAuto.frontmatter, repliesTo: ['doc:임금교섭:sent-2'] },
  };
  const replaced = mergeVaultDocUpdate(existingAuto, incomingWithReplies);
  assert.equal(replaced.action, 'write');
  if (replaced.action === 'write') {
    assert.deepEqual(replaced.record.frontmatter.repliesTo, ['doc:임금교섭:sent-2']);
  }
});

test('extractGraphFromVaultDocs는 parseBylawsMarkdown을 재사용해 중복 조항과 부칙을 충돌 없이 노드로 적재한다', () => {
  const bylawsMd = [
    '---',
    'title: "테스트 규약"',
    'enactedOn: "2020-02-20"',
    'amendedOn: "2025-12-05"',
    '---',
    '# 규약',
    '## 제8장 회계',
    '**제37조(결산)** ① 회계연도 말 결산한다.',
    '## 제9장 쟁의',
    '**제37조(노동쟁의)** ① 평화적 교섭 결렬 시 쟁의를 선언한다.',
    '## 부칙',
    '**제1조(시행일)** 이 규약은 통과한 날부터 시행한다.',
  ].join('\n');

  const out = extractGraphFromVaultDocs({
    cases: [],
    docs: [],
    bylawsMarkdown: bylawsMd,
    nowIso: '2026-05-01T00:00:00Z',
  });
  const byId = new Map(out.nodes.map((n) => [n.nodeId, n]));
  assert.equal(byId.get('norm:조합규약:제37조')?.label, '조합규약 제37조【결산】');
  assert.equal(byId.get('norm:조합규약:제37조-2')?.label, '조합규약 제37조【노동쟁의】');
  assert.equal(byId.get('norm:조합규약:부칙-제1조')?.label, '조합규약 부칙 제1조【시행일】');
});

test('Slice 1: validateWorkDocFrontmatter 및 validateCaseDossierFrontmatter 교차 불변식 검증', () => {
  const validBase: WorkDocFrontmatter = {
    id: 'doc:임금교섭:inv-1',
    title: '불변식 점검 문서',
    vaultAxis: '사안',
    sourceFolder: '임금교섭',
    caseIds: ['case:임금교섭'],
    topicIds: [],
    docRole: 'official_sent',
    issuedOn: '2026-10-01',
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
    distilledAt: '2026-10-01T00:00:00Z',
  };
  assert.equal(validateWorkDocFrontmatter(validBase).valid, true);
  assert.equal(
    validateWorkDocFrontmatter({ ...validBase, dateStatus: 'confirmed_undated', issuedOn: null, datePrecision: 'undated' }).valid,
    true,
  );
  assert.equal(
    validateWorkDocFrontmatter({ ...validBase, dateStatus: 'confirmed_undated', issuedOn: '2026-10-01', datePrecision: 'exact_day' }).valid,
    false,
  );
  assert.equal(
    validateWorkDocFrontmatter({ ...validBase, datePrecision: 'month_only', issuedOn: '2026-10-15' }).valid,
    false,
  );
  assert.equal(
    validateWorkDocFrontmatter({ ...validBase, datePrecision: 'month_only', issuedOn: '2026-10-01' }).valid,
    true,
  );
  assert.equal(
    validateWorkDocFrontmatter({ ...validBase, datePrecision: 'exact_day', issuedOn: null }).valid,
    false,
  );
  assert.equal(
    validateWorkDocFrontmatter({ ...validBase, datePrecision: 'undated', issuedOn: '2026-10-01' }).valid,
    false,
  );
  assert.equal(
    validateWorkDocFrontmatter({ ...validBase, dateStatus: 'bogus_status' }).valid,
    false,
  );

  const validCase = {
    id: 'case:테스트사안',
    title: '테스트 사안',
    status: 'active',
    actions: [{ actionId: 'act:1', status: 'open' }],
    suppressedEdgeIds: [],
    manualLinks: [{ srcId: 'case:테스트사안', predicate: 'CONFLICTS_WITH', dstId: 'norm:단체협약:제1조' }],
  };
  assert.equal(validateCaseDossierFrontmatter(validCase).valid, true);
  assert.equal(
    validateCaseDossierFrontmatter({
      ...validCase,
      manualLinks: [{ srcId: 'case:테스트사안', predicate: 'INVALID_PRED', dstId: 'norm:단체협약:제1조' }],
    }).valid,
    false,
  );
});

test('Slice 1: extractDateWithCandidates·extractEffectiveOnFromClause·extractCoreKeyTakeaway 동작', () => {
  const dated = extractDateWithCandidates(
    '202607_운영위원회_회의록.md',
    '| 작성일 | 2026-07-12 |\n## 안건\n논의 내용',
    '2026-12-30T09:00:00Z',
  );
  assert.equal(dated.issuedOn, '2026-07-12');
  assert.equal(dated.datePrecision, 'exact_day');
  assert.ok(dated.candidates.some((c) => c.source === 'raw_mtime_ref_only' && c.date === '2026-12-30'));
  assert.notEqual(dated.issuedOn, '2026-12-30');

  const eff = extractEffectiveOnFromClause(
    '제9조(적용시기) 제1조를 제외하고 2026년 1월 1일부터 적용한다.',
  );
  assert.equal(eff.effectiveOn, '2026-01-01');
  assert.deepEqual(eff.excludedArticles, ['제1조']);

  const agreement = makeSyntheticAgreement(
    'doc:임금협약:2025-12-20_정규직_임금협정서',
    '2025년도 정규직 임금협정서',
    'wage_agreement',
    '2025-12-20',
    [
      '**제1조(기본연봉)** 정규직 기본급을 3% 인상한다.',
      '**제2조(출산축하금)** 정규직 첫째자녀 100만원을 지급한다.',
      '**제9조(적용시기)** 제1조를 제외하고 2026년 1월 1일부터 적용한다.',
    ].join('\n\n'),
  );
  const terms = extractTreatmentTermsFromAgreement(agreement);
  const baseTerm = terms.find((t) => t.termCategory === '기본연봉');
  const birthTerm = terms.find((t) => t.termCategory === '출산축하금');
  assert.equal(baseTerm?.effectiveOn, null);
  assert.equal(birthTerm?.effectiveOn, '2026-01-01');

  assert.equal(
    extractCoreKeyTakeaway('ruling', '## 주문\n1. 이 사건 차별시정 신청을 인용한다.\n## 이유\n상세 이유'),
    '1. 이 사건 차별시정 신청을 인용한다.',
  );
  assert.equal(
    extractCoreKeyTakeaway('reference', '## 주문\n참고 문서는 추출하지 않아야 한다.'),
    null,
  );
});

test('Slice 1: mergeVaultDocUpdate 및 inheritConfirmedDate 단일 SSOT 날짜 보존·sha256 승계', () => {
  const existingAutoConfirmed: VaultDocRecord = {
    relPath: 'docs/사안/임금교섭/a.md',
    frontmatter: {
      id: 'doc:임금교섭:a',
      title: '날짜 확정 문서',
      vaultAxis: '사안',
      sourceFolder: '임금교섭',
      caseIds: ['case:임금교섭'],
      topicIds: [],
      docRole: 'official_sent',
      issuedOn: '2026-09-10',
      datePrecision: 'exact_day',
      dateStatus: 'confirmed',
      caseNumbers: [],
      repliesTo: [],
      citesNorms: [],
      citesPrecedents: [],
      extractMethod: 'paired_md',
      reviewStatus: 'auto',
      summary: '기존',
      rawArtifacts: [{ path: 'a.pdf', ext: '.pdf', sha256: 'sha-a', sizeBytes: 10, mtimeIso: '2026-09-10T00:00:00Z', role: 'original' }],
      distilledAt: '2026-09-10T00:00:00Z',
    },
    body: '기존 본문',
  };
  const incomingInferred: VaultDocRecord = {
    ...existingAutoConfirmed,
    frontmatter: {
      ...existingAutoConfirmed.frontmatter,
      issuedOn: '2026-09-01',
      datePrecision: 'month_only',
      dateStatus: 'inferred',
    },
    body: '갱신 본문',
  };
  const forced = mergeVaultDocUpdate(existingAutoConfirmed, incomingInferred, { force: true });
  assert.equal(forced.action, 'write');
  if (forced.action === 'write') {
    assert.equal(forced.record.frontmatter.issuedOn, '2026-09-10');
    assert.equal(forced.record.frontmatter.datePrecision, 'exact_day');
    assert.equal(forced.record.frontmatter.dateStatus, 'confirmed');
    assert.equal(forced.record.body, '갱신 본문');
  }

  const confirmedUndated: VaultDocRecord = {
    ...existingAutoConfirmed,
    frontmatter: {
      ...existingAutoConfirmed.frontmatter,
      id: 'doc:임금교섭:u',
      issuedOn: null,
      datePrecision: 'undated',
      dateStatus: 'confirmed_undated',
      rawArtifacts: [{ path: 'u.pdf', ext: '.pdf', sha256: 'sha-u', sizeBytes: 10, mtimeIso: '2026-09-10T00:00:00Z', role: 'original' }],
    },
  };
  const dupA: VaultDocRecord = {
    ...existingAutoConfirmed,
    frontmatter: {
      ...existingAutoConfirmed.frontmatter,
      id: 'doc:임금교섭:dup-a',
      rawArtifacts: [{ path: 'da.pdf', ext: '.pdf', sha256: 'sha-dup', sizeBytes: 10, mtimeIso: '2026-09-10T00:00:00Z', role: 'original' }],
    },
  };
  const dupB: VaultDocRecord = {
    ...existingAutoConfirmed,
    frontmatter: {
      ...existingAutoConfirmed.frontmatter,
      id: 'doc:임금교섭:dup-b',
      rawArtifacts: [{ path: 'db.pdf', ext: '.pdf', sha256: 'sha-dup', sizeBytes: 10, mtimeIso: '2026-09-10T00:00:00Z', role: 'original' }],
    },
  };
  const idx = buildSha256DateIndex([existingAutoConfirmed, confirmedUndated, dupA, dupB]);

  // Scenario A: doc_id match
  const scA = inheritConfirmedDate(incomingInferred.frontmatter, idx);
  assert.equal(scA.kind, 'inherited');
  if (scA.kind === 'inherited') assert.equal(scA.method, 'doc_id');

  // Scenario B: renamed file with identical sha256
  const scB = inheritConfirmedDate(
    {
      ...incomingInferred.frontmatter,
      id: 'doc:임금교섭:a-renamed',
    },
    idx,
  );
  assert.equal(scB.kind, 'inherited');
  if (scB.kind === 'inherited') {
    assert.equal(scB.method, 'raw_sha256');
    assert.equal(scB.renamedFromRelPath, existingAutoConfirmed.relPath);
  }

  // Simultaneous edit + rename -> none
  const scEditRename = inheritConfirmedDate(
    {
      ...incomingInferred.frontmatter,
      id: 'doc:임금교섭:a-edited-renamed',
      rawArtifacts: [{ path: 'a2.pdf', ext: '.pdf', sha256: 'sha-different', sizeBytes: 11, mtimeIso: '2026-09-11T00:00:00Z', role: 'original' }],
    },
    idx,
  );
  assert.equal(scEditRename.kind, 'none');

  // Duplicate sha256 -> ambiguous_sha256
  const scAmb = inheritConfirmedDate(
    {
      ...incomingInferred.frontmatter,
      id: 'doc:임금교섭:dup-new',
      rawArtifacts: [{ path: 'dc.pdf', ext: '.pdf', sha256: 'sha-dup', sizeBytes: 10, mtimeIso: '2026-09-10T00:00:00Z', role: 'original' }],
    },
    idx,
  );
  assert.equal(scAmb.kind, 'ambiguous_sha256');
});

test('Slice 1: extractGraphFromVaultDocs event 제거·규범 core 유지·dangling 차단·Slot 1 SUPERSEDES 2-pass 억제', () => {
  const agr2024 = makeSyntheticAgreement(
    'doc:임금협약:2024-12-20_정규직_임금협정서',
    '2024년도 정규직 임금협정서',
    'wage_agreement',
    '2024-12-20',
    '**제1조(기본연봉)** 정규직 기본급을 2.5% 인상한다.',
  );
  const agr2025 = makeSyntheticAgreement(
    'doc:임금협약:2025-12-20_정규직_임금협정서',
    '2025년도 정규직 임금협정서',
    'wage_agreement',
    '2025-12-20',
    '**제1조(기본연봉)** 정규직 기본급을 3.0% 인상한다.',
  );
  const agr2026 = makeSyntheticAgreement(
    'doc:임금협약:2026-12-20_정규직_임금협정서',
    '2026년도 정규직 임금협정서',
    'wage_agreement',
    '2026-12-20',
    '**제1조(기본연봉)** 정규직 기본급을 3.5% 인상한다.',
  );
  const caseDoc: VaultDocRecord = {
    relPath: 'docs/사안/임금교섭/sent.md',
    frontmatter: {
      id: 'doc:임금교섭:sent-2026',
      title: '임금교섭 요구 공문',
      vaultAxis: '사안',
      sourceFolder: '임금교섭',
      caseIds: ['case:임금교섭'],
      topicIds: [],
      docRole: 'official_sent',
      issuedOn: '2026-12-21',
      datePrecision: 'exact_day',
      dateStatus: 'confirmed',
      caseNumbers: [],
      repliesTo: [],
      citesNorms: ['근로기준법 제49조'],
      citesPrecedents: [],
      extractMethod: 'paired_md',
      reviewStatus: 'auto',
      summary: '요구 공문',
      rawArtifacts: [],
      distilledAt: '2026-12-21T00:00:00Z',
    },
    body: '## 요구사항\n근로기준법 제49조에 따라 처우 개선을 요구합니다.',
  };
  const baseCase: CaseDossierRecord = {
    relPath: '_cases/임금교섭.md',
    frontmatter: {
      id: 'case:임금교섭',
      title: '임금교섭',
      status: 'active',
      forum: '노사교섭',
      caseNumbers: [],
      topicIds: ['wages'],
      summary: '임금교섭 사안',
      openedOn: '2026-10-01',
      updatedOn: '2026-12-21',
      actions: [],
      suppressedEdgeIds: [],
      manualLinks: [
        { srcId: 'case:임금교섭', predicate: 'CONFLICTS_WITH', dstId: 'doc:임금협약:missing-node' },
      ],
    },
    body: '',
  };

  const pass1 = extractGraphFromVaultDocs({
    cases: [baseCase],
    docs: [agr2024, agr2025, agr2026, caseDoc],
    nowIso: '2026-12-23T00:00:00Z',
  });
  assert.equal(pass1.nodes.filter((n) => n.kind === 'event').length, 0);
  assert.ok(pass1.auditSummary.danglingEdgesDropped >= 1);

  const normDoc2026 = pass1.nodes.find((n) => n.nodeId === agr2026.frontmatter.id);
  assert.equal(normDoc2026?.props.visibilityTier, 'core');

  const citesNormEdge = pass1.edges.find(
    (e) => e.srcId === caseDoc.frontmatter.id && e.predicate === 'CITES_NORM',
  );
  assert.ok(citesNormEdge);
  assert.equal(citesNormEdge.props.visibilityTier, 'core');

  const termNodes = pass1.nodes.filter(
    (n) => n.kind === 'norm' && n.props.isTreatmentTerm === true && n.props.termCategory === '기본연봉' && n.props.employmentGroup === '정규직',
  );
  const t2024 = termNodes.find((n) => n.props.year === '2024');
  const t2025 = termNodes.find((n) => n.props.year === '2025');
  const t2026 = termNodes.find((n) => n.props.year === '2026');
  assert.ok(t2024 && t2025 && t2026);
  assert.equal(t2026.props.visibilityTier, 'core');
  assert.equal(t2025.props.visibilityTier, 'archive');
  assert.equal(t2024.props.visibilityTier, 'archive');

  const supEdges = pass1.edges.filter((e) => e.predicate === 'SUPERSEDES');
  const sup26to25 = supEdges.find((e) => e.srcId === t2026.nodeId && e.dstId === t2025.nodeId);
  const sup25to24 = supEdges.find((e) => e.srcId === t2025.nodeId && e.dstId === t2024.nodeId);
  assert.ok(sup26to25 && sup25to24);

  // Pass 2 suppression: suppress 2026->2025 and verify NO 2026->2024 bridge & 2025 stays core + ambiguous
  const caseSuppressed: CaseDossierRecord = {
    ...baseCase,
    frontmatter: {
      ...baseCase.frontmatter,
      suppressedEdgeIds: [sup26to25.edgeId],
    },
  };
  const pass2 = extractGraphFromVaultDocs({
    cases: [caseSuppressed],
    docs: [agr2024, agr2025, agr2026, caseDoc],
    nowIso: '2026-12-23T00:00:00Z',
  });
  assert.ok(!pass2.edges.some((e) => e.predicate === 'SUPERSEDES' && e.srcId === t2026.nodeId && e.dstId === t2024.nodeId));
  const t2025After = pass2.nodes.find((n) => n.nodeId === t2025.nodeId);
  assert.equal(t2025After?.props.visibilityTier, 'core');
  assert.equal(t2025After?.props.derivationOverrideState, 'ambiguous');
});

test('Slice 1: inferLetterReplyLinks 31~60일 인용 요건 및 matchedSignals', () => {
  const mkLetter = (
    id: string,
    role: 'official_sent' | 'official_received',
    issuedOn: string,
    title: string,
    body: string,
  ): VaultDocRecord => ({
    relPath: `docs/사안/임금교섭/${id}.md`,
    frontmatter: {
      id,
      title,
      vaultAxis: '사안',
      sourceFolder: '임금교섭',
      caseIds: ['case:임금교섭'],
      topicIds: [],
      docRole: role,
      submittedBy: role === 'official_sent' ? 'union' : 'employer',
      issuedOn,
      datePrecision: 'exact_day',
      caseNumbers: [],
      repliesTo: [],
      citesNorms: [],
      citesPrecedents: [],
      extractMethod: 'paired_md',
      reviewStatus: 'auto',
      summary: title,
      rawArtifacts: [],
      distilledAt: '2026-12-01T00:00:00Z',
    },
    body,
  });

  const sent = mkLetter('doc:임금교섭:s1', 'official_sent', '2026-10-01', '우체국물류지원단 사측 임금자료 요청', '시행 물류노조 제2026-011호');
  const recvUncited = mkLetter('doc:임금교섭:r-uncited', 'official_received', '2026-11-15', '우체국물류지원단 일반 회신', '회신합니다.');
  const recvCited = mkLetter('doc:임금교섭:r-cited', 'official_received', '2026-11-15', '우체국물류지원단 자료 회신', '관련: 물류노조 제2026-011호(2026-10-01) 회신합니다.');

  assert.equal(inferLetterReplyLinks([sent, recvUncited]).length, 0);
  const citedLinks = inferLetterReplyLinks([sent, recvCited]);
  assert.equal(citedLinks.length, 1);
  assert.ok((citedLinks[0]!.matchedSignals ?? []).length >= 1);
  assert.ok(citedLinks[0]!.matchedSignals!.some((s) => s.startsWith('citesDocNum=true')));
});

test('Slice 1: detectActionAlerts·buildCaseBriefingView·buildRebuttalMatrix·extractSubgraph·redactVaultDoc/KgNode', () => {
  const closedCase: KgNode = {
    nodeId: 'case:종결사안',
    kind: 'case',
    label: '종결사안',
    caseId: 'case:종결사안',
    summary: '종결됨',
    props: { status: 'closed' },
    origin: 'curated',
    updatedAt: '2026-12-01T00:00:00Z',
  };
  const activeCase: KgNode = {
    nodeId: 'case:임금교섭',
    kind: 'case',
    label: '임금교섭',
    caseId: 'case:임금교섭',
    summary: '진행 중',
    props: { status: 'active', forum: '노사교섭' },
    origin: 'curated',
    updatedAt: '2026-12-01T00:00:00Z',
  };
  const sentMonthOnly: KgNode = {
    nodeId: 'doc:임금교섭:month-only',
    kind: 'document',
    label: '월단위 발신 공문',
    caseId: 'case:임금교섭',
    summary: '요약',
    props: { docRole: 'official_sent', issuedOn: '2026-11-01', datePrecision: 'month_only', visibilityTier: 'core' },
    origin: 'frontmatter',
    updatedAt: '2026-12-01T00:00:00Z',
  };
  const sentInitialReport: KgNode = {
    nodeId: 'doc:임금교섭:최초신고서',
    kind: 'document',
    label: '최초신고서 제출',
    caseId: 'case:임금교섭',
    summary: '신고서',
    props: { docRole: 'official_sent', issuedOn: '2026-11-02', datePrecision: 'exact_day', visibilityTier: 'core' },
    origin: 'frontmatter',
    updatedAt: '2026-12-01T00:00:00Z',
  };
  const sentClosed: KgNode = {
    nodeId: 'doc:종결사안:s1',
    kind: 'document',
    label: '종결사안 발신 공문',
    caseId: 'case:종결사안',
    summary: '요약',
    props: { docRole: 'official_sent', issuedOn: '2026-11-02', datePrecision: 'exact_day', visibilityTier: 'core' },
    origin: 'frontmatter',
    updatedAt: '2026-12-01T00:00:00Z',
  };
  const rulingNode: KgNode = {
    nodeId: 'doc:임금교섭:ruling-1',
    kind: 'document',
    label: '판정서',
    caseId: 'case:임금교섭',
    summary: '판정',
    props: { docRole: 'ruling', issuedOn: '2026-11-20', datePrecision: 'exact_day', visibilityTier: 'core', keyTakeaway: '인용' },
    origin: 'frontmatter',
    updatedAt: '2026-12-01T00:00:00Z',
  };
  const sentBeforeRuling: KgNode = {
    nodeId: 'doc:임금교섭:before-ruling',
    kind: 'document',
    label: '판정 이전 공문',
    caseId: 'case:임금교섭',
    summary: '요약',
    props: { docRole: 'official_sent', issuedOn: '2026-11-10', datePrecision: 'exact_day', visibilityTier: 'core' },
    origin: 'frontmatter',
    updatedAt: '2026-12-01T00:00:00Z',
  };
  const sentPending: KgNode = {
    nodeId: 'doc:임금교섭:pending',
    kind: 'document',
    label: '판정 이후 미회신 공문',
    caseId: 'case:임금교섭',
    summary: '요약',
    props: { docRole: 'official_sent', issuedOn: '2026-12-01', datePrecision: 'exact_day', visibilityTier: 'core' },
    origin: 'frontmatter',
    updatedAt: '2026-12-01T00:00:00Z',
  };
  const claimNode: KgNode = {
    nodeId: 'claim:1',
    kind: 'claim',
    label: '상대방 주장',
    caseId: 'case:임금교섭',
    summary: '주장 내용',
    props: { visibilityTier: 'core' },
    origin: 'structured_table',
    updatedAt: '2026-12-01T00:00:00Z',
  };
  const rebutNode: KgNode = {
    nodeId: 'claim:2',
    kind: 'claim',
    label: '노조 반박',
    caseId: 'case:임금교섭',
    summary: '반박 내용',
    props: { keyFigures: ['3%'], visibilityTier: 'core' },
    origin: 'structured_table',
    updatedAt: '2026-12-01T00:00:00Z',
  };
  const exNode: KgNode = {
    nodeId: 'ex:1',
    kind: 'evidence',
    label: '노 제1호증',
    caseId: 'case:임금교섭',
    summary: '증거',
    props: { exhibitNo: '노 제1호증', visibilityTier: 'archive' },
    origin: 'frontmatter',
    updatedAt: '2026-12-01T00:00:00Z',
  };
  const allNodes = [closedCase, activeCase, sentMonthOnly, sentInitialReport, sentClosed, rulingNode, sentBeforeRuling, sentPending, claimNode, rebutNode, exNode];
  const allEdges: KgEdge[] = [
    { edgeId: 'e1', srcId: sentPending.nodeId, predicate: 'BELONGS_TO_CASE', dstId: activeCase.nodeId, polarity: 'neutral', weight: 1, origin: 'frontmatter', chunkId: null, evidenceQuote: '', props: { visibilityTier: 'core' } },
    { edgeId: 'e2', srcId: rebutNode.nodeId, predicate: 'REBUTS', dstId: claimNode.nodeId, polarity: 'rebutting', weight: 1, origin: 'structured_table', chunkId: null, evidenceQuote: '', props: { visibilityTier: 'core' } },
    { edgeId: 'e3', srcId: rebutNode.nodeId, predicate: 'SUPPORTED_BY', dstId: exNode.nodeId, polarity: 'supporting', weight: 1, origin: 'structured_table', chunkId: null, evidenceQuote: '', props: { visibilityTier: 'archive' } },
    { edgeId: 'e4', srcId: activeCase.nodeId, predicate: 'BELONGS_TO_CASE', dstId: activeCase.nodeId, polarity: 'neutral', weight: 1, origin: 'curated', chunkId: null, evidenceQuote: '', props: { visibilityTier: 'core' } },
    { edgeId: 'e5', srcId: claimNode.nodeId, predicate: 'BELONGS_TO_CASE', dstId: activeCase.nodeId, polarity: 'neutral', weight: 1, origin: 'structured_table', chunkId: null, evidenceQuote: '', props: { visibilityTier: 'core' } },
  ];

  const alerts = detectActionAlerts(allNodes, allEdges, '2026-12-20');
  assert.deepEqual(alerts.unansweredLetters.map((u) => u.docId), [sentPending.nodeId]);
  assert.deepEqual(alerts.monthOnlyPendingLetters?.map((m) => m.docId), [sentMonthOnly.nodeId]);

  const rebuttals = buildRebuttalMatrix(allNodes, allEdges, 'case:임금교섭');
  assert.equal(rebuttals.length, 1);
  assert.equal(rebuttals[0]!.linkedExhibits[0]?.nodeId, 'ex:1');

  const coreSub = extractSubgraph(allNodes, allEdges, [activeCase.nodeId], 2, { tiers: ['core'] });
  assert.ok(coreSub.nodes.some((n) => n.nodeId === sentPending.nodeId));
  assert.ok(!coreSub.nodes.some((n) => n.nodeId === exNode.nodeId));

  const briefing = buildCaseBriefingView({ caseNode: activeCase, nodes: allNodes, edges: allEdges, rebuttals, alerts });
  assert.equal(briefing.pastMilestones.length, 1);
  assert.ok(briefing.nowSectionBlocks.some((b) => b.kind === 'rebuttals'));
  assert.ok(briefing.nextItems.some((i) => i.kind === 'unanswered_letter'));

  // PII redaction for VaultDoc and KgNode using synthetic names
  const bundle = {
    members: [{ id: 'M-9001', name: '홍길동', phone: '010-1234-5678', email: 'hong@example.test', unitId: 'u1', status: 'active' }],
    externals: [{ id: 'E-9001', name: '김철수', phone: '', email: '', org: '테스트', role: '참고인' }],
    aliases: [],
  } as unknown as Parameters<typeof redactVaultDoc>[1];
  const rawDoc: VaultDocRecord = {
    relPath: 'docs/사안/임금교섭/pii.md',
    frontmatter: {
      id: 'doc:임금교섭:pii',
      title: '홍길동 관련 공문',
      vaultAxis: '사안',
      sourceFolder: '임금교섭',
      caseIds: ['case:임금교섭'],
      topicIds: [],
      docRole: 'official_sent',
      sender: '홍길동',
      receiver: '김철수',
      issuedOn: '2026-12-01',
      datePrecision: 'exact_day',
      dateCandidates: [{ date: '2026-12-01', precision: 'exact_day', source: 'body_heading', snippet: '담당 홍길동 010-1234-5678' }],
      caseNumbers: [],
      repliesTo: [],
      citesNorms: [],
      citesPrecedents: [],
      extractMethod: 'paired_md',
      reviewStatus: 'auto',
      summary: '김철수 회신 요망',
      rawArtifacts: [],
      distilledAt: '2026-12-01T00:00:00Z',
    },
    body: '연락처 010-1234-5678 홍길동 김철수',
  };
  const redDoc = redactVaultDoc(rawDoc, bundle);
  const redDocJson = JSON.stringify(redDoc);
  assert.ok(!redDocJson.includes('홍길동'));
  assert.ok(!redDocJson.includes('김철수'));
  assert.ok(!redDocJson.includes('010-1234-5678'));

  const redNode = redactKgNode(
    {
      ...sentPending,
      label: '홍길동 공문',
      summary: '김철수 수신',
      props: {
        ...sentPending.props,
        keyTakeaway: '홍길동 요구',
        derivationTrace: {
          ruleId: 'r1',
          origin: 'frontmatter',
          matchedSignals: ['담당 김철수 010-1234-5678'],
          inputIds: [],
          overrideState: 'auto',
        },
      },
    },
    bundle,
  );
  const redNodeJson = JSON.stringify(redNode);
  assert.ok(!redNodeJson.includes('홍길동'));
  assert.ok(!redNodeJson.includes('김철수'));
  assert.ok(!redNodeJson.includes('010-1234-5678'));
});

test('Slice 1: 4모드 renderDecisionBrief·evaluateGraphSemanticAudit·resolveAllCaseSpecs·buildActionNodeProps·HTTP HMAC', async () => {
  const caseNode: KgNode = {
    nodeId: 'case:임금교섭',
    kind: 'case',
    label: '임금교섭',
    caseId: 'case:임금교섭',
    summary: '임금교섭 요약',
    props: { status: 'active', forum: '노사교섭', caseNumbers: ['중앙2026차별20'] },
    origin: 'curated',
    updatedAt: '2026-12-20T00:00:00Z',
  };
  const claimNode: KgNode = { nodeId: 'c1', kind: 'claim', label: '사측', caseId: 'case:임금교섭', summary: '사측 주장', props: {}, origin: 'structured_table', updatedAt: '2026-12-20T00:00:00Z' };
  const rebutNode: KgNode = { nodeId: 'c2', kind: 'claim', label: '노조', caseId: 'case:임금교섭', summary: '노조 반박', props: { keyFigures: ['100만원'] }, origin: 'structured_table', updatedAt: '2026-12-20T00:00:00Z' };
  const baseBriefData: BriefInputData = {
    caseNode,
    rebuttals: [{ employerClaim: claimNode, unionRebuttal: rebutNode, sourceRef: '이유서', keyFigures: ['100만원'], linkedExhibits: [], sourceDocId: 'doc:1' }],
    precedents: [],
    norms: [],
    exhibits: [],
    councilItems: [],
    recentDocs: [],
    portalDocs: [],
    financeTxs: [],
    alerts: {
      todayIso: '2026-12-20',
      unansweredLetters: [
        {
          docId: 'doc:임금교섭:s-wait',
          title: '자료제출 요청 공문',
          caseId: 'case:임금교섭',
          issuedOn: '2026-12-01',
          elapsedDays: 19,
          severity: 'overdue',
        },
      ],
      actions: [],
    },
    treatmentMatrix: {
      categories: ['기본연봉'],
      years: ['2026'],
      groups: ['정규직'],
      cells: [{ termCategory: '기본연봉', year: '2026', employmentGroup: '정규직', excerpt: '3% 인상', figures: ['3%'], docId: 'doc:1', issuedOn: '2026-12-20' }],
    },
  };

  const bNeg = renderDecisionBrief(baseBriefData, { mode: 'negotiation', redactPii: true, generatedOn: '2026-12-20' });
  const bLet = renderDecisionBrief(baseBriefData, { mode: 'letter', redactPii: true, generatedOn: '2026-12-20' });
  const bHear = renderDecisionBrief(baseBriefData, { mode: 'hearing', redactPii: true, generatedOn: '2026-12-20' });
  const bOp = renderDecisionBrief(baseBriefData, { mode: 'op_committee', redactPii: true, generatedOn: '2026-12-20' });
  assert.ok(bNeg.markdown.includes('현행 고용형태별 처우 기준'));
  assert.ok(bLet.markdown.includes('발신·회신 체인'));
  assert.ok(bHear.markdown.includes('주장·반박 대조표'));
  assert.ok(bOp.markdown.includes('운영위원회 의결 요건'));
  for (const b of [bNeg, bLet, bHear, bOp]) {
    assert.ok(!b.markdown.includes('OP_COMMITTEE'));
    assert.ok(!b.html.includes('tbl-line'));
  }
  assert.ok(bHear.html.includes('<table>'));
  assert.ok(bNeg.html.includes('<table>'));

  // Semantic audit: cycle detection fatal
  const nA: KgNode = { nodeId: 'n:a', kind: 'norm', label: 'A', caseId: null, summary: '', props: {}, origin: 'header_meta', updatedAt: '2026-12-20T00:00:00Z' };
  const nB: KgNode = { nodeId: 'n:b', kind: 'norm', label: 'B', caseId: null, summary: '', props: {}, origin: 'header_meta', updatedAt: '2026-12-20T00:00:00Z' };
  const cleanAudit = evaluateGraphSemanticAudit({
    nodes: [nA, nB],
    edges: [{ edgeId: 's1', srcId: 'n:a', predicate: 'SUPERSEDES', dstId: 'n:b', polarity: 'neutral', weight: 1, origin: 'header_meta', chunkId: null, evidenceQuote: '', props: {} }],
    docs: [],
    cases: [],
  });
  assert.equal(cleanAudit.hasFatalViolations, false);
  const cycleAudit = evaluateGraphSemanticAudit({
    nodes: [nA, nB],
    edges: [
      { edgeId: 's1', srcId: 'n:a', predicate: 'SUPERSEDES', dstId: 'n:b', polarity: 'neutral', weight: 1, origin: 'header_meta', chunkId: null, evidenceQuote: '', props: {} },
      { edgeId: 's2', srcId: 'n:b', predicate: 'SUPERSEDES', dstId: 'n:a', polarity: 'neutral', weight: 1, origin: 'header_meta', chunkId: null, evidenceQuote: '', props: {} },
    ],
    docs: [],
    cases: [],
  });
  assert.equal(cycleAudit.supersedesCycles >= 1, true);
  assert.equal(cycleAudit.hasFatalViolations, true);

  // resolveAllCaseSpecs: custom 2027 case + undefined fallback preserving explicit []
  const specs = resolveAllCaseSpecs([
    {
      id: 'case:임금교섭',
      title: '임금교섭',
      status: 'active',
      forum: '노사교섭',
      caseNumbers: [],
      topicIds: ['wages'],
      summary: '요약',
      openedOn: '2026-10-01',
      updatedOn: '2026-12-01',
      actions: [],
      suppressedEdgeIds: [],
      manualLinks: [],
      keywords: [], // explicit empty must NOT fall back
    },
    {
      id: 'case:2027신규사안',
      title: '2027 신규사안',
      status: 'preparing',
      forum: '노사교섭',
      caseNumbers: [],
      topicIds: ['wages'],
      summary: '신규',
      openedOn: '2027-01-01',
      updatedOn: '2027-01-01',
      actions: [],
      suppressedEdgeIds: [],
      manualLinks: [],
      keywords: ['신규키워드2027'],
      defaultAgendaYear: '2028',
    },
  ]);
  assert.deepEqual(specs[0]!.keywords, []);
  assert.equal(specs[0]!.defaultAgendaYear, '2027');
  assert.equal(specs[1]!.slug, '2027신규사안');
  assert.equal(specs[1]!.defaultAgendaYear, '2028');

  // buildActionNodeProps preserves updatedAt
  const actProps = buildActionNodeProps({
    actionId: 'act:1',
    title: '테스트',
    status: 'in_progress',
    clockKind: 'reply_wait',
    dueDate: '2026-12-30',
    note: '메모',
    updatedAt: '2026-12-23T12:00:00Z',
  });
  assert.equal(actProps.updatedAt, '2026-12-23T12:00:00Z');

  // signTimestampedHttpSyncRequest binds method + pathname
  const ts = String(Date.now());
  const sig = await signTimestampedHttpSyncRequest('test-secret', ts, 'post', '/api/sync/push', '{"ok":true}');
  assert.equal(
    await verifyTimestampedHttpSyncRequest('test-secret', ts, 'POST', '/api/sync/push', '{"ok":true}', sig, Number(ts)),
    true,
  );
  assert.equal(
    await verifyTimestampedHttpSyncRequest('test-secret', ts, 'PUT', '/api/sync/push', '{"ok":true}', sig, Number(ts)),
    false,
  );
  assert.equal(
    await verifyTimestampedHttpSyncRequest('test-secret', ts, 'POST', '/api/sync/other', '{"ok":true}', sig, Number(ts)),
    false,
  );
});

test('Slice 3: 라우터 Read-Only 가드·동적 그래프·부분 패치·억제/복원·날짜 API·정렬·검색 승격·MCP 14종', async () => {
  const store = new InMemoryDecisionWorkbenchStore({
    nodes: [
      {
        nodeId: 'case:신규2027',
        kind: 'case',
        label: '2027 신규 교섭',
        caseId: 'case:신규2027',
        summary: '신규 사안',
        props: { status: 'active', forum: '노사교섭' },
        origin: 'curated',
        updatedAt: '2026-12-23T00:00:00Z',
      },
      {
        nodeId: 'case:타사안',
        kind: 'case',
        label: '타 사안',
        caseId: 'case:타사안',
        summary: '별개 사안',
        props: { status: 'preparing', forum: '사측 협의' },
        origin: 'curated',
        updatedAt: '2026-12-23T00:00:00Z',
      },
      {
        nodeId: 'doc:신규2027:core',
        kind: 'document',
        label: '핵심 공문',
        caseId: 'case:신규2027',
        summary: '임금 요구 공문',
        props: { docRole: 'official_sent', issuedOn: '2026-12-01', datePrecision: 'exact_day', visibilityTier: 'core', keyTakeaway: '홍길동 요구' },
        origin: 'frontmatter',
        updatedAt: '2026-12-23T00:00:00Z',
      },
      {
        nodeId: 'doc:신규2027:arch',
        kind: 'document',
        label: '참고 메모 임금',
        caseId: 'case:신규2027',
        summary: '홍길동 010-1234-5678 임금 참고',
        props: { docRole: 'reference', issuedOn: null, datePrecision: 'undated', dateStatus: 'inferred', visibilityTier: 'archive', keyTakeaway: '김철수 메모' },
        origin: 'frontmatter',
        updatedAt: '2026-12-23T00:00:00Z',
      },
      {
        nodeId: 'doc:타사안:pending',
        kind: 'document',
        label: '타사안 미회신 공문',
        caseId: 'case:타사안',
        summary: '타사안 공문',
        props: { docRole: 'official_sent', issuedOn: '2026-12-05', datePrecision: 'exact_day', visibilityTier: 'core' },
        origin: 'frontmatter',
        updatedAt: '2026-12-23T00:00:00Z',
      },
      {
        nodeId: 'norm:단체협약:제10조',
        kind: 'norm',
        label: '단체협약 제10조',
        caseId: null,
        summary: '병가 조항',
        props: { tier: 'cba', articleNo: '제10조', visibilityTier: 'core' },
        origin: 'frontmatter',
        updatedAt: '2026-12-23T00:00:00Z',
      },
      {
        nodeId: 'doc:별도합의:late',
        kind: 'document',
        label: '후기 별도합의',
        caseId: null,
        summary: '2026 개정',
        props: { docRole: 'side_agreement', issuedOn: '2026-06-01', effectiveOn: '2026-07-01', visibilityTier: 'core' },
        origin: 'frontmatter',
        updatedAt: '2026-12-23T00:00:00Z',
      },
      {
        nodeId: 'doc:별도합의:early',
        kind: 'document',
        label: '전기 별도합의',
        caseId: null,
        summary: '2025 개정',
        props: { docRole: 'side_agreement', issuedOn: '2025-02-01', visibilityTier: 'core' },
        origin: 'frontmatter',
        updatedAt: '2026-12-23T00:00:00Z',
      },
    ],
    edges: [
      { edgeId: 'e:belong:core', srcId: 'doc:신규2027:core', predicate: 'BELONGS_TO_CASE', dstId: 'case:신규2027', polarity: 'neutral', weight: 1, origin: 'frontmatter', chunkId: null, evidenceQuote: '', props: { visibilityTier: 'core' } },
      { edgeId: 'e:belong:arch', srcId: 'doc:신규2027:arch', predicate: 'BELONGS_TO_CASE', dstId: 'case:신규2027', polarity: 'neutral', weight: 1, origin: 'frontmatter', chunkId: null, evidenceQuote: '', props: { visibilityTier: 'core' } },
      { edgeId: 'e:auto:sup', srcId: 'doc:신규2027:arch', predicate: 'ADDRESSES_CASE', dstId: 'case:신규2027', polarity: 'neutral', weight: 0.65, origin: 'regex_mention', chunkId: null, evidenceQuote: '', props: { visibilityTier: 'archive' } },
      { edgeId: 'e:cur:gap', srcId: 'case:신규2027', predicate: 'CONFLICTS_WITH', dstId: 'norm:단체협약:제10조', polarity: 'rebutting', weight: 1, origin: 'curated', chunkId: null, evidenceQuote: '이행 공백', props: { visibilityTier: 'core', gapKind: 'COMPLIANCE_GAP' } },
      { edgeId: 'e:amend:late', srcId: 'doc:별도합의:late', predicate: 'AMENDS_NORM', dstId: 'norm:단체협약:제10조', polarity: 'neutral', weight: 1, origin: 'header_meta', chunkId: null, evidenceQuote: '2026 개정', props: { visibilityTier: 'core' } },
      { edgeId: 'e:amend:early', srcId: 'doc:별도합의:early', predicate: 'AMENDS_NORM', dstId: 'norm:단체협약:제10조', polarity: 'neutral', weight: 1, origin: 'header_meta', chunkId: null, evidenceQuote: '2025 개정', props: { visibilityTier: 'core' } },
    ],
    docs: [
      {
        relPath: 'docs/사안/신규2027/arch.md',
        frontmatter: {
          id: 'doc:신규2027:arch',
          title: '홍길동 참고 메모',
          vaultAxis: '사안',
          sourceFolder: '신규2027',
          caseIds: ['case:신규2027'],
          topicIds: [],
          docRole: 'reference',
          issuedOn: null,
          datePrecision: 'undated',
          dateStatus: 'inferred',
          dateCandidates: [{ date: '2026-10-01', precision: 'exact_day', source: 'body_heading', snippet: '홍길동 010-1234-5678' }],
          caseNumbers: [],
          repliesTo: [],
          citesNorms: [],
          citesPrecedents: [],
          extractMethod: 'paired_md',
          reviewStatus: 'auto',
          summary: '김철수 요약',
          rawArtifacts: [],
          distilledAt: '2026-12-01T00:00:00Z',
        },
        body: '본문 홍길동 010-1234-5678',
      },
    ],
    directoryBundle: {
      people: [
        { personId: 'M-9001', kind: 'member', name: '홍길동', phone: '010-1234-5678', email: 'hong@example.test', status: 'active', note: '' },
        { personId: 'E-9001', kind: 'external', name: '김철수', phone: '', email: '', status: 'active', note: '' },
      ],
      aliases: [],
      privacy: { forbiddenNames: ['홍길동', '김철수'], targetMask: {}, exactNoteReplacements: {} },
    },
  });
  store.cloudPushState = {
    lastPushedAt: '2026-12-20T00:00:00Z',
    lastPushedSyncRunId: '1',
    hasUnpushedChanges: true,
  };
  const wb = new DecisionWorkbench(store);

  // 1. mode: 'cloud' blocks all 10 write/local routes with 403 while read/brief routes return 200
  const cloudBlocked: Array<[string, string, unknown?]> = [
    ['POST', '/api/actions', { caseId: 'case:신규2027', action: { actionId: 'a1', title: 't', status: 'open', clockKind: 'general', dueDate: null, note: '' } }],
    ['POST', '/api/actions/status', { caseId: 'case:신규2027', actionId: 'a1', status: 'completed' }],
    ['POST', '/api/suppress-edge', { caseId: 'case:신규2027', edgeId: 'e:auto:sup' }],
    ['POST', '/api/restore-edge', { caseId: 'case:신규2027', edgeId: 'e:auto:sup' }],
    ['GET', '/api/suppressed-edges'],
    ['GET', '/api/undated-docs'],
    ['POST', '/api/docs/date', { docId: 'doc:신규2027:arch', issuedOn: '2026-10-01', datePrecision: 'exact_day', dateStatus: 'confirmed' }],
    ['POST', '/api/docs/dates', { entries: [] }],
    ['POST', '/api/distill', {}],
    ['POST', '/api/sync', {}],
  ];
  for (const [m, p, body] of cloudBlocked) {
    const res = await handleDecisionWorkbenchRequest(
      wb,
      new Request(`https://cloud.example${p}`, {
        method: m,
        headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      }),
      { mode: 'cloud' },
    );
    assert.equal(res?.status, 403, `cloud mode must return 403 for ${m} ${p}`);
  }
  assert.equal((await handleDecisionWorkbenchRequest(wb, new Request('https://cloud.example/api/overview'), { mode: 'cloud' }))?.status, 200);
  assert.equal((await handleDecisionWorkbenchRequest(wb, new Request('https://cloud.example/api/cases/' + encodeURIComponent('case:신규2027')), { mode: 'cloud' }))?.status, 200);
  assert.equal((await handleDecisionWorkbenchRequest(wb, new Request('https://cloud.example/api/graph'), { mode: 'cloud' }))?.status, 200);
  assert.equal(
    (
      await handleDecisionWorkbenchRequest(
        wb,
        new Request('https://cloud.example/api/brief', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ caseId: 'case:신규2027', mode: 'op_committee', redactPii: true }),
        }),
        { mode: 'cloud' },
      )
    )?.status,
    200,
  );

  // 2. Malformed percent-encoding returns 400
  const badDecode = await handleDecisionWorkbenchRequest(
    wb,
    new Request('http://local/api/cases/%E0%A4%A'),
    { mode: 'local' },
  );
  assert.equal(badDecode?.status, 400);

  // 3. /api/graph without ?seed= dynamically picks active 2027 case
  const dynGraph = await handleDecisionWorkbenchRequest(
    wb,
    new Request('http://local/api/graph?tiers=core'),
    { mode: 'local' },
  );
  const dynGraphJson = (await dynGraph!.json()) as { nodes: KgNode[] };
  assert.ok(dynGraphJson.nodes.some((n) => n.nodeId === 'case:신규2027'));
  assert.ok(!dynGraphJson.nodes.some((n) => n.nodeId === 'doc:신규2027:arch'));

  // 4. InMemoryDecisionWorkbenchStore.upsertCaseAction sets actionStatus + partial status patch preserves metadata
  await handleDecisionWorkbenchRequest(
    wb,
    new Request('http://local/api/actions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        caseId: 'case:신규2027',
        action: {
          actionId: 'act:2027:1',
          title: '후속 점검',
          status: 'in_progress',
          clockKind: 'reply_wait',
          dueDate: '2027-01-15',
          baseDate: '2026-12-20',
          relatedDocId: 'doc:신규2027:core',
          ownerRole: '사무국장',
          note: '메모',
        },
      }),
    }),
    { mode: 'local' },
  );
  const createdAction = store.nodes.find((n) => n.nodeId === 'act:2027:1')!;
  assert.equal(createdAction.props.actionStatus, 'in_progress');
  assert.equal(createdAction.props.status, undefined);

  const patchOk = await handleDecisionWorkbenchRequest(
    wb,
    new Request('http://local/api/actions/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ caseId: 'case:신규2027', actionId: 'act:2027:1', status: 'completed' }),
    }),
    { mode: 'local' },
  );
  assert.equal(patchOk?.status, 200);
  const patchedAction = store.nodes.find((n) => n.nodeId === 'act:2027:1')!;
  assert.equal(patchedAction.props.actionStatus, 'completed');
  assert.equal(patchedAction.props.ownerRole, '사무국장');
  assert.equal(patchedAction.props.baseDate, '2026-12-20');
  assert.equal(patchedAction.props.relatedDocId, 'doc:신규2027:core');

  const patch404 = await handleDecisionWorkbenchRequest(
    wb,
    new Request('http://local/api/actions/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ caseId: 'case:신규2027', actionId: 'act:missing', status: 'open' }),
    }),
    { mode: 'local' },
  );
  assert.equal(patch404?.status, 404);

  // 5. curated suppress rejected (400); suppress -> list -> restore round-trip works
  const curSup = await handleDecisionWorkbenchRequest(
    wb,
    new Request('http://local/api/suppress-edge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ caseId: 'case:신규2027', edgeId: 'e:cur:gap' }),
    }),
    { mode: 'local' },
  );
  assert.equal(curSup?.status, 400);

  assert.equal(
    (
      await handleDecisionWorkbenchRequest(
        wb,
        new Request('http://local/api/suppress-edge', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ caseId: 'case:신규2027', edgeId: 'e:auto:sup' }),
        }),
        { mode: 'local' },
      )
    )?.status,
    200,
  );
  const listSup = (await (
    await handleDecisionWorkbenchRequest(wb, new Request('http://local/api/suppressed-edges'), { mode: 'local' })
  )!.json()) as { items: Array<{ edgeId: string }> };
  assert.deepEqual(listSup.items.map((x) => x.edgeId), ['e:auto:sup']);

  await handleDecisionWorkbenchRequest(
    wb,
    new Request('http://local/api/restore-edge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ caseId: 'case:신규2027', edgeId: 'e:auto:sup' }),
    }),
    { mode: 'local' },
  );
  assert.ok(store.edges.some((e) => e.edgeId === 'e:auto:sup'));

  // 6. Undated docs redaction + single/batch date APIs
  const undRes = (await (
    await handleDecisionWorkbenchRequest(wb, new Request('http://local/api/undated-docs?redact=1'), { mode: 'local' })
  )!.json()) as { docs: Array<{ docId: string; title: string; dateCandidates: Array<{ snippet: string }> }> };
  assert.equal(undRes.docs.length, 1);
  assert.ok(!JSON.stringify(undRes.docs[0]).includes('홍길동'));
  assert.ok(!JSON.stringify(undRes.docs[0]).includes('010-1234-5678'));

  const badDate = await handleDecisionWorkbenchRequest(
    wb,
    new Request('http://local/api/docs/date', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        docId: 'doc:신규2027:arch',
        issuedOn: '2026-10-01',
        datePrecision: 'exact_day',
        dateStatus: 'confirmed',
        candidateSource: 'raw_mtime_ref_only',
      }),
    }),
    { mode: 'local' },
  );
  assert.equal(badDate?.status, 400);

  const okDate = await handleDecisionWorkbenchRequest(
    wb,
    new Request('http://local/api/docs/dates', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        entries: [
          { docId: 'doc:신규2027:arch', issuedOn: '2026-10-01', datePrecision: 'exact_day', dateStatus: 'confirmed' },
        ],
      }),
    }),
    { mode: 'local' },
  );
  assert.equal(okDate?.status, 200);
  assert.equal((await wb.listUndatedDocs()).length, 0);

  // 7. lookupNorms sorts AMENDS_NORM chronologically by (effectiveOn ?? issuedOn)
  const norms = await wb.lookupNorms({ articleNo: '제10조' });
  assert.deepEqual(
    norms.articles[0]!.amendments.map((a) => a.docId),
    ['doc:별도합의:early', 'doc:별도합의:late'],
  );

  // 8. searchKnowledge orders coreNodes before promotedNodes & scrubs extended props
  const srch = await wb.searchKnowledge({ query: '임금', redactPii: true });
  assert.equal(srch.coreNodes[0]?.nodeId, 'doc:신규2027:core');
  assert.equal(srch.promotedNodes[0]?.nodeId, 'doc:신규2027:arch');
  assert.equal(srch.promotedCount, 1);
  assert.ok(!JSON.stringify(srch).includes('홍길동'));
  assert.ok(!JSON.stringify(srch).includes('김철수'));

  // 9. getCaseWorkspace scopes alerts, builds briefingView & filters tiers
  const ws = await wb.getCaseWorkspace('case:신규2027', { todayIso: '2026-12-23', tiers: ['core'] });
  assert.ok(ws);
  assert.equal(ws.documents.length, 1);
  assert.equal(ws.complianceGaps.length, 1);
  assert.ok(!ws.alerts.unansweredLetters.some((u) => u.docId === 'doc:타사안:pending'));
  assert.ok(ws.briefingView.nowSectionBlocks.some((b) => b.kind === 'compliance_gaps'));

  // 10. Local HTTP server /api/health exposes hasUnpushedChanges & lastPushedAt
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'union-slice3-srv-'));
  const decConn = await openDecisionDbConnection(path.join(tmp, 'data', 'local', 'decision.db'), DECISION_MIG_DIR);
  try {
    const svc = new DecisionService({
      projectRoot: tmp,
      decisionRepos: decConn.repos,
      mdVault: new LocalWorkMdVault(path.join(tmp, 'work-md')),
      contentSource: new InMemoryContentSource({
        graph: {
          schemaVersion: 3,
          projectRoot: tmp,
          documents: [],
          listedDocuments: [],
          documentsById: new Map(),
          topicsById: new Map(),
          sourcesById: new Map(),
          sourcePathsById: new Map(),
          momSourcesById: new Map(),
        },
      }),
    });
    const { url, server } = await startDecisionWorkbenchServer({ service: svc, projectRoot: tmp, port: 0 });
    try {
      const health = (await (await fetch(`${url}/api/health`)).json()) as {
        ok: boolean;
        hasUnpushedChanges: boolean;
        lastPushedAt: string | null;
      };
      assert.equal(health.ok, true);
      assert.equal(typeof health.hasUnpushedChanges, 'boolean');
      assert.equal(health.lastPushedAt, null);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    decConn.close();
    await fs.rm(tmp, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
  }

  // 11. MCP 14 tools: kg_timeline_actions + 5 new tools
  const callTool = async (name: string, args: Record<string, unknown>) =>
    handleDecisionMcpRequest(wb, {
      jsonrpc: '2.0',
      id: 99,
      method: 'tools/call',
      params: { name, arguments: args },
    });

  const tlRes = await callTool('kg_timeline_actions', { caseId: 'case:신규2027' });
  const tlData = JSON.parse(((tlRes?.result as { content: Array<{ text: string }> }).content[0]!).text) as {
    datedMilestones: unknown[];
    undatedDocs: unknown[];
    recentDocuments: unknown[];
  };
  assert.ok(Array.isArray(tlData.datedMilestones));
  assert.ok(Array.isArray(tlData.undatedDocs));
  assert.ok(Array.isArray(tlData.recentDocuments));

  // Re-add an undated doc with synthetic PII to test kg_list_undated_docs default redaction
  store.docs.push({
    relPath: 'docs/사안/신규2027/u-mcp.md',
    frontmatter: {
      id: 'doc:신규2027:u-mcp',
      title: '홍길동 MCP 미확인',
      vaultAxis: '사안',
      sourceFolder: '신규2027',
      caseIds: ['case:신규2027'],
      topicIds: [],
      docRole: 'reference',
      issuedOn: null,
      datePrecision: 'undated',
      dateStatus: 'inferred',
      caseNumbers: [],
      repliesTo: [],
      citesNorms: [],
      citesPrecedents: [],
      extractMethod: 'paired_md',
      reviewStatus: 'auto',
      summary: '요약',
      rawArtifacts: [],
      distilledAt: '2026-12-01T00:00:00Z',
    },
    body: '연락처 010-1234-5678',
  });
  const mcpUnd = await callTool('kg_list_undated_docs', { caseId: 'case:신규2027' });
  const mcpUndText = ((mcpUnd?.result as { content: Array<{ text: string }> }).content[0]!).text;
  assert.ok(!mcpUndText.includes('홍길동'));
  assert.ok(!mcpUndText.includes('010-1234-5678'));

  const mcpBadDate = await callTool('kg_set_doc_date', {
    entries: [{ docId: 'doc:신규2027:u-mcp', issuedOn: '2026-10-01', datePrecision: 'exact_day', dateStatus: 'confirmed', candidateSource: 'raw_mtime_ref_only' }],
  });
  assert.ok('error' in (mcpBadDate ?? {}));

  const mcpTooMany = await callTool('kg_set_doc_date', {
    entries: Array.from({ length: 51 }, (_, i) => ({
      docId: `doc:x:${i}`,
      issuedOn: '2026-10-01',
      datePrecision: 'exact_day',
      dateStatus: 'confirmed',
    })),
  });
  assert.ok('error' in (mcpTooMany ?? {}));

  const mcpCurSup = await callTool('kg_suppress_edge', { caseId: 'case:신규2027', edgeId: 'e:cur:gap' });
  assert.ok('error' in (mcpCurSup ?? {}));

  const mcpSup = await callTool('kg_suppress_edge', { caseId: 'case:신규2027', edgeId: 'e:auto:sup' });
  assert.ok(mcpSup && 'result' in mcpSup);
  const mcpRest = await callTool('kg_restore_edge', { caseId: 'case:신규2027', edgeId: 'e:auto:sup' });
  assert.ok(mcpRest && 'result' in mcpRest);

  const mcpAudit = await callTool('kg_audit_graph', { runSync: false });
  assert.ok(mcpAudit && 'result' in mcpAudit);
});

test('Slice 5: 3모듈 UI vm.Script 구문 검증·4탭·라벨 JSON·하드코딩 제거·gzip 50KB 미만', () => {
  const localHtml = renderDecisionWorkbenchHtml({ mode: 'local' });
  const cloudHtml = renderDecisionWorkbenchHtml({ mode: 'cloud' });

  for (const [label, html] of [['local', localHtml], ['cloud', cloudHtml]] as const) {
    // 1. Both inline executable scripts pass vm.Script
    const execScripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    assert.equal(execScripts.length, 2, `${label} HTML must have exactly 2 executable script tags`);
    for (const m of execScripts) {
      assert.doesNotThrow(() => new vm.Script(m[1]!));
    }

    // 2. decisionLabels JSON parses cleanly without exposing OP_COMMITTEE
    const jsonMatch = html.match(/<script type="application\/json" id="decisionLabels">([\s\S]*?)<\/script>/);
    assert.ok(jsonMatch, `${label} HTML must inject #decisionLabels JSON`);
    const labels = JSON.parse(jsonMatch[1]!) as { briefMode: Record<string, string> };
    assert.ok(labels.briefMode.op_committee?.includes('운영위'));
    assert.ok(!labels.briefMode.op_committee?.includes('OP_COMMITTEE'));

    // 3. 4 tabs in both desktop top nav and mobile bottom nav
    const topNav = html.match(/<div class="tabs-top-inner" id="topTabs">([\s\S]*?)<\/div>/);
    const bottomNav = html.match(/<nav class="tabs-bottom" id="bottomTabs"[\s\S]*?>([\s\S]*?)<\/nav>/);
    assert.equal([...(topNav?.[1] ?? '').matchAll(/data-tab="/g)].length, 4);
    assert.equal([...(bottomNav?.[1] ?? '').matchAll(/data-tab="/g)].length, 4);

    // 4. Responsive breakpoint, theme toggle, zero hardcoded 'case:원청교섭'
    assert.ok(html.includes('@media (max-width: 760px)'));
    assert.ok(html.includes('data-theme'));
    assert.ok(!execScripts[1]![1]!.includes('case:원청교섭'), `${label} client script must not hardcode case:원청교섭`);

    // 4b. Mobile overflow regression guards
    assert.ok(html.includes('caseShortLabel'));
    assert.ok(html.includes('case-active-head'));
    assert.ok(html.includes('formatSyncTimeShort'));
    assert.ok(html.includes('minmax(min(100%, 300px), 1fr)'));
    assert.ok(html.includes('.pill-row .btn, .item-actions .btn'));

    // 5. Gzip payload < 50KB
    const gzipBytes = zlib.gzipSync(Buffer.from(html, 'utf8')).byteLength;
    assert.ok(gzipBytes < 50 * 1024, `${label} gzip payload ${gzipBytes} bytes must be < 51200 bytes`);
  }

  assert.ok(localHtml.includes('id="btnDistill"'));
  assert.ok(localHtml.includes('id="btnSync"'));
  assert.ok(localHtml.includes('id="unpushedBadge"'));

  assert.ok(cloudHtml.includes('비공개 클라우드'));
  assert.ok(cloudHtml.includes('id="authGate"'));
  assert.ok(cloudHtml.includes('id="btnLogout"'));
  assert.ok(!cloudHtml.includes('id="btnDistill"'));
  assert.ok(!cloudHtml.includes('id="btnSync"'));
});
