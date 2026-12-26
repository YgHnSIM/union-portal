import fs from 'node:fs';
import path from 'node:path';
import { validateLedgerRecords } from '../domain/accounting.js';
import { listPublicBranchRoutes } from '../domain/branch-settlement.js';
import { CATEGORY_REGISTRY } from '../domain/content-graph.js';
import {
  getAttr,
  isElement,
  parseHtmlDocument,
  type AstDocument,
  type AstNode,
} from '../domain/html-ast.js';
import {
  createPrivacyVerifier,
  formatPrivacyFinding,
  policyForDocument,
  policyForSiteRoute,
  verifyPublicProjectionTexts,
  type PrivacyVerifierMaterial,
} from '../domain/privacy.js';
import {
  type PublicLedgerJson,
  type PublicOfficialsJson,
  publicLedgerToEntries,
} from '../domain/public-projection.js';
import {
  buildSiteRouteManifest,
  type SiteRouteContract,
} from '../domain/site-routes.js';
import type {
  Account,
  DirectoryBundle,
  DocumentRecordV3,
  Unit,
} from '../domain/types.js';
import {
  FileSystemContentSource,
  type ContentSource,
} from '../storage/content-source.js';
import { readConfiguredPrivacySalt } from '../storage/privacy-salt.js';
import type { UnionRepositories } from '../storage/repositories.js';
import { findMarkdownSyntaxResidues } from './markdown.js';
import { SITE_BASE_URL, canonicalUrlForRoute } from './shell.js';

export interface ValidateSiteOptions {
  projectRoot: string;
  siteDir?: string;
  ci?: boolean;
  repos?: UnionRepositories;
  salt?: string;
  currentYm?: string;
  contentSource?: ContentSource;
}

export interface ValidateSiteResult {
  ok: boolean;
  mode: 'ci' | 'local';
  htmlFilesChecked: number;
  linksChecked: number;
  ledgerRecordsChecked: number;
  errors: string[];
  warnings: string[];
}

interface SiteDirectoryIndex {
  files: Set<string>;
  dirs: Set<string>;
  htmlFiles: Array<{ absPath: string; relPosix: string }>;
}

function indexSiteDirectory(siteDir: string): SiteDirectoryIndex {
  const files = new Set<string>();
  const dirs = new Set<string>(['']);
  const htmlFiles: Array<{ absPath: string; relPosix: string }> = [];

  const walk = (cur: string, relPrefix: string): void => {
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      const target = path.join(cur, entry.name);
      const relPosix = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        dirs.add(relPosix);
        walk(target, relPosix);
      } else if (entry.isFile()) {
        files.add(relPosix);
        if (entry.name.endsWith('.html')) {
          htmlFiles.push({ absPath: target, relPosix });
        }
      }
    }
  };

  if (fs.existsSync(siteDir)) {
    walk(siteDir, '');
  }
  return { files, dirs, htmlFiles };
}

interface ExtractedStructure {
  hasViewport: boolean;
  robotsContent?: string;
  visibleArchiveText: string;
  links: Array<{ tag: string; attr: string; value: string }>;
}

