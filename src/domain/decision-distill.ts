/**
 * CQRS Write-side domain module: Raw Work artifacts -> work-md metadata vault.
 * Zero external I/O dependencies (ADR-0001 / ADR-0004).
 */
import {
  CASE_FOLDER_NAMES,
  IMAGE_EXTS,
  extractCaseNumbers,
  extractCbaAmendments,
  extractDateWithCandidates,
  extractNormCitations,
  inferCaseIdsFromText,
  inferTopicIdsFromText,
  stableSlug,
} from './decision-extractors.js';
import {
  DEFAULT_CASES,
  canonicalPrecedentId,
  resolveAllCaseSpecs,
  type CaseDossierFrontmatter,
  type CaseDossierRecord,
  type DatePrecision,
  type DateStatus,
  type DocRole,
  type ExtractMethod,
  type NormTier,
  type RawArtifactRef,
  type RawFileDescriptor,
  type ResolvedCaseSpec,
  type VaultDocRecord,
  type WorkDocFrontmatter,
} from './decision-ontology.js';
import {
  parseYamlFrontmatter,
  serializeYamlFrontmatter,
} from './frontmatter.js';

export interface DistillationGroup {
  docId: string;
  vaultRelPath: string;
  vaultAxis: '사안' | '규범' | '협의-공통';
  sourceFolder: string;
  baseTitle: string;
  primaryTextFile: RawFileDescriptor | null;
  otherFiles: RawFileDescriptor[];
  companionAssets: RawFileDescriptor[];
  exhibitNo: string | null;
  docRoleHint: DocRole | null;
}


const GOOGLE_SHORTCUT_EXTS = new Set(['.gdoc', '.gsheet', '.gslides', '.gform']);
const TEXT_MD_EXTS = new Set(['.md', '.markdown']);
const HTML_EXTS = new Set(['.html', '.htm']);
const COMPANION_EXTS = new Set(['.py', '.zip', '.svg']);


