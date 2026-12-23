import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runDecisionMcpStdio } from '../decision/mcp-server.js';
import { startDecisionWorkbenchServer } from '../decision/server.js';
import type { BriefMode, KgNodeKind } from '../domain/decision-ontology.js';
import { parseOrganSeatType, summarizeOrganQuorum } from '../domain/organ-governance.js';
import type {
  AliasMatchMode,
  PersonStatus,
  PublicDisclosure,
} from '../domain/types.js';
import { type PdfPaperSize, generateDocumentPdf } from '../pdf/generate-pdf.js';
import { buildInternalReports } from '../reports/build-internal-reports.js';
import { runPrivacyAudit } from '../services/audit-privacy.js';
import { pushDecisionToCloud } from '../services/decision-cloud-push.js';
import { DecisionService } from '../services/decision-service.js';
import { exportDirectoryMarkdown } from '../services/export-markdown.js';
import { exportPublicProjection } from '../services/export-public.js';
import { importLegacyData } from '../services/import-legacy.js';
import { MemberService, parseRoleScope } from '../services/member-service.js';
import {
  HttpCommitteeRosterTarget,
  syncOperatingCommitteeRoster,
  type CommitteeRosterTarget,
} from '../services/sync-committee.js';
import {
  HttpCounterpartOrgSyncTarget,
  activateOrgRevision,
  compareOrgRevisions,
  createDraftOrgRevisionFromActive,
  ensureDefaultPolsOrgRevision,
  syncCounterpartOrgCatalog,
  type CounterpartOrgSyncTarget,
} from '../services/sync-org-catalog.js';
import { syncMasterConfig } from '../services/sync-config.js';
import { syncLedgerFromFile } from '../services/sync-ledger.js';
import { buildSite } from '../site/build-site.js';
import { generateRedirects } from '../site/generate-redirects.js';
import { validateSite } from '../site/validate-site.js';
import { LocalFileStorage } from '../storage/blob-storage.js';
import { FileSystemContentSource } from '../storage/content-source.js';
import { openSqliteConnection } from '../storage/sqlite/client.js';
import {
  LocalSqliteCommitteeRosterTarget,
  LocalSqliteCounterpartOrgTarget,
} from '../storage/sqlite/committee-local-target.js';
import { openDecisionDbConnection } from '../storage/sqlite/decision-repositories.js';
import { migrateSqlite } from '../storage/sqlite/migrate.js';
import { SqliteUnionRepositories } from '../storage/sqlite/repositories.js';
import { LocalWorkRawSource } from '../storage/work-distiller.js';
import { LocalWorkMdVault } from '../storage/work-md-vault.js';
import { flagAll, flagOne, parseArgs, requireFlag } from './args.js';

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
);
const DEFAULT_DB_PATH = path.join(ROOT, 'data', 'local', 'union.db');
const DEFAULT_MIGRATIONS_DIR = path.join(ROOT, 'drizzle');
const DEFAULT_RAW_DIR = path.join(ROOT, '_raw');

function printHelp(): void {
  console.log(`union-portal CLI

사용법:
  union migrate
  union sync-config
  union import-legacy --accounting <path> --workplace <path>
  union sync-ledger --file <ledger.xlsx|ledger.json>
  union member list [--unit <CODE>] [--status <status|all>] [--include-external]
  union member join --name <name> --unit <unit> [--birth YYMMDD] [--phone ...] [--doc ...]
  union member withdraw [--id M-XXXX | --name <name>] [--category ...] [--refund-tx ...]
  union member rejoin [--id M-XXXX | --name <name>] [--unit ...]
  union member transfer [--id M-XXXX | --name <name>] --to-unit <unit>
  union external list
  union external add --name <name> [--org ...] [--category ...] [--phone ...]
  union role list [--active | --history] [--scope <scope>] [--person M-XXXX|E-XXXX]
  union role appoint --person <id|name> --title <title> [--scope <scope>] [--org <org>] [--term <기수>] [--from YYYY-MM] [--appointed-on YYYY-MM-DD] [--order N] [--disclosure public_official|masked] [--doc <mom:...>] [--note ...]
  union role transfer --role <R-XXXX> --new-title <title> [--new-org <org>] [--new-scope <scope>] [--date YYYY-MM-DD] [--term <기수>] [--order N] [--doc <mom:...>] [--reason ...]
  union role end --role <R-XXXX> [--to YYYY-MM] [--ended-on YYYY-MM-DD] [--reason 임기만료|사임|보직변경] [--note ...]
  union role add --person <person_id> --org <org> --title <title> --disclosure <public_official|masked> [--valid-from YYYY-MM] [--valid-to YYYY-MM]
  union role set-disclosure --role R-XXXX --disclosure <public_official|masked>
  union organ list [--organ <CODE>] [--active | --history]
  union organ assign --organ <CODE> --person <id|name> --seat <chair|voting|observer> [--role R-XXXX] [--title ...] [--term ...] [--from YYYY-MM] [--order N] [--note ...]
  union organ end --id <OM-XXXX> [--to YYYY-MM] [--ended-on YYYY-MM-DD] [--reason ...]
  union sync-committee [--target local|remote|both] [--committee-db <path>] [--url <https://...>] [--initial-pin <4-6digits>] [--dry-run]
  union org-catalog <seed|list|show|diff|clone-draft|activate> [--org POLS] [--revision <id>] [--from <id>] [--to <id>] [--label <버전명>] [--effective-from YYYY-MM-DD] [--reg <근거>] [--summary <요약>]
  union sync-org-catalog [--org POLS] [--revision <id>] [--target local|remote|both] [--committee-db <path>] [--url <https://...>] [--dry-run]
  union alias list
  union alias add --alias <alias> --person <person_id> [--mode exact|context_title]
  union link list [--doc <doc_id> | --tx <tx_id>]
  union link add --doc <doc_id> --tx <tx_id> [--note ...]
  union link remove --doc <doc_id> --tx <tx_id>
  union export-md
  union export-public
  union audit-privacy
  union build-site [--out <_site>] [--base-url <url>]
  union validate-site [--ci] [--site <_site>]
  union build-reports [--month YYYY-MM|latest] [--year YYYY] [--out <reports>]
  union pdf <doc_id> [--size A2|A3|A4] [--out <path>] [--site <_site>]
  union generate-redirects [--out <redirects>] [--base-url <url>]
  union decision distill [--raw-dir <path>] [--md-dir <path>] [--force]
  union decision audit-md [--raw-dir <path>] [--md-dir <path>]
  union decision sync [--md-dir <path>] [--decision-db <path>]
  union decision status [--md-dir <path>] [--decision-db <path>]
  union decision query <text> [--case <case_id>] [--kind <kind>] [--redact]
  union decision brief --case <case_id> [--agenda <id>] [--mode negotiation|letter|hearing|op_committee] [--redact] [--out <path>]
  union decision push [--url <https://...>] [--secret <token>] [--redact] [--dry-run]
  union decision serve [--port 8790] [--raw-dir <path>] [--md-dir <path>] [--decision-db <path>]
  union decision mcp [--raw-dir <path>] [--md-dir <path>] [--decision-db <path>]
  union decision mcp [--md-dir <path>] [--decision-db <path>]`);
}