function extractHtmlStructure(ast: AstDocument): ExtractedStructure {
  let hasViewport = false;
  let robotsContent: string | undefined;
  const visibleArchiveChunks: string[] = [];
  const links: Array<{ tag: string; attr: string; value: string }> = [];

  const walk = (
    node: AstNode,
    inHead: boolean,
    skipText: boolean,
    skipCode: boolean,
  ): void => {
    if ('value' in node && node.nodeName === '#text') {
      if (!skipText && !skipCode && !inHead) {
        const txt = String(node.value || '');
        if (txt.trim()) visibleArchiveChunks.push(txt);
      }
      return;
    }

    if (!isElement(node)) {
      if ('childNodes' in node && Array.isArray(node.childNodes)) {
        for (const c of node.childNodes) {
          walk(c, inHead, skipText, skipCode);
        }
      }
      return;
    }

    const tag = node.tagName.toLowerCase();
    const nextInHead = inHead || tag === 'head';
    const nextSkipText = skipText || tag === 'script' || tag === 'style';
    const nextSkipCode = skipCode || nextSkipText || tag === 'code' || tag === 'pre';

    if (inHead && tag === 'meta') {
      const mName = (getAttr(node, 'name') ?? '').toLowerCase();
      const mContent = getAttr(node, 'content') ?? '';
      if (mName === 'viewport' && mContent.trim()) {
        hasViewport = true;
      } else if (mName === 'robots') {
        robotsContent = mContent.trim();
      }
    }

    if (tag === 'a' || tag === 'link') {
      const href = getAttr(node, 'href');
      if (href !== undefined) links.push({ tag, attr: 'href', value: href });
    }
    if (tag === 'img' || tag === 'script' || tag === 'source' || tag === 'iframe') {
      const src = getAttr(node, 'src');
      if (src !== undefined) links.push({ tag, attr: 'src', value: src });
    }

    for (const c of node.childNodes) {
      walk(c, nextInHead, nextSkipText, nextSkipCode);
    }
  };

  walk(ast, false, false, false);

  return {
    hasViewport,
    robotsContent,
    visibleArchiveText: visibleArchiveChunks.join(' '),
    links,
  };
}