function pairNormKey(filenameBase: string, keepDate = true): string {
  let s = filenameBase
    .normalize('NFC')
    .toLowerCase()
    .replace(/\(\d{4}\.\s*\d{1,2}\.\s*\d{1,2}\.?\)/g, '');
  if (!keepDate) {
    s = s
      .replace(/^\d{8}[_\s-]*/, '')
      .replace(/^\d{4}-\d{2}-\d{2}[_\s-]*/, '');
  }
  return s
    .replace(/^\d+_(?:노|사|위)\d*[_-]*/g, '')
    .replace(/^\d+\./, '')
    .replace(/(?:노|사)\s*제?\s*(\d+(?:-\d+)?)\s*호증/g, '$1')
    .replace(/[_\s\-·,.'"`()\[\]]+/g, '');
}

function extractExhibitTokenFromFilename(name: string): string | null {
  const m1 = name.match(/(노|사)\s*제?\s*(\d+(?:-\d+)?)\s*호증/);
  if (m1) return `${m1[1]} 제${m1[2]}호증`;
  const m2 = name.match(/^사(\d+(?:-\d+)?)(?:\s|_)/);
  if (m2) return `사 제${m2[1]}호증`;
  return null;
}

function baseNameNoExt(relPath: string): string {
  const file = relPath.split('/').pop() ?? relPath;
  const idx = file.lastIndexOf('.');
  return idx > 0 ? file.slice(0, idx) : file;
}

function parentFolder(relPath: string): string {
  const idx = relPath.lastIndexOf('/');
  return idx > 0 ? relPath.slice(0, idx) : '';
}

function topFolder(relPath: string): string {
  return relPath.split('/')[0] ?? '';
}

function stripTrailingParenDate(text: string): string {
  return text.replace(/^\d{8}[_\s-]*/, '').replace(/^\d{4}-\d{2}-\d{2}[_\s-]*/, '').trim();
}

export function isIgnorableRawAsset(
  file: Pick<RawFileDescriptor, 'relPath' | 'ext'>,
): boolean {
  const top = topFolder(file.relPath);
  if (!top || top.toLowerCase() === 'playground') return true;
  const base = file.relPath.split('/').pop() ?? '';
  if (['desktop.ini', '.ds_store', 'thumbs.db'].includes(base.toLowerCase())) {
    return true;
  }
  if (top === 'Asset' && IMAGE_EXTS.has(file.ext.toLowerCase())) {
    return true;
  }
  return false;
}


export function serializeDecisionMarkdown(
  frontmatter: WorkDocFrontmatter | CaseDossierFrontmatter,
  body: string,
): string {
  return serializeYamlFrontmatter(frontmatter, body);
}

export function parseDecisionMarkdown<T = Record<string, unknown>>(
  rawText: string,
  sourceLabel = 'document.md',
): { frontmatter: T; body: string } {
  return parseYamlFrontmatter<T>(rawText, {
    required: true,
    sourceLabel,
    stripLeadingBlankLine: true,
  });
}

export type VaultDocMergeDecision =
  | { action: 'skip_curated' }
  | { action: 'write'; record: VaultDocRecord };

export interface ConfirmedDateRecord {
  docId: string;
  relPath: string;
  issuedOn: string | null;
  datePrecision: DatePrecision;
  dateStatus: 'confirmed' | 'confirmed_undated';
}

export interface Sha256DateIndex {
  byDocId: Map<string, ConfirmedDateRecord>;
  byPrimarySha256: Map<string, ConfirmedDateRecord[]>;
}

export type DateInheritanceResult =
  | { kind: 'none' }
  | {
      kind: 'inherited';
      record: ConfirmedDateRecord;
      method: 'doc_id' | 'raw_sha256';
      renamedFromRelPath: string | null;
    }
  | {
      kind: 'ambiguous_sha256';
      sha256: string;
      candidateDocIds: string[];
    };

export function buildSha256DateIndex(
  existingDocs: ReadonlyArray<VaultDocRecord>,
): Sha256DateIndex {
  const byDocId = new Map<string, ConfirmedDateRecord>();
  const byPrimarySha256 = new Map<string, ConfirmedDateRecord[]>();

  for (const doc of existingDocs) {
    const fm = doc.frontmatter;
    if (fm.dateStatus !== 'confirmed' && fm.dateStatus !== 'confirmed_undated') {
      continue;
    }
    const rec: ConfirmedDateRecord = {
      docId: fm.id,
      relPath: doc.relPath,
      issuedOn: fm.issuedOn,
      datePrecision: fm.datePrecision,
      dateStatus: fm.dateStatus,
    };
    byDocId.set(fm.id, rec);

    for (const art of fm.rawArtifacts) {
      if (art.role !== 'primary_text' && art.role !== 'original') continue;
      if (!art.sha256) continue;
      const list = byPrimarySha256.get(art.sha256) ?? [];
      if (!list.some((item) => item.docId === rec.docId)) {
        list.push(rec);
        byPrimarySha256.set(art.sha256, list);
      }
    }
  }

  return { byDocId, byPrimarySha256 };
}

export function inheritConfirmedDate(
  incoming: WorkDocFrontmatter,
  index: Sha256DateIndex,
): DateInheritanceResult {
  const byId = index.byDocId.get(incoming.id);
  if (byId) {
    return {
      kind: 'inherited',
      record: byId,
      method: 'doc_id',
      renamedFromRelPath: null,
    };
  }

  for (const art of incoming.rawArtifacts) {
    if (art.role !== 'primary_text' && art.role !== 'original') continue;
    if (!art.sha256) continue;
    const matches = index.byPrimarySha256.get(art.sha256);
    if (!matches || matches.length === 0) continue;
    if (matches.length > 1) {
      return {
        kind: 'ambiguous_sha256',
        sha256: art.sha256,
        candidateDocIds: matches.map((m) => m.docId),
      };
    }
    const matched = matches[0]!;
    return {
      kind: 'inherited',
      record: matched,
      method: 'raw_sha256',
      renamedFromRelPath: matched.docId !== incoming.id ? matched.relPath : null,
    };
  }

  return { kind: 'none' };
}

/**
 * Pure domain merge policy enforcing single-SSOT date preservation and body protection:
 * - Existing docs with reviewStatus === "curated" skip body overwrite unless force is true.
 * - Existing confirmed date fields (dateStatus: 'confirmed' | 'confirmed_undated') are
 *   preserved even when reviewStatus === 'auto' or force === true.
 * - Existing non-empty repliesTo is preserved on auto-update when incoming repliesTo is empty.
 */
export function mergeVaultDocUpdate(
  existing: VaultDocRecord | null,
  incoming: VaultDocRecord,
  options?: { force?: boolean },
): VaultDocMergeDecision {
  if (!options?.force && existing?.frontmatter?.reviewStatus === 'curated') {
    return { action: 'skip_curated' };
  }
  const existingFm = existing?.frontmatter;
  const preserveDate =
    existingFm?.dateStatus === 'confirmed' || existingFm?.dateStatus === 'confirmed_undated';
  const preserveRepliesTo =
    !options?.force &&
    Array.isArray(existingFm?.repliesTo) &&
    existingFm.repliesTo.length > 0 &&
    incoming.frontmatter.repliesTo.length === 0;

  if (!preserveDate && !preserveRepliesTo) {
    return { action: 'write', record: incoming };
  }

  const nextFrontmatter: WorkDocFrontmatter = {
    ...incoming.frontmatter,
    ...(preserveDate && existingFm
      ? {
          issuedOn: existingFm.issuedOn,
          datePrecision: existingFm.datePrecision,
          dateStatus: existingFm.dateStatus as DateStatus,
        }
      : {}),
    ...(preserveRepliesTo && existingFm
      ? { repliesTo: [...existingFm.repliesTo] }
      : {}),
  };

  return {
    action: 'write',
    record: {
      ...incoming,
      frontmatter: nextFrontmatter,
    },
  };
}

function resolveAxisAndSubdir(
  top: string,
  caseSlugs?: ReadonlySet<string>,
): {
  axis: '사안' | '규범' | '협의-공통';
  subdir: string;
} {
  const slugs = caseSlugs ?? CASE_FOLDER_NAMES;
  if (slugs.has(top)) {
    return { axis: '사안', subdir: `docs/사안/${top}` };
  }
  if (top === '단체협약') return { axis: '규범', subdir: 'docs/규범/단체협약' };
  if (top === '단체협약 외의 별도 합의사항') return { axis: '규범', subdir: 'docs/규범/별도합의' };
  if (top === '임금협약') return { axis: '규범', subdir: 'docs/규범/임금협약' };
  if (top === '고용노동부_지침_가이드') return { axis: '규범', subdir: 'docs/규범/고용노동부-지침' };
  if (top === '노사협의회') return { axis: '협의-공통', subdir: 'docs/협의-공통/노사협의회' };
  if (top === '회의록') return { axis: '협의-공통', subdir: 'docs/협의-공통/운영위-회의록' };
  if (top === '성명서' || top === '피켓') return { axis: '협의-공통', subdir: 'docs/협의-공통/성명서-선전물' };
  return { axis: '협의-공통', subdir: 'docs/협의-공통/기준자료' };
}

function specialWoncheongPairKey(relPath: string): string | null {
  const file = relPath.split('/').pop() ?? '';
  if (!relPath.startsWith('원청교섭/')) return null;

  const ex = extractExhibitTokenFromFilename(file);
  if (ex) return `원청교섭:exhibit:${ex.replace(/\s+/g, '')}`;

  if (file.includes('시정신청서') && !file.includes('이송')) return '원청교섭:brief:노1';
  if (file.includes('보충의견서(1)')) return '원청교섭:brief:노2';
  if (file.includes('보충의견서(2)')) return '원청교섭:brief:노3';
  if (file.includes('피신청인 의견서(1)')) return '원청교섭:brief:사1';
  if (file.includes('사용자 의견서(2)') || file.includes('피신청인 의견서(2)')) {
    if (file.includes('반박_및_쟁점')) return null;
    return '원청교섭:brief:사2';
  }
  if (file.includes('사건접수 통지 및 자료제출 요구')) return '원청교섭:comm:2';
  if (file.includes('심문 일정 통지')) return '원청교섭:comm:4';
  if (file.includes('피신청인 경정 알림')) return '원청교섭:comm:8';
  if (file.includes('사건 의결결과 알림')) return '원청교섭:comm:9';
  return null;
}

/**
 * Deterministic pairing planner converting raw Work descriptors into canonical
 * vault documents (1 logical document = 1 metadata MD file).
 */
export function planDistillationGroups(
  rawFiles: RawFileDescriptor[],
  cases?: ReadonlyArray<CaseDossierRecord | CaseDossierFrontmatter>,
): DistillationGroup[] {
  const caseSpecs = resolveAllCaseSpecs(cases);
  const caseSlugs = new Set(caseSpecs.map((s) => s.slug));
  const filtered = rawFiles
    .filter((f) => !isIgnorableRawAsset(f))
    .sort((a, b) => a.relPath.localeCompare(b.relPath, 'ko'));

  // Handle build-script asset bundle folder: 원청교섭/성명서_제작파일
  const stmtBundleFiles = filtered.filter((f) =>
    f.relPath.startsWith('원청교섭/성명서_제작파일/'),
  );
  const stmtBundlePrimary =
    stmtBundleFiles.find((f) => TEXT_MD_EXTS.has(f.ext)) ?? null;
  const stmtBundleSet = new Set(stmtBundleFiles.map((f) => f.relPath));

  const buckets = new Map<
    string,
    {
      top: string;
      files: RawFileDescriptor[];
      exhibitNo: string | null;
      companionAssets: RawFileDescriptor[];
    }
  >();

  for (const file of filtered) {
    if (stmtBundleSet.has(file.relPath)) continue;

    const top = topFolder(file.relPath);
    const dir = parentFolder(file.relPath);
    const base = baseNameNoExt(file.relPath);
    const fileName = file.relPath.split('/').pop() ?? file.relPath;
    const exhibitNo = extractExhibitTokenFromFilename(fileName);

    let key: string;
    const special = specialWoncheongPairKey(file.relPath);
    if (special) {
      key = special;
    } else if (top === '연차수당' && dir.startsWith('연차수당/판결서')) {
      key = `연차수당:판결서:${pairNormKey(base, true)}`;
    } else if (top === '임금교섭') {
      const normalized = pairNormKey(base, true).replace(/교섭참여노동조합/g, '');
      key = dir.includes('포스터')
        ? `임금교섭:포스터:${normalized}`
        : `임금교섭:${normalized || stableSlug(base)}`;
    } else if (top === '연차수당' || top === '노사협의회' || top === '임금협약' || top === '단체협약 외의 별도 합의사항' || top === '성명서') {
      const normalized = pairNormKey(base, true);
      const extGroup = GOOGLE_SHORTCUT_EXTS.has(file.ext) ? ':gshortcut' : '';
      key = `${top}:${normalized || stableSlug(base)}${extGroup}`;
      if (top === '연차수당' && file.ext === '.html') {
        key = `${top}:${normalized}:html`;
      }
    } else if (top === '병가차별') {
      if (base.startsWith('성명서_20260921_A2_v')) {
        key = `병가차별:${stableSlug(base)}`;
      } else {
        key = `병가차별:${pairNormKey(base, true)}`;
      }
    } else {
      key = `${dir}:${pairNormKey(base, true) || stableSlug(base)}`;
    }

    const existing = buckets.get(key);
    if (existing) {
      existing.files.push(file);
      if (!existing.exhibitNo && exhibitNo) existing.exhibitNo = exhibitNo;
    } else {
      buckets.set(key, {
        top,
        files: [file],
        exhibitNo,
        companionAssets: [],
      });
    }
  }

  // Re-attach the statement production bundle as one clean logical doc
  if (stmtBundleFiles.length > 0) {
    const primary = stmtBundlePrimary ?? stmtBundleFiles[0]!;
    buckets.set('원청교섭:성명서_제작파일:이제우본과직접교섭', {
      top: '원청교섭',
      files: [primary],
      exhibitNo: null,
      companionAssets: stmtBundleFiles.filter((f) => f.relPath !== primary.relPath),
    });
  }

  // Disambiguate target vault paths and IDs deterministically
  const usedPaths = new Set<string>();
  const usedIds = new Set<string>();
  const groups: DistillationGroup[] = [];

  const sortedEntries = [...buckets.entries()].sort((a, b) =>
    a[0].localeCompare(b[0], 'ko'),
  );

  for (const [, bucket] of sortedEntries) {
    const files = bucket.files;
    // Choose primary text file priority: .md > .txt > .html > .pdf > .hwp > other
    const score = (f: RawFileDescriptor): number => {
      if (TEXT_MD_EXTS.has(f.ext)) return 100;
      if (f.ext === '.txt') return 90;
      if (HTML_EXTS.has(f.ext)) return 80;
      if (f.ext === '.pdf') return 70;
      if (f.ext === '.hwp') return 60;
      if (IMAGE_EXTS.has(f.ext)) return 40;
      if (GOOGLE_SHORTCUT_EXTS.has(f.ext)) return 10;
      return 20;
    };
    const ranked = [...files].sort(
      (a, b) => score(b) - score(a) || a.relPath.localeCompare(b.relPath, 'ko'),
    );
    const primary = ranked[0]!;
    const others = ranked.slice(1).filter((f) => !COMPANION_EXTS.has(f.ext));
    const extraCompanions = ranked
      .slice(1)
      .filter((f) => COMPANION_EXTS.has(f.ext));

    const { axis, subdir } = resolveAxisAndSubdir(bucket.top, caseSlugs);
    const rawBase = baseNameNoExt(primary.relPath);
    let slug = stableSlug(rawBase);

    // Give clean readable suffix for Google shortcuts so they never overwrite paired docs
    if (GOOGLE_SHORTCUT_EXTS.has(primary.ext)) {
      slug = `${slug}_gdoc`;
    }

    let vaultRelPath = `${subdir}/${slug}.md`;
    let suffix = 2;
    while (usedPaths.has(vaultRelPath)) {
      vaultRelPath = `${subdir}/${slug}_${suffix}.md`;
      suffix += 1;
    }
    usedPaths.add(vaultRelPath);

    let docId = bucket.exhibitNo
      ? `doc:${bucket.top}:${bucket.exhibitNo.replace(/\s+/g, '-')}`
      : `doc:${bucket.top}:${slug}`;
    let idSuffix = 2;
    while (usedIds.has(docId)) {
      docId = `doc:${bucket.top}:${slug}_${idSuffix}`;
      idSuffix += 1;
    }
    usedIds.add(docId);

    const docRoleHint = inferDocRole(bucket.top, primary.relPath, bucket.exhibitNo);

    groups.push({
      docId,
      vaultRelPath,
      vaultAxis: axis,
      sourceFolder: bucket.top,
      baseTitle: rawBase.replace(/_/g, ' ').trim(),
      primaryTextFile: primary,
      otherFiles: others,
      companionAssets: [...bucket.companionAssets, ...extraCompanions],
      exhibitNo: bucket.exhibitNo,
      docRoleHint,
    });
  }

  return groups;
}

function inferDocRole(top: string, relPath: string, exhibitNo: string | null): DocRole {
  const file = relPath.split('/').pop() ?? '';
  if (top === '단체협약') return 'cba';
  if (top === '단체협약 외의 별도 합의사항') return 'side_agreement';
  if (top === '임금협약') return 'wage_agreement';
  if (top === '고용노동부_지침_가이드') return 'guideline';
  if (top === '노사협의회') return 'council_minutes';
  if (top === '회의록') return 'op_minutes';
  if (top === '성명서') return 'statement';
  if (top === '피켓') return 'poster';
  if (top === 'Asset') return 'reference';

  if (file.includes('조정조서')) return 'mediation';
  if (file.includes('판정서') || file.includes('결정서') || file.includes('대법원') || file.includes('지방법원') || file.includes('의결결과')) {
    return 'ruling';
  }
  if (file.includes('반박') || file.includes('정리_노트') || file.includes('법리검토') || file.includes('해설자료')) {
    return 'strategy';
  }
  if (file.includes('요구안') && !file.includes('협조')) return 'demand_agenda';
  if (file.includes('성명서') || file.includes('이제 우본과 직접 교섭')) return 'statement';
  if (file.includes('포스터') || file.includes('poster')) return 'poster';
  if (file.includes('뉴스레터')) return 'statement';
  if (exhibitNo) return 'exhibit';
  if (relPath.includes('/받음/사용자/') || file.includes('피신청인') || file.includes('사용자 의견서') || file.includes('재심 답변서') || file.includes('회신') || file.includes('답변')) {
    if (file.includes('회신') || file.includes('답변') || relPath.includes('/받음/')) {
      return file.includes('의견서') || file.includes('답변서') ? 'opponent_brief' : 'official_received';
    }
    return 'opponent_brief';
  }
  if (relPath.includes('/받음/노동위/') || file.includes('사건종결통보') || file.includes('접수 통지') || file.includes('심문 일정') || file.includes('경정 알림')) {
    return 'official_received';
  }
  if (file.includes('붙임_') || file.includes('붙임 ')) {
    return 'reference';
  }
  if (file.includes('공문') || file.includes('요청') || file.includes('촉구') || file.includes('내용증명') || file.includes('최초신고서')) {
    return 'official_sent';
  }
  if (file.includes('시정신청서') || file.includes('보충의견서') || file.includes('이유서') || file.includes('신청서') || file.includes('이의신청서')) {
    return 'brief';
  }
  return 'reference';
}

function inferSubmittedBy(
  relPath: string,
  docRole: DocRole,
  exhibitNo: string | null,
): WorkDocFrontmatter['submittedBy'] {
  if (exhibitNo?.startsWith('노 ')) return 'union';
  if (exhibitNo?.startsWith('사 ')) return 'employer';
  if (relPath.includes('/받음/노동위/') || docRole === 'mediation') return 'commission';
  if (docRole === 'ruling' && (relPath.includes('대법원') || relPath.includes('지방법원'))) return 'court';
  if (docRole === 'ruling') return 'commission';
  if (docRole === 'opponent_brief' || docRole === 'official_received') {
    if (relPath.includes('교대노조')) return 'union';
    return 'employer';
  }
  if (['brief', 'official_sent', 'demand_agenda', 'statement', 'poster', 'strategy', 'op_minutes'].includes(docRole)) {
    return 'union';
  }
  return null;
}


export function buildDocMetadata(params: {
  group: DistillationGroup;
  bodyText: string;
  extractMethod: ExtractMethod;
  rawArtifacts: RawArtifactRef[];
  nowIso: string;
  caseSpecs?: ReadonlyArray<ResolvedCaseSpec>;
  rawMtimeIso?: string | null;
}): WorkDocFrontmatter {
  const { group, bodyText, extractMethod, rawArtifacts, nowIso } = params;
  const caseSpecs = params.caseSpecs ?? resolveAllCaseSpecs();
  const primaryName = group.primaryTextFile?.relPath.split('/').pop() ?? group.baseTitle;

  // Prefer Markdown H1 title when clean, else filename title
  const h1Match = bodyText.match(/^#\s+([^\r\n#]+)$/m);
  const titleFromBody = h1Match?.[1]?.replace(/\*\*/g, '').trim();
  const title =
    titleFromBody && titleFromBody.length >= 2 && titleFromBody.length <= 120
      ? titleFromBody
      : stripTrailingParenDate(group.baseTitle) || group.baseTitle;

  const { issuedOn, datePrecision, candidates } = extractDateWithCandidates(
    primaryName,
    bodyText,
    params.rawMtimeIso ?? group.primaryTextFile?.mtimeIso ?? null,
  );
  const docRole = group.docRoleHint ?? inferDocRole(group.sourceFolder, primaryName, group.exhibitNo);
  const caseNumbers = extractCaseNumbers(`${primaryName}\n${bodyText.slice(0, 6000)}`);
  const citesNorms = extractNormCitations(bodyText.slice(0, 25000));
  const citesPrecedents = caseNumbers.map(canonicalPrecedentId).filter(Boolean);
  const caseIds = inferCaseIdsFromText(group.sourceFolder, `${primaryName} ${title}`, bodyText, caseSpecs);

  const fallbackTopics = caseSpecs
    .filter((c) => caseIds.includes(c.id))
    .flatMap((c) => c.topicIds.slice(0, 2));
  const topicIds = inferTopicIdsFromText(`${primaryName} ${title}\n${bodyText.slice(0, 8000)}`, fallbackTopics);

  const headerLines = bodyText.split(/\r?\n/).slice(0, 25).join('\n');
  const senderMatch = headerLines.match(/(?:^|\n)\s*[-*]?\s*\**발\s*신(?:\s*명\s*의)?\**\s*[:：]\s*([^\r\n]+)/);
  const receiverMatch = headerLines.match(/(?:^|\n)\s*[-*]?\s*\**수\s*신\**\s*[:：]\s*([^\r\n]+)/);

  const normTier: NormTier | undefined =
    docRole === 'cba'
      ? 'cba'
      : docRole === 'side_agreement'
        ? 'side_agreement'
        : docRole === 'wage_agreement'
          ? 'wage_agreement'
          : docRole === 'guideline'
            ? 'admin_guideline'
            : undefined;

  const amendsNorms: string[] =
    docRole === 'side_agreement'
      ? extractCbaAmendments(`${primaryName} ${title}`, bodyText)
      : [];

  const firstPara = bodyText
    .replace(/<!--[\s\S]*?-->/g, '')
    .split(/\r?\n\r?\n/)
    .map((p) => p.replace(/^#+\s*/, '').replace(/[*_`|>]/g, '').replace(/\s+/g, ' ').trim())
    .find((p) => p.length >= 16 && !p.startsWith('---')) ?? title;

  return {
    id: group.docId,
    title,
    vaultAxis: group.vaultAxis,
    sourceFolder: group.sourceFolder,
    caseIds,
    topicIds,
    docRole,
    ...(normTier ? { normTier } : {}),
    exhibitNo: group.exhibitNo,
    submittedBy: inferSubmittedBy(group.primaryTextFile?.relPath ?? '', docRole, group.exhibitNo),
    sender: senderMatch?.[1]?.trim().slice(0, 80) ?? null,
    receiver: receiverMatch?.[1]?.trim().slice(0, 80) ?? null,
    issuedOn,
    datePrecision,
    dateStatus: 'inferred',
    ...(datePrecision !== 'exact_day' && candidates.length > 0 ? { dateCandidates: candidates } : {}),
    caseNumbers,
    repliesTo: [],
    citesNorms,
    citesPrecedents,
    ...(amendsNorms.length > 0 ? { amendsNorms } : {}),
    extractMethod,
    reviewStatus: 'auto',
    summary: firstPara.slice(0, 220),
    rawArtifacts,
    distilledAt: nowIso,
  };
}

export function buildDefaultCaseDossiers(nowDate: string): CaseDossierRecord[] {
  return DEFAULT_CASES.map((spec) => ({
    relPath: `_cases/${spec.slug}.md`,
    frontmatter: {
      id: spec.id,
      title: spec.title,
      status: spec.status,
      forum: spec.forum,
      caseNumbers: [...spec.caseNumbers],
      topicIds: [...spec.topicIds],
      summary: spec.summary,
      openedOn: spec.openedOn,
      updatedOn: nowDate,
      actions: spec.defaultActions.map((a) => ({ ...a })),
      suppressedEdgeIds: [],
      manualLinks: [],
      keywords: [...spec.keywords],
      ...(spec.bindingCaseNumbers ? { bindingCaseNumbers: [...spec.bindingCaseNumbers] } : {}),
      ...(spec.distinguishCaseNumbers ? { distinguishCaseNumbers: [...spec.distinguishCaseNumbers] } : {}),
      ...(spec.defaultAgendaYear ? { defaultAgendaYear: spec.defaultAgendaYear } : {}),
    },
    body: `# ${spec.title}\n\n${spec.summary}\n\n## 집행부 메모\n- 이 파일(\`_cases/${spec.slug}.md\`)은 본 사안의 후속조치(\`actions\`), 오탐 억제(\`suppressedEdgeIds\`), 수동 연결(\`manualLinks\`)을 관리하는 정본 문서입니다.\n- \`decision distill\` 재실행 시에도 이 파일은 덮어쓰지 않고 보존됩니다.\n`,
  }));
}

// ── Knowledge Graph Extraction from work-md Vault ─────────────────────────