async function main(): Promise<void> {
  const parsed = parseArgs(process.argv.slice(2));
  const [cmd, sub] = parsed.positionals;

  if (!cmd || cmd === '--help' || cmd === 'help') {
    printHelp();
    return;
  }

  // DB-free site, PDF, CI validation, and redirect commands
  if (cmd === 'build-site') {
    const res = await buildSite({
      projectRoot: ROOT,
      outDir: flagOne(parsed, 'out'),
      baseUrl: flagOne(parsed, 'base-url'),
    });
    console.log(
      `정적 사이트 빌드 완료: pages=${res.pagesWritten}, public=${res.docsPublished}, unlisted=${res.docsUnlisted}, skippedInternal=${res.docsSkippedInternal}, monthly=${res.monthlyReports}, annual=${res.annualReports}`,
    );
    if (res.warnings.length > 0) {
      for (const w of res.warnings) {
        console.log('  경고:', w);
      }
    }
    return;
  }

  if (cmd === 'pdf') {
    const docId = sub ?? flagOne(parsed, 'doc');
    if (!docId) {
      throw new Error('문서 ID가 필요합니다: union pdf <doc_id>');
    }
    const sizeRaw = flagOne(parsed, 'size')?.toUpperCase() as PdfPaperSize | undefined;
    if (sizeRaw && !['A2', 'A3', 'A4'].includes(sizeRaw)) {
      throw new Error('--size 옵션은 A2, A3, A4 중 하나여야 합니다.');
    }
    const res = await generateDocumentPdf({
      projectRoot: ROOT,
      docId,
      size: sizeRaw,
      outPath: flagOne(parsed, 'out'),
      siteDir: flagOne(parsed, 'site'),
    });
    console.log(
      `PDF 생성 완료: ${res.outPath} (${res.size}, ${res.pageCount}p, ${res.fileSize} bytes)`,
    );
    return;
  }

  if (cmd === 'generate-redirects') {
    const res = await generateRedirects({
      projectRoot: ROOT,
      outDir: flagOne(parsed, 'out'),
      baseUrl: flagOne(parsed, 'base-url'),
    });
    console.log(
      `리다이렉트 생성 완료: accounting=${res.accountingRedirects}, workplace=${res.workplaceRedirects} (${res.outDir})`,
    );
    return;
  }

  const dbPath = flagOne(parsed, 'db') ?? DEFAULT_DB_PATH;

  if (cmd === 'validate-site') {
    const ci = parsed.flags.has('ci');
    const siteDir = flagOne(parsed, 'site');
    if (ci) {
      const res = await validateSite({ projectRoot: ROOT, siteDir, ci: true });
      console.log(
        `사이트 검증 (CI): ok=${res.ok}, html=${res.htmlFilesChecked}, links=${res.linksChecked}, ledger=${res.ledgerRecordsChecked}, errors=${res.errors.length}`,
      );
      if (res.errors.length > 0) {
        for (const err of res.errors.slice(0, 20)) console.error(' -', err);
        process.exitCode = 1;
      }
      return;
    }

    if (!fs.existsSync(dbPath)) {
      throw new Error(
        `로컬 DB(${dbPath})가 없습니다. CI 환경에서는 --ci 플래그를 사용하세요.`,
      );
    }
    const connLocal = await openSqliteConnection(dbPath);
    try {
      await migrateSqlite(connLocal.client, DEFAULT_MIGRATIONS_DIR);
      const repos = new SqliteUnionRepositories(connLocal.db);
      const res = await validateSite({
        projectRoot: ROOT,
        siteDir,
        ci: false,
        repos,
      });
      console.log(
        `사이트 검증 (로컬): ok=${res.ok}, html=${res.htmlFilesChecked}, links=${res.linksChecked}, ledger=${res.ledgerRecordsChecked}, errors=${res.errors.length}`,
      );
      if (res.errors.length > 0) {
        for (const err of res.errors.slice(0, 20)) console.error(' -', err);
        process.exitCode = 1;
      }
    } finally {
      connLocal.close();
    }
    return;
  }

  if (cmd === 'decision') {
    const readEnvKey = (key: string): string | undefined => {
      const fromEnv = process.env[key]?.trim();
      if (fromEnv) return fromEnv;
      const envPath = path.join(ROOT, '.env');
      if (!fs.existsSync(envPath)) return undefined;
      for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
        const m = line.match(new RegExp(`^\\s*${key}\\s*=\\s*(.+?)\\s*$`));
        if (m?.[1]) return m[1].replace(/^['"]|['"]$/g, '').trim();
      }
      return undefined;
    };

    const rawDir = flagOne(parsed, 'raw-dir') ?? readEnvKey('WORK_RAW_ROOT') ?? 'G:\\내 드라이브\\Work';
    const mdDir = flagOne(parsed, 'md-dir') ?? readEnvKey('WORK_MD_ROOT') ?? 'G:\\내 드라이브\\work-md';
    const decisionDbPath = flagOne(parsed, 'decision-db') ?? path.join(ROOT, 'data', 'local', 'decision.db');
    const decisionMigDir = path.join(ROOT, 'drizzle', 'decision');

    const decConn = await openDecisionDbConnection(decisionDbPath, decisionMigDir);
    let unionConn: Awaited<ReturnType<typeof openSqliteConnection>> | null = null;
    try {
      // Strictly open union.db read-only if present; NEVER create an empty union.db or run migrations here
      let readOnlyUnion: ConstructorParameters<typeof DecisionService>[0]['unionRepos'] = null;
      if (fs.existsSync(dbPath)) {
        unionConn = await openSqliteConnection(dbPath);
        const uRepos = new SqliteUnionRepositories(unionConn.db);
        readOnlyUnion = {
          units: uRepos.units,
          organs: uRepos.organs,
          ledger: uRepos.ledger,
          links: uRepos.links,
          people: { getDirectoryBundle: () => uRepos.people.getDirectoryBundle() },
        };
      }

      const rawSource = fs.existsSync(rawDir) ? new LocalWorkRawSource(rawDir) : null;
      const mdVault = new LocalWorkMdVault(mdDir);
      const contentSource = new FileSystemContentSource(ROOT);
      const decisionService = new DecisionService({
        projectRoot: ROOT,
        decisionRepos: decConn.repos,
        mdVault,
        contentSource,
        rawSource,
        unionRepos: readOnlyUnion,
      });

      if (sub === 'distill') {
        const res = await decisionService.distill({ force: parsed.flags.has('force') });
        console.log(
          `원본→MD 정본화 완료: raw=${res.rawFilesScanned}, groups=${res.groupsPlanned}, casesSeeded=${res.casesSeeded}, written=${res.docsWritten}, skippedCurated=${res.docsSkippedCurated}, needsReview=${res.needsReviewCount}, inheritedDates=${res.inheritedConfirmedDates}, ambiguousSha=${res.ambiguousSha256Warnings.length}, renamedOrphans=${res.renamedOrphanMdFiles.length}`,
        );
        console.log('  추출 방식 집계:', JSON.stringify(res.byMethod));
        return;
      }

      if (sub === 'audit-md') {
        const report = await decisionService.runFullAudit();
        const sem = report.semanticAudit;
        console.log(
          `MD 볼트 감사(Stage 1): raw=${report.rawFileCount}, docs=${report.vaultDocCount}, cases=${report.caseCount}, curated=${report.curatedDocsCount}, unmapped=${report.unmappedRawPaths.length}, stale=${report.staleRawPaths.length}, invalidDocs=${report.invalidDocs.length}, invalidCases=${report.invalidCases.length}, needsReview=${report.needsReviewDocs.length}`,
        );
        console.log(
          `지식그래프 의미 감사(Stage 2): danglingEdges=${sem.danglingEdges}, frontmatterDateMismatches=${sem.frontmatterDateMismatches}, supersedesCycles=${sem.supersedesCycles}, treatmentScopeViolations=${sem.treatmentScopeViolations}, undatedQueue=${sem.undatedQueueCount}, ambiguousSlots=${sem.ambiguousSlots.length}, complianceGaps=${sem.complianceGapsCount}, staleSuppressed=${sem.staleSuppressedEdgeIds.length}, renamedOrphans=${sem.renamedOrphanMdFiles.length}`,
        );
        if (
          report.invalidDocs.length > 0 ||
          report.invalidCases.length > 0 ||
          report.unmappedRawPaths.length > 0 ||
          report.hasFatalViolations
        ) {
          if (report.unmappedRawPaths.length > 0) console.log('  미매핑 원본 수:', report.unmappedRawPaths.length);
          if (report.invalidDocs.length > 0) console.log('  무효 문서:', report.invalidDocs.slice(0, 10));
          if (report.invalidCases.length > 0) console.log('  무효 사안:', report.invalidCases.slice(0, 10));
          process.exitCode = 1;
        }
        return;
      }

      if (sub === 'sync') {
        const stats = await decisionService.sync();
        console.log(
          `지식그래프 동기화 완료: docs=${stats.docsCount}, cases=${stats.casesCount}, nodes=${stats.nodesCount}, edges=${stats.edgesCount}, chunks=${stats.chunksCount}, portalLinked=${stats.portalLinked}, financeLinked=${stats.financeLinked}, undated=${stats.undatedDocsCount ?? 0}, archiveEdges=${stats.archiveEdgesCount ?? 0}, conflicts=${stats.conflictsCount ?? 0}`,
        );
        return;
      }

      if (sub === 'status') {
        const ov = await decisionService.getOverview();
        console.log(
          `의사결정 KG 현황: cases=${ov.cases.length}, unansweredLetters=${ov.alerts.unansweredLetters.length}, actions=${ov.alerts.actions.length}, totalFinanceKrw=${ov.totalFinanceKrw}`,
        );
        console.log('  노드 집계:', JSON.stringify(ov.nodeCounts));
        console.log('  관계 집계:', JSON.stringify(ov.edgeCounts));
        if (ov.opCommitteeQuorum) {
          console.log(
            `  운영위원회 정족수: voting=${ov.opCommitteeQuorum.votingCount}, quorum=${ov.opCommitteeQuorum.quorumRequired}, observer=${ov.opCommitteeQuorum.observerCount}`,
          );
        }
        return;
      }

      if (sub === 'query') {
        const q = parsed.positionals[2] ?? flagOne(parsed, 'q') ?? '';
        if (!q) throw new Error('검색어가 필요합니다: union decision query <검색어>');
        const res = await decisionService.searchKnowledge({
          query: q,
          caseId: flagOne(parsed, 'case'),
          kind: flagOne(parsed, 'kind') as KgNodeKind | undefined,
          limit: 15,
          redactPii: parsed.flags.has('redact'),
        });
        console.log(`검색 결과("${q}"): nodes=${res.nodes.length}, chunks=${res.chunks.length}`);
        for (const n of res.nodes.slice(0, 10)) {
          console.log(`  [${n.kind}] ${n.nodeId} — ${n.label}`);
        }
        for (const c of res.chunks.slice(0, 10)) {
          console.log(`  [원문 ${c.pageNo ? `p.${c.pageNo}` : 'MD'}] ${c.docNodeId} (${c.headingPath})`);
        }
        return;
      }

      if (sub === 'brief') {
        const caseId = requireFlag(parsed, 'case');
        const rawMode = flagOne(parsed, 'mode') ?? 'negotiation';
        const mode: BriefMode = (rawMode === 'committee' ? 'op_committee' : rawMode) as BriefMode;
        const outPath = flagOne(parsed, 'out');
        const brief = await decisionService.generateBrief({
          caseId,
          agendaId: flagOne(parsed, 'agenda'),
          mode,
          redactPii: parsed.flags.has('redact'),
          outPath,
        });
        if (outPath) {
          console.log(`브리프 저장 완료: md=${brief.savedMarkdownPath}, html=${brief.savedHtmlPath} (redacted=${brief.redacted})`);
        } else {
          console.log(brief.markdown);
        }
        return;
      }

      if (sub === 'push') {
        const dryRun = parsed.flags.has('dry-run');
        const redactPii = parsed.flags.has('redact');
        const baseUrl = flagOne(parsed, 'url') ?? readEnvKey('DECISION_CLOUD_URL') ?? '';
        const secret = flagOne(parsed, 'secret') ?? readEnvKey('DECISION_SYNC_SECRET') ?? '';
        const opCommitteeQuorum = await decisionService.getOpCommitteeQuorum();
        const directoryBundle =
          redactPii && readOnlyUnion?.people
            ? await readOnlyUnion.people.getDirectoryBundle()
            : null;
        const result = await pushDecisionToCloud({
          projectRoot: ROOT,
          decisionRepos: decConn.repos,
          mdVault,
          opCommitteeQuorum,
          baseUrl,
          secret,
          redactPii,
          directoryBundle,
          dryRun,
        });
        console.log(
          `${result.dryRun ? '[DRY-RUN] ' : ''}클라우드 동기화 완료 (${result.target}): nodes=${result.nodesCount}, edges=${result.edgesCount}, chunks=${result.chunksCount}, docs=${result.docsCount}, changedDocs=${result.changedDocsCount}, skippedDocs=${result.skippedUnchangedDocsCount}, deletedDocs=${result.deletedDocsCount}, requests=${result.requestsSent}, redacted=${result.redacted}`,
        );
        return;
      }

      if (sub === 'serve') {
        const port = Number(flagOne(parsed, 'port') ?? 8790);
        const { url } = await startDecisionWorkbenchServer({
          service: decisionService,
          projectRoot: ROOT,
          port,
        });
        console.log(`의사결정 상황실 실행 중 (로컬 루프백 전용): ${url}`);
        console.log(`  원본 폴더: ${rawDir}`);
        console.log(`  MD 볼트: ${mdDir}`);
        console.log(`  파생 KG DB: ${decisionDbPath}`);
        await new Promise<void>(() => {
          // keep server alive until SIGINT/SIGTERM
        });
        return;
      }

      if (sub === 'mcp') {
        await runDecisionMcpStdio(decisionService);
        return;
      }

      throw new Error(`알 수 없는 decision 하위 명령입니다: ${sub ?? '(없음)'}`);
    } finally {
      if (unionConn) unionConn.close();
      decConn.close();
    }
  }

  const conn = await openSqliteConnection(dbPath);
  try {
    if (cmd === 'migrate') {
      const applied = await migrateSqlite(conn.client, DEFAULT_MIGRATIONS_DIR);
      console.log(
        `DB 마이그레이션 완료 (${dbPath}): ${applied.length > 0 ? applied.join(', ') : '최신 상태'}`,
      );
      return;
    }

    // Ensure schema exists before running data commands
    await migrateSqlite(conn.client, DEFAULT_MIGRATIONS_DIR);
    const repos = new SqliteUnionRepositories(conn.db);
    const blobs = new LocalFileStorage(DEFAULT_RAW_DIR);
    const service = new MemberService(repos, blobs);

    if (cmd === 'sync-config') {
      const res = await syncMasterConfig({ projectRoot: ROOT, repos });
      console.log('마스터 설정 동기화 완료:', JSON.stringify(res));
      return;
    }

    if (cmd === 'import-legacy') {
      const acc = requireFlag(parsed, 'accounting');
      const wp = requireFlag(parsed, 'workplace');
      const summary = await importLegacyData({
        projectRoot: ROOT,
        accountingRoot: path.resolve(acc),
        workplaceRoot: path.resolve(wp),
        repos,
        blobs,
      });
      console.log('레거시 이관 완료:', JSON.stringify(summary));
      return;
    }

    if (cmd === 'sync-ledger') {
      const file = requireFlag(parsed, 'file');
      const hasConfig =
        fs.existsSync(path.join(ROOT, 'config', 'units.json')) &&
        fs.existsSync(path.join(ROOT, 'config', 'coa.json'));
      if (hasConfig) {
        await syncMasterConfig({ projectRoot: ROOT, repos });
      }
      const res = await syncLedgerFromFile(repos, file);
      console.log('원장 단방향 동기화 완료:', JSON.stringify(res));
      return;
    }

    if (cmd === 'member') {
      if (sub === 'list') {
        const unit = flagOne(parsed, 'unit');
        const status = (flagOne(parsed, 'status') ?? 'active') as
          | PersonStatus
          | 'all';
        const includeExternal = parsed.flags.has('include-external');
        const members = await repos.people.listMembers();
        const filtered = members.filter((m) => {
          if (unit && m.unitCode !== unit.toUpperCase()) return false;
          if (status !== 'all' && m.status !== status) return false;
          return true;
        });
        console.log(`조합원 ${filtered.length}명 (status=${status}):`);
        for (const m of filtered) {
          console.log(
            `  ${m.personId} | ${m.unitCode} | ${m.status} | ${m.shift || '-'} | ${m.employmentType || '-'}`,
          );
        }
        if (includeExternal) {
          const exts = await repos.people.listExternals();
          console.log(`외부인 ${exts.length}명`);
        }
        return;
      }
      if (sub === 'join') {
        const res = await service.joinMember({
          name: requireFlag(parsed, 'name'),
          unit: requireFlag(parsed, 'unit'),
          birth: flagOne(parsed, 'birth'),
          phone: flagOne(parsed, 'phone'),
          email: flagOne(parsed, 'email'),
          shift: flagOne(parsed, 'shift'),
          empType: flagOne(parsed, 'emp-type'),
          date: flagOne(parsed, 'date'),
          wish: flagOne(parsed, 'wish'),
          docs: flagAll(parsed, 'doc'),
          docNote: flagOne(parsed, 'doc-note'),
          rejoinCategory: flagOne(parsed, 'rejoin-category'),
          note: flagOne(parsed, 'note'),
        });
        console.log(
          `${res.mode} 처리 완료: ${res.member.personId} (${res.member.unitCode}, 증빙 ${res.documents.length}건)`,
        );
        return;
      }
      if (sub === 'withdraw') {
        const res = await service.withdrawMember({
          id: flagOne(parsed, 'id'),
          name: flagOne(parsed, 'name'),
          category: flagOne(parsed, 'category'),
          reason: flagOne(parsed, 'reason'),
          date: flagOne(parsed, 'date'),
          refundTx: flagOne(parsed, 'refund-tx'),
          docs: flagAll(parsed, 'doc'),
          docNote: flagOne(parsed, 'doc-note'),
        });
        console.log(
          `탈퇴 처리 완료: ${res.member.personId} (${res.event.eventDate}, 증빙 ${res.documents.length}건)`,
        );
        return;
      }
      if (sub === 'rejoin') {
        const res = await service.rejoinMember({
          id: flagOne(parsed, 'id'),
          name: flagOne(parsed, 'name'),
          unit: flagOne(parsed, 'unit'),
          birth: flagOne(parsed, 'birth'),
          phone: flagOne(parsed, 'phone'),
          email: flagOne(parsed, 'email'),
          shift: flagOne(parsed, 'shift'),
          empType: flagOne(parsed, 'emp-type'),
          wish: flagOne(parsed, 'wish'),
          date: flagOne(parsed, 'date'),
          rejoinCategory: flagOne(parsed, 'rejoin-category'),
          reason: flagOne(parsed, 'reason'),
          docs: flagAll(parsed, 'doc'),
          docNote: flagOne(parsed, 'doc-note'),
          note: flagOne(parsed, 'note'),
        });
        console.log(
          `재가입 처리 완료: ${res.member.personId} (${res.member.unitCode}, 증빙 ${res.documents.length}건)`,
        );
        return;
      }
      if (sub === 'transfer') {
        const res = await service.transferMember({
          id: flagOne(parsed, 'id'),
          name: flagOne(parsed, 'name'),
          toUnit: requireFlag(parsed, 'to-unit'),
          date: flagOne(parsed, 'date'),
          reason: flagOne(parsed, 'reason'),
        });
        console.log(
          `소속 이동 완료: ${res.member.personId} (${res.event.fromUnit} -> ${res.event.toUnit})`,
        );
        return;
      }
    }

    if (cmd === 'external') {
      if (sub === 'list') {
        const exts = await repos.people.listExternals();
        console.log(`외부인 ${exts.length}명:`);
        for (const e of exts) {
          console.log(`  ${e.personId} | ${e.org} | ${e.category} | ${e.status}`);
        }
        return;
      }
      if (sub === 'add') {
        const rec = await service.addExternal({
          name: requireFlag(parsed, 'name'),
          org: flagOne(parsed, 'org'),
          category: flagOne(parsed, 'category'),
          phone: flagOne(parsed, 'phone'),
          email: flagOne(parsed, 'email'),
          note: flagOne(parsed, 'note'),
        });
        console.log(`외부인 추가 완료: ${rec.personId} (${rec.org})`);
        return;
      }
    }

    if (cmd === 'role') {
      if (sub === 'list') {
        const onlyActive = parsed.flags.has('active');
        const onlyHistory = parsed.flags.has('history');
        const scopeFilter = flagOne(parsed, 'scope');
        const roles = await repos.people.listRoles(flagOne(parsed, 'person'));
        const filtered = roles.filter((r) => {
          const isClosed = Boolean(r.validTo || r.endedOn);
          if (onlyActive && isClosed) return false;
          if (onlyHistory && !isClosed) return false;
          if (scopeFilter && r.roleScope !== scopeFilter) return false;
          return true;
        });
        console.log(`직책 ${filtered.length}건:`);
        for (const r of filtered) {
          console.log(
            `${r.roleId} | ${r.personId} | ${r.roleScope ?? 'other'} | ${r.termLabel || '-'} | #${r.sortOrder ?? 100} | ${r.org} | ${r.title} | ${r.publicDisclosure} | ${r.validFrom ?? '-'}..${r.validTo ?? '현재'}${r.endReason ? ` (${r.endReason})` : ''}`,
          );
        }
        return;
      }
      if (sub === 'appoint') {
        const discRaw = flagOne(parsed, 'disclosure');
        if (discRaw && discRaw !== 'public_official' && discRaw !== 'masked') {
          throw new Error('disclosure는 public_official 또는 masked 여야 합니다.');
        }
        const scopeRaw = flagOne(parsed, 'scope');
        const roleScope = scopeRaw ? parseRoleScope(scopeRaw, 'executive') : undefined;
        const orderStr = flagOne(parsed, 'order');
        const sortOrder = orderStr ? Number(orderStr) : undefined;
        if (orderStr && !Number.isInteger(sortOrder)) {
          throw new Error('--order 는 정수여야 합니다.');
        }
        const role = await service.appointRole({
          personId: requireFlag(parsed, 'person'),
          org: flagOne(parsed, 'org'),
          title: requireFlag(parsed, 'title'),
          roleScope,
          disclosure: discRaw as PublicDisclosure | undefined,
          termLabel: flagOne(parsed, 'term'),
          validFrom: flagOne(parsed, 'from') ?? flagOne(parsed, 'valid-from'),
          validTo: flagOne(parsed, 'to') ?? flagOne(parsed, 'valid-to') ?? null,
          appointedOn: flagOne(parsed, 'appointed-on') ?? null,
          sortOrder,
          evidenceDocId: flagOne(parsed, 'doc'),
          note: flagOne(parsed, 'note'),
        });
        console.log(
          `직책 임명 완료: ${role.roleId} | ${role.personId} | ${role.roleScope} | ${role.title} | ${role.publicDisclosure}`,
        );
        return;
      }
      if (sub === 'transfer') {
        const discRaw = flagOne(parsed, 'disclosure');
        if (discRaw && discRaw !== 'public_official' && discRaw !== 'masked') {
          throw new Error('disclosure는 public_official 또는 masked 여야 합니다.');
        }
        const scopeRaw = flagOne(parsed, 'new-scope');
        const newScope = scopeRaw ? parseRoleScope(scopeRaw, 'executive') : undefined;
        const orderStr = flagOne(parsed, 'order');
        const sortOrder = orderStr ? Number(orderStr) : undefined;
        const res = await service.transferRole({
          roleId: requireFlag(parsed, 'role'),
          newTitle: requireFlag(parsed, 'new-title'),
          newOrg: flagOne(parsed, 'new-org'),
          newScope,
          date: flagOne(parsed, 'date'),
          termLabel: flagOne(parsed, 'term'),
          sortOrder,
          disclosure: discRaw as PublicDisclosure | undefined,
          evidenceDocId: flagOne(parsed, 'doc'),
          reason: flagOne(parsed, 'reason'),
          note: flagOne(parsed, 'note'),
        });
        console.log(
          `보직 변경 완료: ${res.closedRole.roleId}(${res.closedRole.title} 종료 ${res.closedRole.validTo}) -> ${res.appointedRole.roleId}(${res.appointedRole.title})`,
        );
        return;
      }
      if (sub === 'end') {
        const updated = await service.endRole({
          roleId: requireFlag(parsed, 'role'),
          validTo: flagOne(parsed, 'to') ?? flagOne(parsed, 'valid-to'),
          endedOn: flagOne(parsed, 'ended-on'),
          reason: flagOne(parsed, 'reason'),
          note: flagOne(parsed, 'note'),
        });
        console.log(
          `직책 종료 완료: ${updated.roleId} (${updated.title}, 종료=${updated.validTo}, 사유=${updated.endReason})`,
        );
        return;
      }
      if (sub === 'add') {
        const disclosure = requireFlag(parsed, 'disclosure') as PublicDisclosure;
        if (disclosure !== 'public_official' && disclosure !== 'masked') {
          throw new Error('disclosure는 public_official 또는 masked 여야 합니다.');
        }
        const scopeRaw = flagOne(parsed, 'scope');
        const roleScope = scopeRaw ? parseRoleScope(scopeRaw, 'executive') : undefined;
        const orderStr = flagOne(parsed, 'order');
        const role = await service.addRole({
          personId: requireFlag(parsed, 'person'),
          org: flagOne(parsed, 'org') ?? '',
          title: requireFlag(parsed, 'title'),
          disclosure,
          roleScope,
          termLabel: flagOne(parsed, 'term'),
          validFrom: flagOne(parsed, 'valid-from') ?? null,
          validTo: flagOne(parsed, 'valid-to') ?? null,
          sortOrder: orderStr ? Number(orderStr) : undefined,
          evidenceDocId: flagOne(parsed, 'doc'),
          note: flagOne(parsed, 'note'),
        });
        console.log(
          `직책 추가 완료: ${role.roleId} | ${role.personId} | ${role.title} | ${role.publicDisclosure}`,
        );
        return;
      }
      if (sub === 'set-disclosure') {
        const roleId = requireFlag(parsed, 'role');
        const disclosure = requireFlag(parsed, 'disclosure') as PublicDisclosure;
        if (disclosure !== 'public_official' && disclosure !== 'masked') {
          throw new Error('disclosure는 public_official 또는 masked 여야 합니다.');
        }
        await service.setRoleDisclosure(roleId, disclosure);
        console.log(`공개 등급 변경 완료: ${roleId} -> ${disclosure}`);
        return;
      }
    }

    if (cmd === 'organ') {
      if (sub === 'list') {
        const organFilter = flagOne(parsed, 'organ')?.toUpperCase();
        const onlyActive = parsed.flags.has('active');
        const onlyHistory = parsed.flags.has('history');
        const [organs, rows] = await Promise.all([
          repos.organs.listOrgans(),
          repos.organs.listMemberships(organFilter ? { organCode: organFilter } : undefined),
        ]);
        const filtered = rows.filter((m) => {
          const isClosed = Boolean(m.validTo || m.endedOn);
          if (onlyActive && isClosed) return false;
          if (onlyHistory && !isClosed) return false;
          return true;
        });
        console.log(`기관 ${organs.length}개 · 소속 좌석 ${filtered.length}건:`);
        for (const m of filtered) {
          console.log(
            `${m.membershipId} | ${m.organCode} | ${m.personId} | ${m.seatType} | #${m.sortOrder} | ${m.seatTitle} | ${m.validFrom ?? '-'}..${m.validTo ?? '현재'}${m.endReason ? ` (${m.endReason})` : ''}`,
          );
        }
        return;
      }
      if (sub === 'assign') {
        const orderStr = flagOne(parsed, 'order');
        const sortOrder = orderStr ? Number(orderStr) : undefined;
        if (orderStr && !Number.isInteger(sortOrder)) {
          throw new Error('--order 는 정수여야 합니다.');
        }
        const seat = await service.assignOrganSeat({
          organCode: requireFlag(parsed, 'organ'),
          personId: requireFlag(parsed, 'person'),
          seatType: parseOrganSeatType(requireFlag(parsed, 'seat')),
          roleId: flagOne(parsed, 'role') ?? undefined,
          seatTitle: flagOne(parsed, 'title'),
          termLabel: flagOne(parsed, 'term'),
          validFrom: flagOne(parsed, 'from') ?? flagOne(parsed, 'valid-from'),
          sortOrder,
          note: flagOne(parsed, 'note'),
          strict: parsed.flags.has('strict'),
        });
        console.log(
          `기관 좌석 배정 완료: ${seat.membershipId} | ${seat.organCode} | ${seat.personId} | ${seat.seatType} | ${seat.seatTitle}`,
        );
        return;
      }
      if (sub === 'end') {
        const seat = await service.endOrganSeat({
          membershipId: requireFlag(parsed, 'id'),
          validTo: flagOne(parsed, 'to') ?? flagOne(parsed, 'valid-to'),
          endedOn: flagOne(parsed, 'ended-on'),
          reason: flagOne(parsed, 'reason'),
          note: flagOne(parsed, 'note'),
        });
        console.log(
          `기관 좌석 종료 완료: ${seat.membershipId} | ${seat.organCode} | ${seat.personId} | 종료=${seat.validTo}`,
        );
        return;
      }
    }

    if (cmd === 'sync-committee') {
      const targetRaw = (flagOne(parsed, 'target') ?? 'local').toLowerCase();
      if (!['local', 'remote', 'both'].includes(targetRaw)) {
        throw new Error('--target 옵션은 local, remote, both 중 하나여야 합니다.');
      }
      const dryRun = parsed.flags.has('dry-run');
      const includePublicNames = parsed.flags.has('include-public-names');
      const initialPin = flagOne(parsed, 'initial-pin');
      const committeeDbPath =
        flagOne(parsed, 'committee-db') ??
        path.join(ROOT, 'apps', 'committee', '.local', 'committee.db');
      const committeeMigrationsDir = path.join(ROOT, 'apps', 'committee', 'drizzle');
      const targets: CommitteeRosterTarget[] = [];

      if (!dryRun) {
        if (targetRaw === 'local' || targetRaw === 'both') {
          targets.push(
            new LocalSqliteCommitteeRosterTarget({
              dbPath: committeeDbPath,
              migrationsDir: committeeMigrationsDir,
            }),
          );
        }
        if (targetRaw === 'remote' || targetRaw === 'both') {
          const url = flagOne(parsed, 'url') ?? process.env.COMMITTEE_SYNC_URL ?? '';
          const secret = process.env.ROSTER_SYNC_SECRET ?? '';
          targets.push(new HttpCommitteeRosterTarget({ baseUrl: url, secret }));
        }
      }

      const { payload, results } = await syncOperatingCommitteeRoster({
        repos,
        targets,
        currentYm: flagOne(parsed, 'ym'),
        includePublicNames,
        initialPin,
        dryRun,
      });
      const q = summarizeOrganQuorum(payload.seats);
      console.log(
        `운영위원회 스냅샷: voting=${q.votingCount}, observer=${q.observerCount}, quorumRequired=${q.quorumRequired}, hash=${payload.sourceSnapshotHash.slice(0, 12)}`,
      );
      if (dryRun) {
        for (const s of payload.seats) {
          console.log(`  ${s.memberId} | ${s.seatType} | ${s.unitCode} | #${s.sortOrder} | ${s.roleTitle}`);
        }
        return;
      }
      for (const r of results) {
        console.log(
          `동기화 완료 (${r.target}): created=${r.created}, updated=${r.updated}, deactivated=${r.deactivated}`,
        );
      }
      return;
    }

    if (cmd === 'org-catalog') {
      const orgCode = (flagOne(parsed, 'org') ?? 'POLS').toUpperCase();
      if (sub === 'seed') {
        const res = await ensureDefaultPolsOrgRevision(repos);
        console.log(
          `${res.created ? '초기 시드 생성' : '기존 개정판 유지'}: ${res.revision.revisionId} (${res.revision.versionLabel}) | nodes=${res.units.length} | hash=${res.revision.snapshotHash.slice(0, 12)}`,
        );
        return;
      }
      if (sub === 'list') {
        const rows = await repos.counterpartOrg.listRevisions(orgCode);
        console.log(`사측 조직도 개정판 (${orgCode}) 총 ${rows.length}건`);
        for (const r of rows) {
          console.log(
            `  ${r.revisionId} | ${r.status} | ${r.effectiveFrom}~${r.effectiveTo ?? '현행'} | ${r.versionLabel} | hash=${r.snapshotHash.slice(0, 12)}`,
          );
        }
        return;
      }
      if (sub === 'show') {
        const revId = flagOne(parsed, 'revision');
        const rev = revId
          ? await repos.counterpartOrg.findRevisionById(revId)
          : await repos.counterpartOrg.findActiveRevision(orgCode);
        if (!rev) throw new Error('표시할 조직도 개정판을 찾을 수 없습니다.');
        const units = await repos.counterpartOrg.listUnits(rev.revisionId);
        console.log(
          `${rev.revisionId} (${rev.versionLabel}) [${rev.status}] · ${rev.regulationRef} · nodes=${units.length}`,
        );
        for (const u of units) {
          console.log(
            `  [${u.sortOrder}] ${u.unitKey} (${u.nodeKind}/${u.recipientRole}) parent=${u.parentKey ?? '-'} | ${u.orgName} | ${u.headTitle || '-'}`,
          );
        }
        return;
      }
      if (sub === 'diff') {
        const fromId = requireFlag(parsed, 'from');
        const toId = requireFlag(parsed, 'to');
        const { from, to, diff } = await compareOrgRevisions(repos, fromId, toId);
        console.log(`조직도 비교: ${from.revisionId} -> ${to.revisionId}`);
        console.log(
          `  신설=${diff.added.length}, 폐지=${diff.removed.length}, 명칭변경=${diff.renamed.length}, 소속이동=${diff.moved.length}, 업무변경=${diff.dutiesChanged.length}`,
        );
        for (const u of diff.added) console.log(`  + ${u.unitKey}: ${u.orgName} (${u.headTitle || '-'})`);
        for (const u of diff.removed) console.log(`  - ${u.unitKey}: ${u.orgName} (${u.headTitle || '-'})`);
        for (const r of diff.renamed) console.log(`  ~ ${r.unitKey}: ${r.fromOrgName} -> ${r.toOrgName}`);
        for (const m of diff.moved) console.log(`  > ${m.unitKey}: ${m.fromParentKey ?? '-'} -> ${m.toParentKey ?? '-'}`);
        return;
      }
      if (sub === 'clone-draft') {
        const revisionId = requireFlag(parsed, 'revision');
        const versionLabel = requireFlag(parsed, 'label');
        const effectiveFrom = requireFlag(parsed, 'effective-from');
        const res = await createDraftOrgRevisionFromActive(repos, {
          orgCode,
          revisionId,
          versionLabel,
          effectiveFrom,
          regulationRef: flagOne(parsed, 'reg'),
          changeSummary: flagOne(parsed, 'summary'),
        });
        console.log(
          `초안 개정판 생성 완료: ${res.revision.revisionId} (${res.revision.versionLabel}) | nodes=${res.units.length}`,
        );
        return;
      }
      if (sub === 'activate') {
        const revisionId = requireFlag(parsed, 'revision');
        const rev = await activateOrgRevision(repos, revisionId, flagOne(parsed, 'prev-effective-to'));
        console.log(
          `현행(active) 승격 완료: ${rev.revisionId} (${rev.versionLabel}) | effectiveFrom=${rev.effectiveFrom}`,
        );
        return;
      }
      throw new Error(`알 수 없는 org-catalog 하위 명령입니다: ${sub ?? '(없음)'}`);
    }

    if (cmd === 'sync-org-catalog') {
      const targetRaw = (flagOne(parsed, 'target') ?? 'local').toLowerCase();
      if (!['local', 'remote', 'both'].includes(targetRaw)) {
        throw new Error('--target 옵션은 local, remote, both 중 하나여야 합니다.');
      }
      const dryRun = parsed.flags.has('dry-run');
      const orgCode = (flagOne(parsed, 'org') ?? 'POLS').toUpperCase();
      const revisionId = flagOne(parsed, 'revision');
      const committeeDbPath =
        flagOne(parsed, 'committee-db') ??
        path.join(ROOT, 'apps', 'committee', '.local', 'committee.db');
      const committeeMigrationsDir = path.join(ROOT, 'apps', 'committee', 'drizzle');
      const targets: CounterpartOrgSyncTarget[] = [];

      if (!dryRun) {
        if (targetRaw === 'local' || targetRaw === 'both') {
          targets.push(
            new LocalSqliteCounterpartOrgTarget({
              dbPath: committeeDbPath,
              migrationsDir: committeeMigrationsDir,
            }),
          );
        }
        if (targetRaw === 'remote' || targetRaw === 'both') {
          const url = flagOne(parsed, 'url') ?? process.env.COMMITTEE_SYNC_URL ?? '';
          const secret = process.env.ROSTER_SYNC_SECRET ?? '';
          targets.push(new HttpCounterpartOrgSyncTarget({ baseUrl: url, secret }));
        }
      }

      const { payload, results } = await syncCounterpartOrgCatalog({
        repos,
        orgCode,
        revisionId,
        targets,
        dryRun,
      });
      console.log(
        `사측 조직도 스냅샷: ${payload.revisionId} (${payload.versionLabel}) | units=${payload.units.length} | hash=${payload.snapshotHash.slice(0, 12)}`,
      );
      if (dryRun) return;
      for (const r of results) {
        console.log(
          `동기화 완료 (${r.target}): revision=${r.revisionId}, units=${r.unitCount}, hash=${r.snapshotHash.slice(0, 12)}`,
        );
      }
      return;
    }

    if (cmd === 'alias') {
      if (sub === 'list') {
        const aliases = await repos.people.listAliases();
        console.log(`별칭 규칙 ${aliases.length}건`);
        return;
      }
      if (sub === 'add') {
        const row = await service.addAlias({
          alias: requireFlag(parsed, 'alias'),
          personId: requireFlag(parsed, 'person'),
          matchMode: (flagOne(parsed, 'mode') ?? 'exact') as AliasMatchMode,
          note: flagOne(parsed, 'note'),
        });
        console.log(`별칭 추가 완료: ${row.personId} (${row.matchMode})`);
        return;
      }
    }

    if (cmd === 'link') {
      if (sub === 'list') {
        const docId = flagOne(parsed, 'doc');
        const txId = flagOne(parsed, 'tx');
        const rows = docId
          ? await repos.links.listByDocId(docId)
          : txId
            ? await repos.links.listByTxId(txId)
            : await repos.links.listAll();
        console.log(`문서-거래 연결 ${rows.length}건`);
        for (const l of rows) {
          console.log(`  ${l.docId} <-> ${l.txId} (${l.relationNote || '-'})`);
        }
        return;
      }
      if (sub === 'add') {
        const row = await service.linkDocumentLedger({
          docId: requireFlag(parsed, 'doc'),
          txId: requireFlag(parsed, 'tx'),
          relationNote: flagOne(parsed, 'note'),
        });
        console.log(`연결 추가 완료: ${row.docId} <-> ${row.txId}`);
        return;
      }
      if (sub === 'remove') {
        const res = await service.unlinkDocumentLedger({
          docId: requireFlag(parsed, 'doc'),
          txId: requireFlag(parsed, 'tx'),
        });
        console.log(
          res.removed
            ? `연결 해제 완료: ${res.docId} <-> ${res.txId}`
            : `해제할 연결이 없습니다: ${res.docId} <-> ${res.txId}`,
        );
        return;
      }
    }

    if (cmd === 'export-md') {
      const res = await exportDirectoryMarkdown({ projectRoot: ROOT, repos });
      console.log(
        `마크다운 생성 완료: directory/ ${res.directoryFiles.length}개 + 서류 카드 ${res.applicationCards.length}개`,
      );
      return;
    }

    if (cmd === 'export-public') {
      const res = await exportPublicProjection({ projectRoot: ROOT, repos });
      console.log('공개 투영 내보내기 완료:', JSON.stringify(res));
      return;
    }

    if (cmd === 'build-reports') {
      const month = flagOne(parsed, 'month') ?? 'latest';
      const yearStr = flagOne(parsed, 'year');
      const year = yearStr ? Number(yearStr) : undefined;
      if (yearStr && !Number.isInteger(year)) {
        throw new Error('--year 옵션은 4자리 정수여야 합니다.');
      }
      const res = await buildInternalReports({
        projectRoot: ROOT,
        repos,
        month,
        year,
        outDir: flagOne(parsed, 'out'),
      });
      console.log(
        `내부 보고서 생성 완료: monthly=${res.monthlyPath}, annual=${res.annualPath} (month=${res.targetMonth}, year=${res.targetYear}, records=${res.totalRecords})`,
      );
      return;
    }

    if (cmd === 'audit-privacy') {
      const report = await runPrivacyAudit({ projectRoot: ROOT, repos });
      console.log(
        `공개 투영 검사: files=${report.publicFilesScanned}, ledgerErrors=${report.publicLedgerErrors.length}, privacyErrors=${report.publicPrivacyErrors.length}`,
      );
      if (report.publicLedgerErrors.length > 0) {
        console.log('  원장 오류:', report.publicLedgerErrors.slice(0, 10));
      }
      if (report.publicPrivacyErrors.length > 0) {
        console.log('  공개 개인정보 오류:', report.publicPrivacyErrors.slice(0, 10));
      }

      const totalDocFindings = report.documentFindings.reduce(
        (acc, d) => acc + d.findings.length,
        0,
      );
      console.log(
        `문서 감사 완료: audited=${report.documentsAudited}, flaggedDocs=${report.documentFindings.length}, totalFindings=${totalDocFindings}`,
      );
      for (const item of report.documentFindings) {
        const byType: Record<string, number> = {};
        for (const f of item.findings) {
          byType[f.type] = (byType[f.type] ?? 0) + 1;
        }
        const detail = item.findings
          .map((f) => `L${f.line}:${f.type}(${f.maskedToken})`)
          .join(', ');
        console.log(
          `  - [${item.docId}] ${item.file} (${item.visibility}) => ${JSON.stringify(byType)} | ${detail}`,
        );
      }

      if (
        report.publicLedgerErrors.length > 0 ||
        report.publicPrivacyErrors.length > 0 ||
        report.documentFindings.length > 0
      ) {
        process.exitCode = 1;
      }
      return;
    }

    throw new Error(`알 수 없는 명령입니다: ${cmd} ${sub ?? ''}`);
  } finally {
    conn.close();
  }
}

main().catch((err) => {
  console.error('오류:', err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