export async function validateSite(
  options: ValidateSiteOptions,
): Promise<ValidateSiteResult> {
  const projectRoot = path.resolve(options.projectRoot);
  const siteDir = path.resolve(options.siteDir ?? path.join(projectRoot, '_site'));
  const ciMode = Boolean(options.ci);
  const currentYm = options.currentYm ?? new Date().toISOString().slice(0, 7);
  const errors: string[] = [];
  const warnings: string[] = [];

  // 1. Source Graph validation (via injected or filesystem ContentSource)
  const contentSource =
    options.contentSource ?? new FileSystemContentSource(projectRoot);
  const graph = contentSource.load();
  const portalConfig = contentSource.loadPortalConfig();
  const coaCfg = portalConfig.coa;
  const unitsCfg = { units: portalConfig.units };
  const projection = contentSource.loadPublicProjection();

  // 1b. Historical Branch Annual Settlements validation
  const branchValidation = contentSource.validateBranchSettlements(
    unitsCfg.units,
    coaCfg.accounts,
  );
  if (!branchValidation.success) {
    errors.push(...branchValidation.errors);
  }

  // 1c. Study guides structural & glossary validation
  const studyValidation = contentSource.validateStudyGuides(graph);
  if (!studyValidation.success) {
    errors.push(...studyValidation.errors);
  }
  warnings.push(...studyValidation.warnings);

  const bylawsSuite = contentSource.loadBylawsSuite();
  const precedents = contentSource.loadStandalonePrecedents();

  // 2. Load privacy verification material & compile single session verifier
  if (!projection.officials || projection.officialsRaw === null) {
    throw new Error('공개 직무자 파일이 없습니다: data/public/public_officials.json');
  }
  const officialsRawText = projection.officialsRaw;
  const officialsJson = projection.officials;
  const hashIndex = projection.privacyHashes;
  const salt =
    options.salt?.trim() ||
    (ciMode
      ? process.env.PRIVACY_HMAC_SALT?.trim()
      : readConfiguredPrivacySalt(projectRoot));

  if (ciMode && (!salt || !hashIndex)) {
    errors.push(
      'CI 검증 모드에서는 PRIVACY_HMAC_SALT 환경변수와 data/public/privacy_hashes.json 이 필수입니다.',
    );
  }

  let bundle: DirectoryBundle | undefined;
  if (!ciMode && options.repos) {
    bundle = await options.repos.people.getDirectoryBundle();
  }
  const verifierMaterial: PrivacyVerifierMaterial = {
    bundle,
    officialsJson,
    hashIndex,
    salt,
  };
  const privacyVerifier = createPrivacyVerifier(verifierMaterial);

  // 3. Validate public ledger JSON once (math, COA, formula errors) & verify built copy parity
  let ledgerRecordsChecked = 0;
  let months: string[] = [];
  let years: number[] = [];

  const sourceLedgerText = projection.ledgerRaw;
  const sourceLedgerParsed = projection.ledger;
  let sourceLedgerCanonical: string | null = null;

  if (sourceLedgerText === null || sourceLedgerParsed === null) {
    errors.push('공개 원장 파일이 없습니다: data/public/ledger_public.json');
  } else {
    ledgerRecordsChecked = sourceLedgerParsed.records.length;

    const entries = publicLedgerToEntries(sourceLedgerParsed);
    const math = validateLedgerRecords(entries, coaCfg.accounts);
    errors.push(...math.errors);

    months = [...new Set(entries.map((r) => r.ym).filter(Boolean))].sort();
    years = [...new Set(entries.map((r) => r.year).filter(Boolean))].sort(
      (a, b) => a - b,
    );
  }

  const builtLedgerPath = path.join(
    siteDir,
    'accounting',
    'data',
    'public_ledger.json',
  );
  if (!fs.existsSync(builtLedgerPath)) {
    errors.push(
      `공개 원장 파일이 없습니다: ${path.relative(projectRoot, builtLedgerPath)}`,
    );
  } else if (sourceLedgerParsed !== null && sourceLedgerText !== null) {
    try {
      const builtRaw = fs.readFileSync(builtLedgerPath, 'utf8').replace(/^\uFEFF/, '');
      const cleanSourceTrimmed = sourceLedgerText.replace(/^\uFEFF/, '').trim();
      if (builtRaw.trim() !== cleanSourceTrimmed) {
        const builtPub = JSON.parse(builtRaw) as PublicLedgerJson;
        sourceLedgerCanonical ??= JSON.stringify(sourceLedgerParsed);
        if (JSON.stringify(builtPub) !== sourceLedgerCanonical) {
          errors.push(
            '빌드된 공개 원장(_site/accounting/data/public_ledger.json)이 data/public/ledger_public.json과 일치하지 않습니다.',
          );
        }
      }
    } catch (err) {
      errors.push(
        `빌드된 공개 원장 JSON 파싱 오류 (_site/accounting/data/public_ledger.json): ${(err as Error).message}`,
      );
    }
  }

  // Build complete route manifest including monthly/annual/branch accounting reports
  const publicBranchRoutes = listPublicBranchRoutes(
    branchValidation.data,
    unitsCfg.units,
  );
  const routeManifest = buildSiteRouteManifest({
    graph,
    studyGuides: studyValidation.data,
    bylawsSuite,
    precedents,
    months,
    years,
    publicBranchRoutes,
  });
  const contractByRoute = new Map<string, SiteRouteContract>();
  for (const contract of routeManifest) {
    contractByRoute.set(contract.route, contract);
  }

  // 4. Scan data/public/*.json & branch settlements via unified domain verifier
  const projectionScanFiles: Array<{
    label: string;
    content: string;
    kind: 'officials' | 'zero_pii';
  }> = [];
  if (sourceLedgerText !== null) {
    projectionScanFiles.push({
      label: 'data/public/ledger_public.json',
      content: sourceLedgerText,
      kind: 'zero_pii',
    });
  }
  if (projection.orgSummaryRaw !== null) {
    projectionScanFiles.push({
      label: 'data/public/org_summary.json',
      content: projection.orgSummaryRaw,
      kind: 'zero_pii',
    });
  }
  if (projection.linksRaw !== null) {
    projectionScanFiles.push({
      label: 'data/public/document_ledger_links.json',
      content: projection.linksRaw,
      kind: 'zero_pii',
    });
  }
  projectionScanFiles.push({
    label: 'data/public/public_officials.json',
    content: officialsRawText,
    kind: 'officials',
  });
  const branchSettlementsRaw = contentSource.readBranchSettlementsRaw();
  if (branchSettlementsRaw !== null) {
    projectionScanFiles.push({
      label: '_source/accounting/branch-settlements.json',
      content: branchSettlementsRaw,
      kind: 'zero_pii',
    });
  }
  errors.push(
    ...verifyPublicProjectionTexts(privacyVerifier, projectionScanFiles, officialsJson),
  );

  // 5. Inspect built _site/ (single directory walk -> O(1) Set lookups)
  if (!fs.existsSync(siteDir)) {
    errors.push(`빌드 결과 디렉터리가 없습니다: ${siteDir}`);
    return {
      ok: false,
      mode: ciMode ? 'ci' : 'local',
      htmlFilesChecked: 0,
      linksChecked: 0,
      ledgerRecordsChecked,
      errors,
      warnings,
    };
  }

  const siteIndex = indexSiteDirectory(siteDir);
  const sitemapPath = path.join(siteDir, 'sitemap.xml');
  const sitemapContent = siteIndex.files.has('sitemap.xml')
    ? fs.readFileSync(sitemapPath, 'utf8')
    : '';
  if (!sitemapContent) {
    errors.push('_site/sitemap.xml 파일이 없습니다.');
  }
  const robotsTxtPath = path.join(siteDir, 'robots.txt');
  const robotsTxt = siteIndex.files.has('robots.txt')
    ? fs.readFileSync(robotsTxtPath, 'utf8')
    : '';
  const sitemapBaseMatch = robotsTxt.match(/^Sitemap:\s*(\S+?)\/sitemap\.xml\s*$/m);
  const sitemapBaseUrl = (sitemapBaseMatch?.[1] ?? SITE_BASE_URL).replace(/\/+$/, '');
  const sitemapLocSet = new Set(
    [...sitemapContent.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!.trim()),
  );

  const docByRoute = new Map<string, DocumentRecordV3>();
  for (const doc of graph.documents) {
    docByRoute.set(doc.route, doc);
  }
  for (const guide of studyValidation.data) {
    const parentDoc = graph.documentsById.get(guide.manifest.parentKnowledgeId);
    if (parentDoc) {
      docByRoute.set(guide.manifest.route, parentDoc);
    }
  }

  const publicLinksRel = 'accounting/data/public_links.js';
  const publicLinksJsContent = siteIndex.files.has(publicLinksRel)
    ? fs.readFileSync(path.join(siteDir, ...publicLinksRel.split('/')), 'utf8')
    : '';

  // Enforce unified route manifest contracts (documents, study guides, accounting reports, bylaws, precedents)
  for (const contract of routeManifest) {
    const existsInSite = siteIndex.files.has(contract.route);
    const canonicalLoc = canonicalUrlForRoute(contract.route, sitemapBaseUrl);
    const routeInSitemap =
      sitemapLocSet.has(canonicalLoc) ||
      sitemapLocSet.has(encodeURI(canonicalLoc)) ||
      sitemapContent.includes(contract.route) ||
      sitemapContent.includes(encodeURI(contract.route)) ||
      (contract.linkRestriction === 'all_public_pages' &&
        sitemapContent.includes(path.posix.basename(contract.route)));

    if (contract.mustNotExist && existsInSite) {
      errors.push(`internal_only 문서가 공개 빌드에 포함되었습니다: ${contract.route}`);
    }
    if (contract.mustExist && !existsInSite) {
      if (contract.kind === 'study_guide') {
        errors.push(`학습자료 HTML이 빌드되지 않았습니다: ${contract.route}`);
      } else if (contract.kind === 'accounting') {
        errors.push(`회계 페이지 HTML이 빌드되지 않았습니다: ${contract.route}`);
      } else if (contract.visibility === 'unlisted') {
        errors.push(`unlisted 문서 HTML이 빌드되지 않았습니다: ${contract.route}`);
      } else {
        errors.push(`public 문서 HTML이 빌드되지 않았습니다: ${contract.route}`);
      }
    }
    if (!contract.includeInSitemap && routeInSitemap) {
      if (contract.visibility === 'internal_only') {
        errors.push(`internal_only 문서가 sitemap.xml에 노출되었습니다: ${contract.route}`);
      } else if (contract.kind === 'study_guide') {
        errors.push(`noindex 학습자료가 sitemap.xml에 노출되었습니다: ${contract.route}`);
      } else {
        errors.push(`unlisted 문서가 sitemap.xml에 노출되었습니다: ${contract.route}`);
      }
    } else if (contract.includeInSitemap && !routeInSitemap) {
      if (contract.kind === 'study_guide') {
        errors.push(`공개 학습자료가 sitemap.xml에 누락되었습니다: ${contract.route}`);
      } else if (contract.kind === 'accounting') {
        errors.push(`회계 페이지가 sitemap.xml에 누락되었습니다: ${contract.route}`);
      } else {
        errors.push(`public 문서가 sitemap.xml에 누락되었습니다: ${contract.route}`);
      }
    }
    if (
      contract.forbidInPublicLinksJs &&
      contract.docId &&
      publicLinksJsContent.includes(`"${contract.docId}"`)
    ) {
      errors.push(`internal_only 문서가 public_links.js에 포함되었습니다: ${contract.docId}`);
    }
  }

  const allPublicForbiddenContracts = routeManifest.filter(
    (c) => c.linkRestriction === 'all_public_pages',
  );
  const indexOnlyForbiddenContracts = routeManifest.filter(
    (c) => c.linkRestriction === 'index_only',
  );

  // Union of allowed officials across listed public docs (for archive index pages)
  const allPublicDocOfficialNames = new Set<string>();
  for (const doc of graph.listedDocuments) {
    const docAllowed = privacyVerifier.resolveAllowedNames(
      policyForDocument(doc, currentYm),
    );
    for (const n of docAllowed) allPublicDocOfficialNames.add(n);
  }

  // Scan all HTML files in _site/ with single-pass parse5 AST + memoized privacy verifier
  let linksChecked = 0;

  for (const { absPath: htmlFile, relPosix } of siteIndex.htmlFiles) {
    const fileDirPosix = path.posix.dirname(relPosix);
    const baseDirPosix = fileDirPosix === '.' ? '' : fileDirPosix;
    const rawHtml = fs.readFileSync(htmlFile, 'utf8');
    const { ast, parseErrors } = parseHtmlDocument(rawHtml);
    const extracted = extractHtmlStructure(ast);

    for (const perr of parseErrors) {
      errors.push(`${relPosix}: HTML 구문 오류 (${perr})`);
    }
    if (!extracted.hasViewport) {
      errors.push(`${relPosix}: <meta name="viewport"> 태그가 누락되었습니다.`);
    }

    const doc = docByRoute.get(relPosix);
    const contract = contractByRoute.get(relPosix);
    if (contract?.expectedRobots) {
      const actualRobots = (extracted.robotsContent ?? '').replace(/\s+/g, '');
      const expectedRobots = contract.expectedRobots.replace(/\s+/g, '');
      if (actualRobots !== expectedRobots) {
        if (contract.kind === 'study_guide') {
          errors.push(
            `${relPosix}: 학습자료 robots 메타가 일치하지 않습니다 (기대: "${expectedRobots}", 실제: "${actualRobots}")`,
          );
        } else {
          errors.push(`${relPosix}: unlisted 문서는 robots="${expectedRobots}" 여야 합니다.`);
        }
      }
    }

    if (contract?.linkRestriction !== 'all_public_pages') {
      for (const forbidden of allPublicForbiddenContracts) {
        const fBase = path.posix.basename(forbidden.route);
        if (extracted.links.some((lk) => lk.value.includes(fBase))) {
          errors.push(
            `${relPosix}: 공개 페이지에 unlisted 문서(${forbidden.route}) 링크가 포함되었습니다.`,
          );
        }
      }
    }

    // Ensure archive/home index pages don't link index-restricted unlisted docs or precedents
    const isIndexPage =
      relPosix === 'index.html' ||
      relPosix === 'archive/index.html' ||
      CATEGORY_REGISTRY.some((c) => relPosix === `${c.directory}/index.html`);
    if (isIndexPage) {
      for (const forbidden of indexOnlyForbiddenContracts) {
        const fBase = path.posix.basename(forbidden.route);
        const hits = extracted.links.some((lk) => {
          const clean = lk.value.trim().split('#')[0]!.split('?')[0]!;
          if (!clean || /^(https?:|mailto:|tel:|data:)/i.test(clean)) return false;
          let decoded = clean;
          try {
            decoded = decodeURIComponent(clean);
          } catch {
            // keep clean
          }
          const resolvedFromSite = path.posix.normalize(
            baseDirPosix ? `${baseDirPosix}/${decoded}` : decoded,
          );
          if (resolvedFromSite === forbidden.route) return true;
          return forbidden.kind !== 'study_guide' && lk.value.includes(fBase);
        });
        if (hits) {
          errors.push(`${relPosix}: 목록 페이지에 unlisted 문서(${fBase}) 링크가 포함되었습니다.`);
        }
      }
    }

    // Verify internal links against in-memory siteIndex (O(1) Set lookups, 0 fs syscalls)
    for (const lk of extracted.links) {
      const rawVal = lk.value.trim();
      if (!rawVal || rawVal.startsWith('#')) continue;
      if (
        /^\s*(javascript|vbscript):/i.test(rawVal) ||
        /^\s*data:text\/html/i.test(rawVal)
      ) {
        errors.push(`${relPosix}: 위험한 URL 스킴 (${lk.tag}[${lk.attr}]="${rawVal}")`);
        continue;
      }
      if (rawVal.startsWith('//')) {
        errors.push(`${relPosix}: 프로토콜 생략 URL(//) 사용 금지 (${rawVal})`);
        continue;
      }
      if (/^(https?:|mailto:|tel:|data:)/i.test(rawVal)) continue;

      linksChecked += 1;
      const cleanRel = rawVal.split('#')[0]!.split('?')[0]!;
      let decodedRel = cleanRel;
      try {
        decodedRel = decodeURIComponent(cleanRel);
      } catch {
        // keep cleanRel
      }
      if (!decodedRel) continue;
      if (decodedRel.startsWith('/')) {
        errors.push(`${relPosix}: 루트 절대경로 대신 상대경로를 사용하세요 (${rawVal})`);
        continue;
      }

      const joined = baseDirPosix ? `${baseDirPosix}/${decodedRel}` : decodedRel;
      let normalized = path.posix.normalize(joined);
      if (normalized === '..' || normalized.startsWith('../') || path.posix.isAbsolute(normalized)) {
        errors.push(`${relPosix}: 사이트 외부 경로 참조 (${rawVal})`);
        continue;
      }
      if (normalized === '.' || normalized === './') {
        normalized = 'index.html';
      } else if (normalized.endsWith('/')) {
        normalized = `${normalized}index.html`;
      } else if (siteIndex.dirs.has(normalized)) {
        normalized = `${normalized}/index.html`;
      }

      if (!siteIndex.files.has(normalized)) {
        errors.push(`${relPosix}: 깨진 내부 링크/에셋 (${lk.tag}[${lk.attr}]="${rawVal}")`);
      }
    }

    // Check rendered markdown syntax residues in archive MoM pages
    if (doc?.category === 'mom') {
      const mdIssues = findMarkdownSyntaxResidues(extracted.visibleArchiveText);
      for (const issue of mdIssues) {
        errors.push(`${relPosix}: 렌더링 마크다운 잔재 (${issue.code}: ${issue.message})`);
      }
    }

    // Dual-zone privacy verification reusing pre-parsed AST & compiled session verifier
    const policy = policyForSiteRoute({
      route: relPosix,
      doc,
      currentYm,
      allPublicDocOfficialNames,
    });

    if (policy) {
      const findings = privacyVerifier.verify({
        format: 'html',
        content: rawHtml,
        parsedAst: ast,
        policy,
      });
      for (const f of findings) {
        errors.push(formatPrivacyFinding(relPosix, f));
      }
    }
  }

  return {
    ok: errors.length === 0,
    mode: ciMode ? 'ci' : 'local',
    htmlFilesChecked: siteIndex.htmlFiles.length,
    linksChecked,
    ledgerRecordsChecked,
    errors,
    warnings,
  };
}
