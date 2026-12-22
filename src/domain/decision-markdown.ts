/**
 * Pure Markdown/YAML serialization, raw-to-vault pairing planner, metadata extractor,
 * and deterministic knowledge-graph projector (CBA, Side Agreements, Wage Agreements,
 * Labor-Management Council tables, Rebuttal tables, Demand agendas, Official letter chains,
 * and Read-Only Portal/Finance ACL projections).
 * Zero external I/O dependencies (ADR-0001 / ADR-0004).
 */
import YAML from 'yaml';
import type { ContentGraph } from './content-graph.js';
import {
  DEFAULT_CASES,
  EPISTEMIC_CONFIDENCE,
  canonicalNormId,
  canonicalPrecedentId,
  inferNormTierFromName,
  isIsoDate,
  normalizeArticleRef,
  normalizeKoreanLawName,
  type ArgumentPolarity,
  type CaseDossierFrontmatter,
  type CaseDossierRecord,
  type DatePrecision,
  type DocRole,
  type EpistemicOrigin,
  type ExtractMethod,
  type KgChunk,
  type KgEdge,
  type KgEdgeKind,
  type KgNode,
  type NormTier,
  type RawArtifactRef,
  type RawFileDescriptor,
  type VaultDocRecord,
  type WorkDocFrontmatter,
} from './decision-ontology.js';
import type { DocumentLedgerLink, LedgerEntry, Organ, OrganMembership, Unit } from './types.js';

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

export interface PortalDocLite {
  id: string;
  category: string;
  title: string;
  summary: string;
  publishedOn: string;
  visibility: string;
  topicIds: string[];
  route: string;
}

export interface UnionReadOnlySnapshot {
  units: Unit[];
  organs: Organ[];
  organMemberships: OrganMembership[];
  ledgerEntries: LedgerEntry[];
  documentLinks: DocumentLedgerLink[];
}

export interface GraphExtractionOutput {
  nodes: KgNode[];
  edges: KgEdge[];
  chunks: KgChunk[];
}

const GOOGLE_SHORTCUT_EXTS = new Set(['.gdoc', '.gsheet', '.gslides', '.gform']);
const TEXT_MD_EXTS = new Set(['.md', '.markdown']);
const HTML_EXTS = new Set(['.html', '.htm']);
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.svg', '.gif']);
const COMPANION_EXTS = new Set(['.py', '.zip', '.svg']);

const CASE_FOLDER_NAMES = new Set(DEFAULT_CASES.map((c) => c.slug));

const TOPIC_KEYWORD_RULES: ReadonlyArray<{ topicId: string; keywords: string[] }> = [
  { topicId: 'lead-employer-status', keywords: ['원청', '사용자성', '우정사업본부', '우본', '공생협의체', '시설관리단', '시설지원단', '직접교섭'] },
  { topicId: 'collective-bargaining', keywords: ['단체교섭', '임금교섭', '교섭요구', '공정대표의무', '보충협약', '단체협약'] },
  { topicId: 'bargaining-unit', keywords: ['교섭단위', '교섭창구', '확정공고', '교섭요구 사실'] },
  { topicId: 'sick-leave', keywords: ['병가', '유급병가', '이중삭감', '질병'] },
  { topicId: 'discrimination', keywords: ['차별', '시정신청', '중앙2026차별', '균등처우', '고용형태별 차별'] },
  { topicId: 'health-rights', keywords: ['온열', '냉난방', '폭염', '한랭', '안전보건', '건강권', '안전경영'] },
  { topicId: 'rest-time', keywords: ['휴게시간', '휴게공간', '휴게실', '휴식권'] },
  { topicId: 'labor-intensity', keywords: ['노동강도', '고중량', '기계처리율', '과적재', '물량'] },
  { topicId: 'staffing', keywords: ['인력충원', '인력조정', '대체인력', '자연감소', '채용'] },
  { topicId: 'employment-stability', keywords: ['기간제', '우선 고용', '무기계약직', '공무직 전환', '정년', '고용안정'] },
  { topicId: 'wages', keywords: ['임금', '연차수당', '가족수당', '식대', '정액급식비', '보로금', '기본연봉', '소멸시효'] },
  { topicId: 'job-allowance', keywords: ['직무수당', '직무급', '기술급'] },
  { topicId: 'performance-pay', keywords: ['성과급', '경영성과급', '보로금'] },
  { topicId: 'average-wage', keywords: ['평균임금', '통상임금'] },
  { topicId: 'labor-dispute', keywords: ['노동쟁의', '쟁의', '쟁의행위'] },
  { topicId: 'operations-committee', keywords: ['운영위원회', '운영위'] },
  { topicId: 'meeting-minutes', keywords: ['회의록', '노사협의회'] },
  { topicId: 'severance-pay', keywords: ['퇴직금', '퇴직연금'] },
  { topicId: 'review-summary', keywords: ['결산', '감사보고서'] },
];

const WON_CASES_RE = /(?:중앙\s*2026\s*차별\s*20|2026\s*다\s*202306|2024\s*나\s*226635)/;
const DISTINGUISH_CASES_RE = /(?:서울\s*2026\s*교섭\s*152|충남\s*2026\s*단위\s*23)/;

const CASE_NUMBER_RE =
  /(?:중앙|서울|충남|경기|부산|인천|전남|전북|경남|경북|강원|충북|제주)?\s*(?:19|20)\d{2}\s*(?:차별|교섭|단위|부노|부해|조정|다|나|가합|가단|구합|구단|두|누)\s*\d+/g;

const EXHIBIT_RE = /(노|사|갑|을)\s*제?\s*(\d+(?:-\d+)?)\s*호증/g;

const NORM_CITATION_RE =
  /(?:「)?(노동조합\s*및\s*노동관계\s*조정법\s*시행령|노동조합법\s*시행령|노조법\s*시행령|노동조합\s*및\s*노동관계\s*조정법|노동조합법|노조법|근로기준법\s*시행령|근기법\s*시행령|근로기준법|근기법|산업안전보건법\s*시행령|산안법\s*시행령|산업안전보건법|산안법|기간제\s*및\s*단시간근로자\s*보호\s*등에\s*관한\s*법률|기간제법|근로자참여\s*및\s*협력증진에\s*관한\s*법률|근로자참여법|근참법|우정사업\s*운영에\s*관한\s*특례법\s*시행령|우정사업\s*운영에\s*관한\s*특례법|우정사업특례법|근로자퇴직급여\s*보장법|퇴직급여\s*보장법|단체협약|단협|취업규칙|임금협약|임금협정서|조합\s*규약|규약)(?:」)?\s*(제\s*\d+\s*조(?:\s*의\s*\d+)?(?:\s*제\s*\d+\s*항)?)?/g;

const PRINCIPAL_REF_RE = /우정사업본부|우본|공생협의체|시설관리단|시설지원단|유관기관/;

const TERM_CATEGORIES: ReadonlyArray<{ key: string; patterns: RegExp[] }> = [
  { key: '기본연봉', patterns: [/기본연봉|기본급.{0,15}인상|임금\s*인상|임금은.{0,20}인상|보수표.{0,15}인상|호봉에.{0,15}인상/] },
  { key: '직무수당', patterns: [/직무수당|직무급|직무가산급/] },
  { key: '식대·정액급식비', patterns: [/식대|식비|정액급식비|급식비/] },
  { key: '명절보로금', patterns: [/명절\s*보로금|명절상여금/] },
  { key: '가족수당', patterns: [/가족수당/] },
  { key: '병가', patterns: [/유급병가|병가/] },
  { key: '보상휴가', patterns: [/보상\s*휴가/] },
  { key: '임금피크제', patterns: [/임금피크제/] },
  { key: '성과급평균임금', patterns: [/성과급(?:의|을)?\s*평균임금|평균임금\s*(?:산입|계산)[^\n.]{0,30}성과급/] },
  { key: '유급휴일', patterns: [/유급휴일|창립기념일/] },
  { key: '복지포인트', patterns: [/복지\s*포인트/] },
  { key: '출산축하금', patterns: [/출산\s*축하금/] },
  { key: '장기재직휴가', patterns: [/장기\s*재직\s*휴가/] },
];

export interface ExtractedTreatmentTerm {
  termId: string;
  year: string;
  employmentGroup: string;
  termCategory: string;
  excerpt: string;
  figures: string[];
  clauseRef: string | null;
  scopeNote: string | null;
  docId: string;
  issuedOn: string | null;
  tier: 'wage_agreement' | 'side_agreement';
}

const META_BULLET_RE =
  /^-\s*\*\*(?:체결일|당사자|원본\s*파일명|유효기간|효력\s*발생일|시행\s*시기|소급\s*적용|개정\s*대상|수정\s*대상|연계\s*문서|작성\s*시기)\*\*\s*:/;
const BOILERPLATE_SECTION_RE =
  /^(?:노사합의서|노사협정서|본문|전문|-\s*전\s*문\s*-|-\s*다\s*음\s*-|-\s*아\s*래\s*-|20\d{2}년도?\s*(?:임금협정서|노사합의서|노사협정서).*)$/;
const ARTICLE_HEAD_RE =
  /^(?:#{1,4}\s+)?\*{0,2}(제\d+조(?:의\d+)?)\s*(?:\(([^)]+)\)|【([^】]+)】|\[([^\]]+)\])\*{0,2}/;
const ROMAN_HEAD_RE = /^(?:#{3,4}\s+)?\*{0,2}([ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]\.\s*.+?)\*{0,2}$/;
const META_CLAUSE_TITLE_RE =
  /^(?:적용\s*범위|적용\s*대상|적용\s*시기|시행\s*시기|유효\s*기간|보충\s*합의|통지\s*의무|목적)$/;
const SCOPE_CLAUSE_TITLE_RE = /^(?:적용\s*범위|적용\s*대상)$/;
const NON_AGREED_RESULT_RE =
  /현행유지|추후논의|추후\s*논의|수용\s*곤란|미합의|관련법령[^\n]*개정시|신규수당\s*신설\s*금지|검토\s*중/;

const CLAUSE_GROUP_RULES: ReadonlyArray<{ key: string; re: RegExp; isPrimary: boolean }> = [
  { key: '정규직', re: /일반\s*정규직|정규직|성과연봉제|연봉제\s*직원|호봉제\s*직원|기술급/, isPrimary: true },
  { key: '공무직', re: /공무직|무기계약직/, isPrimary: true },
  { key: '기간제', re: /기간제/, isPrimary: true },
  { key: '단시간', re: /단시간|주\s*40시간\s*미만|전일제\s*외[^\n.]{0,20}(?:비례|근무시간)/, isPrimary: false },
  { key: '소포위탁', re: /소포위탁|위탁배달/, isPrimary: true },
  { key: '촉탁직', re: /촉탁직/, isPrimary: true },
];

const DOC_DEFAULT_GROUP_RULES: ReadonlyArray<{ key: string; re: RegExp }> = [
  { key: '소포위탁', re: /소포위탁|위탁배달/ },
  { key: '정규직', re: /일반\s*정규직|정규직|기술급|성과연봉제/ },
  { key: '공무직', re: /공무직|무기계약직/ },
  { key: '기간제', re: /기간제/ },
  { key: '단시간', re: /단시간/ },
];

function uniqueStrings(items: ReadonlyArray<string>): string[] {
  return [...new Set(items.filter(Boolean))];
}

function detectDocDefaultGroups(text: string): string[] {
  const cleaned = text.replace(/※[^\n]*/g, '').replace(/\*?\(※[^)]*\)\*?/g, '');
  if (/소포위탁|위탁배달/.test(cleaned)) return ['소포위탁'];
  return DOC_DEFAULT_GROUP_RULES.filter((r) => r.key !== '소포위탁' && r.re.test(cleaned)).map((r) => r.key);
}

function sanitizeClauseForRecipients(text: string): { cleaned: string; excluded: Set<string> } {
  const excluded = new Set<string>();
  const lines = text
    .split(/\r?\n/)
    .filter((l) => !/^>\s*\*/.test(l.trim()))
    .map((l) => l.replace(/^(?:\*\s*)+/, ''));
  let cleaned = lines.join('\n');

  // Remove comparisons and non-recipient references
  cleaned = cleaned
    .replace(/(?:일반\s*)?(?:정규직|공무직|무기계약직|기간제|단시간)(?:근로자)?(?:과|와)\s*동일[^\s,.]*/g, '')
    .replace(/(?:일반\s*)?(?:정규직|공무직|무기계약직|기간제|단시간)(?:근로자)?(?:과|와)의\s*차별(?:을)?\s*(?:해소|철폐|시정)[^\s,.]*/g, '')
    .replace(/국제정규직/g, '')
    .replace(/정규직\s*(?:급여인상률|임금인상률|전환제도?|정원)/g, '')
    .replace(/정규직\s*정년퇴직\s*후[,\s]*재고용된/g, '')
    .replace(/\([^)]*정년퇴직\s*후\s*촉탁직[^)]*\)/g, '')
    .replace(/정년퇴직\s*후\s*촉탁직으로\s*전환된\s*자\s*포함/g, '');

  // Detect explicit exclusions such as "기간제근로자는 제외"
  const exRe = /(정규직|공무직|무기계약직|기간제|단시간|촉탁직)[^\n.]{0,16}(?:제외|해당\s*없)/g;
  for (const m of cleaned.matchAll(exRe)) {
    const raw = m[1]!;
    excluded.add(raw === '무기계약직' ? '공무직' : raw);
  }
  cleaned = cleaned.replace(exRe, '');

  // Also strip generic "보직자(는) 제외"
  cleaned = cleaned.replace(/보직자는?\s*제외/g, '');

  return { cleaned, excluded };
}

function matchClauseGroups(text: string): { matched: string[]; excluded: Set<string> } {
  const { cleaned, excluded } = sanitizeClauseForRecipients(text);
  const matched = CLAUSE_GROUP_RULES.filter((r) => r.re.test(cleaned)).map((r) => r.key);
  return { matched: uniqueStrings(matched), excluded };
}

function formatAgreementExcerpt(text: string): string {
  const parts: string[] = [];
  const rawLines = text.split(/\r?\n/);
  let i = 0;
  while (i < rawLines.length) {
    const line = rawLines[i]!.trim();
    if (!line || line === '---' || /^\\?-\s*(?:다\s*음|아\s*래|전\s*문)\s*-$/.test(line)) {
      i += 1;
      continue;
    }
    if (line.startsWith('|') && i + 1 < rawLines.length && isMarkdownSeparatorRow(rawLines[i + 1]!)) {
      const headers = parseMarkdownTableCells(line).map((h) => h.replace(/\*\*/g, '').trim());
      i += 2;
      let rowCount = 0;
      while (i < rawLines.length && rawLines[i]!.trim().startsWith('|')) {
        if (rowCount < 4) {
          const cells = parseMarkdownTableCells(rawLines[i]!).map((c) => stripHtmlBr(c).replace(/\n+/g, ' '));
          const key = cells[0] ?? '';
          const val = cells.slice(1).filter(Boolean).join(' / ');
          if (key && val) parts.push(`${key}: ${val}`);
          else if (key) parts.push(key);
        }
        rowCount += 1;
        i += 1;
      }
      if (rowCount === 0 && headers.length > 0) parts.push(headers.join(' / '));
      continue;
    }
    const clean = line
      .replace(/^#{1,4}\s+/, '')
      .replace(/^>\s*/, '')
      .replace(/\*\*/g, '')
      .replace(/`/g, '')
      .replace(/\\([*\[\]()])/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
    if (clean && !clean.startsWith('※ 단시간') && !clean.startsWith('* 단시간')) {
      parts.push(clean);
    }
    i += 1;
  }
  const joined = parts.join(' · ');
  return joined.length <= 280 ? joined : `${joined.slice(0, 277)}...`;
}

function resolveAgreementCategories(clauseHeading: string | null, clauseText: string): string[] {
  const bodyNoHeading = clauseHeading
    ? clauseText.replace(ARTICLE_HEAD_RE, '').trim()
    : clauseText.trim();
  const normalizedLead = bodyNoHeading.replace(/^\d+\.\s*/, '').trim();
  if (/^유급병가를\s*사용할\s*경우/.test(normalizedLead)) {
    return ['병가'];
  }

  if (clauseHeading) {
    const titleMatched = TERM_CATEGORIES.filter((c) => c.patterns.some((re) => re.test(clauseHeading))).map(
      (c) => c.key,
    );
    if (titleMatched.length > 0) {
      if (
        !titleMatched.includes('직무수당') &&
        /직무급(?:으로|을)?\s*(?:전환|도입|확대|인상|신설)/.test(clauseText)
      ) {
        titleMatched.push('직무수당');
      }
      return uniqueStrings(titleMatched);
    }
  }

  const bodyMatched = TERM_CATEGORIES.filter((c) => c.patterns.some((re) => re.test(clauseText))).map(
    (c) => c.key,
  );
  if (bodyMatched.includes('임금피크제') && bodyMatched.includes('기본연봉')) {
    return bodyMatched.filter((k) => k !== '기본연봉');
  }
  return uniqueStrings(bodyMatched);
}

interface AgreementClause {
  sectionName: string | null;
  articleNo: string | null;
  heading: string | null;
  clauseRef: string | null;
  text: string;
  skipAgreedCheck?: boolean;
  explicitResultText?: string;
}

function splitAgreementSections(lines: string[]): Array<{ name: string | null; lines: string[] }> {
  const sections: Array<{ name: string | null; lines: string[] }> = [];
  let curName: string | null = null;
  let curLines: string[] = [];

  const push = (): void => {
    if (curLines.some((l) => l.trim().length > 0)) {
      sections.push({ name: curName, lines: curLines });
    }
    curLines = [];
  };

  for (const line of lines) {
    const hm = line.match(/^#{2,3}\s+(.+)$/);
    if (hm) {
      const title = hm[1]!.replace(/\*\*/g, '').replace(/\\-/g, '-').trim();
      if (BOILERPLATE_SECTION_RE.test(title)) {
        curLines.push(line);
        continue;
      }
      push();
      curName = title;
      continue;
    }
    curLines.push(line);
  }
  push();
  return sections;
}

function parseNegotiationResultTable(
  sectionName: string | null,
  tableLines: string[],
): AgreementClause[] {
  if (tableLines.length < 3) return [];
  const clauses: AgreementClause[] = [];
  const rows = tableLines.slice(2);
  for (const rowLine of rows) {
    const cells = parseMarkdownTableCells(rowLine);
    if (cells.length < 2) continue;
    const leftText = stripHtmlBr(cells[0] ?? '');
    const rightText = stripHtmlBr(cells[1] ?? '');
    if (!leftText) continue;

    // Skip non-agreed / pending / rejected rows
    if (NON_AGREED_RESULT_RE.test(rightText) && !rightText.includes('합의')) {
      continue;
    }
    if (!rightText.includes('합의') && !rightText.includes('지급') && !rightText.includes('인상') && !rightText.includes('확대')) {
      continue;
    }

    // Split multi-bullet rows into individual clauses aligned with top-level right bullets
    const leftBullets = leftText
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => /^-\s+/.test(l))
      .map((l) => l.replace(/^-\s+/, '').trim());
    const rightBullets = rightText
      .split('\n')
      .filter((l) => /^-\s+/.test(l))
      .map((l) => l.replace(/^-\s+/, '').trim());

    if (leftBullets.length >= 2) {
      const bulletCats = leftBullets.map((b) => resolveAgreementCategories(null, b));
      const distinctCats = uniqueStrings(bulletCats.flat());
      if (distinctCats.length >= 2) {
        leftBullets.forEach((lb, idx) => {
          const matchedRight = rightBullets[idx] ?? rightText;
          clauses.push({
            sectionName,
            articleNo: null,
            heading: null,
            clauseRef: sectionName ?? '협의결과',
            text: `${lb}\n${matchedRight}`,
            skipAgreedCheck: true,
            explicitResultText: matchedRight,
          });
        });
        continue;
      }
    }

    clauses.push({
      sectionName,
      articleNo: null,
      heading: null,
      clauseRef: sectionName ?? '협의결과',
      text: `${leftText}\n${rightText}`,
      skipAgreedCheck: true,
      explicitResultText: rightText,
    });
  }
  return clauses;
}

function splitSectionIntoClauses(section: { name: string | null; lines: string[] }): AgreementClause[] {
  const result: AgreementClause[] = [];

  // 1. Check for 2-column negotiation result tables (| 안 건 | 협의 결과 | or | 협 의(안) | 협의 결과 |)
  const nonTableLines: string[] = [];
  for (let i = 0; i < section.lines.length; i += 1) {
    const line = section.lines[i]!;
    if (
      line.trim().startsWith('|') &&
      i + 1 < section.lines.length &&
      isMarkdownSeparatorRow(section.lines[i + 1]!)
    ) {
      const headers = parseMarkdownTableCells(line).map((h) => h.replace(/\s+/g, ''));
      const isNegotiationTable =
        headers.length === 2 &&
        (headers[0]!.includes('안건') || headers[0]!.includes('협의(안)')) &&
        headers[1]!.includes('협의결과');
      if (isNegotiationTable) {
        const tableLines: string[] = [line, section.lines[i + 1]!];
        let j = i + 2;
        while (j < section.lines.length && section.lines[j]!.trim().startsWith('|')) {
          tableLines.push(section.lines[j]!);
          j += 1;
        }
        result.push(...parseNegotiationResultTable(section.name, tableLines));
        i = j - 1;
        continue;
      }
    }
    nonTableLines.push(line);
  }

  const hasContent = nonTableLines.some((l) => l.trim().length > 0 && l.trim() !== '---');
  if (!hasContent) return result;

  // 2. If section has 제N조 articles, split ONLY on 제M조 boundaries so numbered sub-items stay attached!
  const articleIndices: number[] = [];
  for (let i = 0; i < nonTableLines.length; i += 1) {
    const t = nonTableLines[i]!.trim();
    if (t.startsWith('-') || t.startsWith('|')) continue;
    if (ARTICLE_HEAD_RE.test(t)) articleIndices.push(i);
  }
  if (articleIndices.length > 0) {
    for (let k = 0; k < articleIndices.length; k += 1) {
      const start = articleIndices[k]!;
      const end = k + 1 < articleIndices.length ? articleIndices[k + 1]! : nonTableLines.length;
      const chunkLines = nonTableLines.slice(start, end);
      const firstMatch = chunkLines[0]!.trim().match(ARTICLE_HEAD_RE);
      const articleNo = firstMatch?.[1] ?? null;
      const heading = (firstMatch?.[2] || firstMatch?.[3] || firstMatch?.[4] || '').trim() || null;
      const clauseRef = articleNo ? (heading ? `${articleNo}(${heading})` : articleNo) : section.name;
      result.push({
        sectionName: section.name,
        articleNo,
        heading,
        clauseRef,
        text: chunkLines.join('\n').trim(),
      });
    }
    return result;
  }

  // 3. Else if Roman-numeral headings exist (Ⅰ. ~ Ⅹ.), split on those
  const romanIndices: number[] = [];
  for (let i = 0; i < nonTableLines.length; i += 1) {
    if (ROMAN_HEAD_RE.test(nonTableLines[i]!.trim())) romanIndices.push(i);
  }
  if (romanIndices.length > 0) {
    for (let k = 0; k < romanIndices.length; k += 1) {
      const start = romanIndices[k]!;
      const end = k + 1 < romanIndices.length ? romanIndices[k + 1]! : nonTableLines.length;
      const chunkLines = nonTableLines.slice(start, end);
      const heading = chunkLines[0]!.trim().match(ROMAN_HEAD_RE)?.[1]?.trim() ?? null;
      result.push({
        sectionName: section.name,
        articleNo: null,
        heading,
        clauseRef: heading ?? section.name,
        text: chunkLines.join('\n').trim(),
      });
    }
    return result;
  }

  // 4. Else split on top-level unindented numbered items ("1. ...")
  const numIndices: number[] = [];
  for (let i = 0; i < nonTableLines.length; i += 1) {
    if (/^\d+\.\s+/.test(nonTableLines[i]!)) numIndices.push(i);
  }
  if (numIndices.length > 0) {
    for (let k = 0; k < numIndices.length; k += 1) {
      const start = numIndices[k]!;
      const end = k + 1 < numIndices.length ? numIndices[k + 1]! : nonTableLines.length;
      const chunkLines = nonTableLines.slice(start, end);
      const num = chunkLines[0]!.match(/^(\d+)\./)?.[1] ?? '';
      result.push({
        sectionName: section.name,
        articleNo: null,
        heading: null,
        clauseRef: section.name ? `${section.name} ${num}항` : `${num}항`,
        text: chunkLines.join('\n').trim(),
      });
    }
    return result;
  }

  // 5. Fallback: whole section as one clause
  result.push({
    sectionName: section.name,
    articleNo: null,
    heading: section.name,
    clauseRef: section.name,
    text: nonTableLines.join('\n').trim(),
  });
  return result;
}

export function extractTreatmentTermsFromAgreement(doc: VaultDocRecord): ExtractedTreatmentTerm[] {
  const fm = doc.frontmatter;
  if (fm.docRole !== 'wage_agreement' && fm.docRole !== 'side_agreement') return [];

  // Skip reference attachment documents (e.g., [붙임] 직무중심의 합리적 보수체계 개편)
  if (/^\[붙임/.test(fm.title.trim()) || fm.id.includes('_붙임_')) return [];

  const docSlug = fm.id.split(':').pop() ?? fm.id;
  const docKey = stableSlug(docSlug).slice(0, 36);

  // Determine target year: id "(20XX년)" -> title "'XX년" -> title "20XX년" -> issuedOn year
  const shortTitleYear = fm.title.match(/'(\d{2})년도?/)?.[1];
  const year =
    docSlug.match(/\(?(20\d{2})년\)?/)?.[1] ??
    (shortTitleYear ? `20${shortTitleYear}` : null) ??
    fm.title.match(/(20\d{2})년/)?.[1] ??
    fm.issuedOn?.slice(0, 4) ??
    '연도미상';

  // Preprocess body: drop top metadata bullets & # title, stop before signature/appendix salary table
  const rawLines = doc.body.split(/\r?\n/);
  const bodyLines: string[] = [];
  let inHeaderMeta = true;
  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (
      /^##\s*서명\b/.test(trimmed) ||
      /^##\s*(?:\[?붙임\d*\]?\s*직원\s*봉급표|참고:.*봉급표)/.test(trimmed) ||
      /^\*{0,2}20\d{2}\.\s*\d{1,2}\.\s*\d{1,2}\.?\*{0,2}$/.test(trimmed) ||
      /^\|[^|]*(?:이사장|위원장|사용자\s*측|노동조합\s*측)/.test(trimmed)
    ) {
      break;
    }
    if (inHeaderMeta) {
      if (!trimmed || trimmed.startsWith('# ') || META_BULLET_RE.test(trimmed) || trimmed === '---') {
        continue;
      }
      inHeaderMeta = false;
    }
    bodyLines.push(rawLine);
  }

  // Extract preamble text before first body anchor
  const preambleLines: string[] = [];
  for (const line of bodyLines) {
    const t = line.trim();
    if (
      /^\\?-\s*(?:다\s*음|아\s*래)\s*-$/.test(t) ||
      /^##\s*협의\s*결과/.test(t) ||
      ARTICLE_HEAD_RE.test(t) ||
      /^\d+\.\s+/.test(line)
    ) {
      break;
    }
    preambleLines.push(line);
  }

  // Document default employment groups: title/id > preamble > 전체
  const fromTitleOrSlug = detectDocDefaultGroups(`${fm.title} ${docSlug}`);
  const fromPreamble = fromTitleOrSlug.length === 0 ? detectDocDefaultGroups(preambleLines.join('\n')) : [];
  const docDefaultGroups =
    fromTitleOrSlug.length > 0
      ? fromTitleOrSlug
      : fromPreamble.length > 0
        ? fromPreamble
        : ['전체'];

  // Split into sections and clauses
  const sections = splitAgreementSections(bodyLines);
  const clauses: AgreementClause[] = [];
  for (const sec of sections) {
    clauses.push(...splitSectionIntoClauses(sec));
  }

  // First pass: detect 적용범위 / 적용대상 & meta clauses
  const articleExtraGroups = new Map<string, Set<string>>();
  const sectionScopeGroups = new Map<string, string[]>();
  let docScopeGroups: string[] | null = null;
  let hasArticleScopedRule = false;
  let scopeClauseRef: string | null = null;
  const metaClauseIndices = new Set<number>();

  clauses.forEach((cl, idx) => {
    const cleanHeading = (cl.heading ?? '').replace(/\s+/g, '');
    const textWithoutLeadNum = cl.text.replace(ARTICLE_HEAD_RE, '').replace(/^\d+\.\s*/, '').trim();
    const isMetaTitle = Boolean(cl.heading && META_CLAUSE_TITLE_RE.test(cl.heading.trim()));
    const isScopeTitle = Boolean(cl.heading && SCOPE_CLAUSE_TITLE_RE.test(cl.heading.trim()));
    const isMetaLead = /^(?:본\s*합의서|본\s*협정서|위\s*합의|본\s*합의|이\s*합의서).*(?:적용한다|시행한다|소급)/.test(
      textWithoutLeadNum,
    );

    if (isMetaTitle || isMetaLead) {
      metaClauseIndices.add(idx);
    }
    if (!isScopeTitle && !(isMetaLead && /적용한다/.test(textWithoutLeadNum))) return;

    const { matched } = matchClauseGroups(textWithoutLeadNum);
    const primaryMatched = matched.filter((g) => g !== '단시간');
    if (primaryMatched.length === 0 && !cleanHeading.includes('적용범위') && !cleanHeading.includes('적용대상')) {
      return;
    }
    const scopeTargets = matched.length > 0 ? matched : docDefaultGroups;
    const citedArticles = [...textWithoutLeadNum.matchAll(/제(\d+)조(?:의(\d+))?/g)].map((m) =>
      m[2] ? `제${m[1]}조의${m[2]}` : `제${m[1]}조`,
    );

    if (citedArticles.length > 0) {
      hasArticleScopedRule = true;
      scopeClauseRef = cl.articleNo ?? cl.clauseRef ?? '적용범위';
      for (const art of citedArticles) {
        const set = articleExtraGroups.get(art) ?? new Set<string>();
        for (const g of scopeTargets) set.add(g);
        articleExtraGroups.set(art, set);
      }
    } else if (cl.sectionName && !BOILERPLATE_SECTION_RE.test(cl.sectionName)) {
      sectionScopeGroups.set(cl.sectionName, scopeTargets);
    } else {
      docScopeGroups = scopeTargets;
    }
  });

  // Second pass: emit clause-scoped treatment terms merged per (empGroup, termCategory) within doc
  const tier: 'wage_agreement' | 'side_agreement' =
    fm.docRole === 'wage_agreement' ? 'wage_agreement' : 'side_agreement';
  interface MergedTerm {
    year: string;
    employmentGroup: string;
    termCategory: string;
    excerpts: string[];
    figures: Set<string>;
    clauseRefs: string[];
    scopeNotes: string[];
  }
  const merged = new Map<string, MergedTerm>();

  clauses.forEach((cl, idx) => {
    if (metaClauseIndices.has(idx)) return;
    if (!cl.text.trim()) return;

    const categories = resolveAgreementCategories(cl.heading, cl.text);
    if (categories.length === 0) return;

    // Resolve recipient groups for this clause
    const baseGroups =
      (cl.sectionName ? sectionScopeGroups.get(cl.sectionName) : undefined) ??
      docScopeGroups ??
      docDefaultGroups;

    const { matched: clauseMatched, excluded } = matchClauseGroups(cl.text);
    const hasPrimaryInClause = clauseMatched.some((g) => {
      const rule = CLAUSE_GROUP_RULES.find((r) => r.key === g);
      return Boolean(rule?.isPrimary);
    });

    let groups: string[];
    if (clauseMatched.length === 0) {
      groups = [...baseGroups];
    } else if (!hasPrimaryInClause) {
      // Only 단시간 (e.g. 비례 / 주40시간 미만 단서) -> union with base
      groups = uniqueStrings([...baseGroups, ...clauseMatched]);
    } else {
      // Explicit primary group(s) named in clause scope the clause to those groups
      groups = uniqueStrings(clauseMatched);
    }

    const extraSet = cl.articleNo ? articleExtraGroups.get(cl.articleNo) : undefined;
    const expandedByRule = Boolean(extraSet && extraSet.size > 0);
    if (extraSet) {
      groups = uniqueStrings([...groups, ...extraSet]);
    }

    groups = groups.filter((g) => !excluded.has(g));
    if (groups.length > 1) {
      groups = groups.filter((g) => g !== '전체');
    }
    if (groups.length === 0) return;

    const excerpt = formatAgreementExcerpt(cl.text) || fm.title;
    const figs = extractKeyFigures(cl.text);
    const isProRataClause = /비례/.test(cl.text);

    for (const empGroup of groups) {
      let scopeNote: string | null = null;
      if (hasArticleScopedRule && cl.articleNo && scopeClauseRef) {
        if (expandedByRule && extraSet?.has(empGroup) && !docDefaultGroups.includes(empGroup)) {
          scopeNote = `${scopeClauseRef}(적용범위) 확대 적용`;
        } else if (!expandedByRule) {
          scopeNote = `${docDefaultGroups.join('·')} 단독 적용 (${scopeClauseRef} 확대적용 제외)`;
        }
      }
      if (!scopeNote && empGroup === '단시간' && isProRataClause) {
        scopeNote = '소정근로시간 비례 적용';
      }

      for (const catKey of categories) {
        const key = `${empGroup}::${catKey}`;
        const existing = merged.get(key);
        if (!existing) {
          merged.set(key, {
            year,
            employmentGroup: empGroup,
            termCategory: catKey,
            excerpts: [excerpt],
            figures: new Set(figs),
            clauseRefs: cl.clauseRef ? [cl.clauseRef] : [],
            scopeNotes: scopeNote ? [scopeNote] : [],
          });
        } else {
          if (!existing.excerpts.includes(excerpt)) existing.excerpts.push(excerpt);
          for (const f of figs) {
            if (existing.figures.size < 8) existing.figures.add(f);
          }
          if (cl.clauseRef && !existing.clauseRefs.includes(cl.clauseRef)) {
            existing.clauseRefs.push(cl.clauseRef);
          }
          if (scopeNote && !existing.scopeNotes.includes(scopeNote)) {
            existing.scopeNotes.push(scopeNote);
          }
        }
      }
    }
  });

  return [...merged.values()].map((entry) => {
    const joinedExcerpt = entry.excerpts.join(' / ');
    return {
      termId: `norm:term:${entry.year}:${entry.employmentGroup}:${entry.termCategory}:${docKey}`,
      year: entry.year,
      employmentGroup: entry.employmentGroup,
      termCategory: entry.termCategory,
      excerpt: joinedExcerpt.length <= 320 ? joinedExcerpt : `${joinedExcerpt.slice(0, 317)}...`,
      figures: [...entry.figures],
      clauseRef: entry.clauseRefs.length > 0 ? entry.clauseRefs.join(', ') : null,
      scopeNote: entry.scopeNotes.length > 0 ? entry.scopeNotes.join(' · ') : null,
      docId: fm.id,
      issuedOn: fm.issuedOn,
      tier,
    };
  });
}

function stableSlug(value: string): string {
  return String(value ?? '')
    .normalize('NFC')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._]+|[._]+$/g, '')
    .slice(0, 120) || 'untitled';
}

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

export function extractCbaAmendments(titleOrName: string, body: string): string[] {
  const out = new Set<string>();
  const combined = `${titleOrName}\n${body.slice(0, 8000)}`;
  const explicitRe =
    /(?:단체협약|단협)(?:\s*\([^)]{0,24}\))?\s*(제\s*\d+\s*조(?:\s*의\s*\d+)?)/g;
  for (const m of combined.matchAll(explicitRe)) {
    const id = canonicalNormId('단체협약', m[1]!);
    if (id && id !== 'norm:단체협약') out.add(id);
  }
  if (/단체협약|단협/.test(titleOrName)) {
    for (const m of titleOrName.matchAll(/\(\s*(제\s*\d+\s*조(?:\s*의\s*\d+)?)\s*\)/g)) {
      const id = canonicalNormId('단체협약', m[1]!);
      if (id && id !== 'norm:단체협약') out.add(id);
    }
  }
  return [...out].sort((a, b) => a.localeCompare(b, 'ko'));
}

export function extractDateFromTextOrName(
  fileName: string,
  body: string,
): { issuedOn: string | null; datePrecision: DatePrecision } {
  const name = fileName.normalize('NFC');
  const toIso = (y: string, m: string, d: string): string | null => {
    const candidate = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
    return isIsoDate(candidate) ? candidate : null;
  };

  // 1. YYYY-MM-DD in filename
  const isoMatch = name.match(/((?:19|20)\d{2})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    const iso = toIso(isoMatch[1]!, isoMatch[2]!, isoMatch[3]!);
    if (iso) return { issuedOn: iso, datePrecision: 'exact_day' };
  }
  // 2. YYYYMMDD in filename
  const compactMatch = name.match(/(?:^|[_\s(-])((?:19|20)\d{2})(\d{2})(\d{2})(?:$|[_\s.)-])/);
  if (compactMatch) {
    const iso = toIso(compactMatch[1]!, compactMatch[2]!, compactMatch[3]!);
    if (iso) return { issuedOn: iso, datePrecision: 'exact_day' };
  }
  // 3. YYYY. MM. DD. in filename
  const dotMatch = name.match(/((?:19|20)\d{2})\.\s*(\d{1,2})\.\s*(\d{1,2})/);
  if (dotMatch) {
    const iso = toIso(dotMatch[1]!, dotMatch[2]!, dotMatch[3]!);
    if (iso) return { issuedOn: iso, datePrecision: 'exact_day' };
  }

  const allLines = body.split(/\r?\n/);
  const cleanDateLine = (l: string): boolean =>
    !l.includes('<개정') && !l.includes('[본조신설') && !l.includes('<신설');
  const headLines = allLines.slice(0, 45).filter(cleanDateLine);
  const tailLines = allLines.slice(-25).filter(cleanDateLine);
  const headZone = headLines.join('\n');
  const tailZone = tailLines.join('\n');
  const labeledZone = `${headZone}\n${tailZone}`;

  // 4. Explicit labeled dates (table cells, bullets, 시행/전결, frontmatter date)
  // Match 선고일? only in headZone so cited rulings in tail attachment lists never override draft dates.
  const headLabelRe =
    /(?:체결일|시행일자?|선고일?|결\s*정\s*일|조정\s*성립일|발급일|작성일자?|발행일|회의일시|제출일|게시일|검토\s*기준일|date)[\s*:：|"'-]+((?:19|20)\d{2})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})/i;
  const tailLabelRe =
    /(?:체결일|시행일자?|결\s*정\s*일|조정\s*성립일|발급일|작성일자?|발행일|회의일시|제출일|게시일|검토\s*기준일|date)[\s*:：|"'-]+((?:19|20)\d{2})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})/i;
  const labelMatch = headZone.match(headLabelRe) ?? tailZone.match(tailLabelRe);
  if (labelMatch) {
    const iso = toIso(labelMatch[1]!, labelMatch[2]!, labelMatch[3]!);
    if (iso) return { issuedOn: iso, datePrecision: 'exact_day' };
  }
  const dispatchRe =
    /(?:시행[\s*:：|]*[^\r\n(]{0,40}\(\s*|전결\s+)((?:19|20)\d{2})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})/;
  const dispatchMatch = labeledZone.match(dispatchRe);
  if (dispatchMatch) {
    const iso = toIso(dispatchMatch[1]!, dispatchMatch[2]!, dispatchMatch[3]!);
    if (iso) return { issuedOn: iso, datePrecision: 'exact_day' };
  }

  // 4b. Standalone signature / cover date lines (tail first, then head)
  const standaloneRe =
    /^\*{0,2}((?:19|20)\d{2})\s*[.\-년]\s*(\d{1,2})\s*[.\-월]\s*(\d{1,2})\.?\s*일?(?:\s+우체국물류지원단\s+물류노동조합)?\*{0,2}$/;
  for (const line of [...allLines.slice(-20).reverse(), ...allLines.slice(0, 20)]) {
    const t = line.trim();
    if (!t || !cleanDateLine(t)) continue;
    const m = t.match(standaloneRe);
    if (m) {
      const iso = toIso(m[1]!, m[2]!, m[3]!);
      if (iso) return { issuedOn: iso, datePrecision: 'exact_day' };
    }
  }

  // 4c. Court ruling reference doc: "<date> 선고 <caseNo>" when caseNo is in fileName
  const nameCaseNos = extractCaseNumbers(name);
  if (nameCaseNos.length > 0) {
    const headCompact = allLines.slice(0, 30).join('\n');
    for (const cn of nameCaseNos) {
      const escCn = cn.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/([가-힣]+)/g, '\\s*$1\\s*');
      const rulingRe = new RegExp(
        `((?:19|20)\\d{2})\\s*[.\\-년]\\s*(\\d{1,2})\\s*[.\\-월]\\s*(\\d{1,2})\\.?\\s*일?\\s*선고\\s*${escCn}`,
      );
      const rm = headCompact.match(rulingRe);
      if (rm) {
        const iso = toIso(rm[1]!, rm[2]!, rm[3]!);
        if (iso) return { issuedOn: iso, datePrecision: 'exact_day' };
      }
    }
  }

  // 5. YYYYMM month-only in filename (e.g., 202607 운영위원회 회의록.md, 성명서2602_병가.pdf)
  const ymFull = name.match(/(?:^|[_\s])((?:19|20)\d{2})(0[1-9]|1[0-2])(?:$|[_\s.])/);
  if (ymFull) {
    return { issuedOn: `${ymFull[1]}-${ymFull[2]}-01`, datePrecision: 'month_only' };
  }
  const ymShort = name.match(/(?:성명서)(2[0-9])(0[1-9]|1[0-2])/);
  if (ymShort) {
    return { issuedOn: `20${ymShort[1]}-${ymShort[2]}-01`, datePrecision: 'month_only' };
  }
  // 6. Never fall back to loose body dates (hire dates, cited precedents, etc.) — stay honest as undated
  return { issuedOn: null, datePrecision: 'undated' };
}

export function serializeDecisionMarkdown(
  frontmatter: WorkDocFrontmatter | CaseDossierFrontmatter,
  body: string,
): string {
  const yamlText = YAML.stringify(frontmatter, { lineWidth: 0 });
  const cleanBody = body.replace(/^\uFEFF/, '').trimStart();
  return `---\n${yamlText}---\n\n${cleanBody}${cleanBody.endsWith('\n') ? '' : '\n'}`;
}

export function parseDecisionMarkdown<T = Record<string, unknown>>(
  rawText: string,
  sourceLabel = 'document.md',
): { frontmatter: T; body: string } {
  const cleaned = String(rawText ?? '').replace(/^\uFEFF/, '');
  const match = cleaned.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) {
    throw new Error(`${sourceLabel}: YAML frontmatter (---) is missing`);
  }
  const doc = YAML.parseDocument(match[1]!, { uniqueKeys: true, prettyErrors: true });
  if (doc.errors.length > 0) {
    throw new Error(`${sourceLabel}: YAML parse error: ${doc.errors.map((e) => e.message).join('; ')}`);
  }
  const frontmatter = doc.toJS({ maxAliasCount: 0 }) as T;
  return {
    frontmatter,
    body: cleaned.slice(match[0].length).replace(/^\r?\n/, ''),
  };
}

function resolveAxisAndSubdir(top: string): {
  axis: '사안' | '규범' | '협의-공통';
  subdir: string;
} {
  if (CASE_FOLDER_NAMES.has(top)) {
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
export function planDistillationGroups(rawFiles: RawFileDescriptor[]): DistillationGroup[] {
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

    const { axis, subdir } = resolveAxisAndSubdir(bucket.top);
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

export function extractCaseNumbers(text: string): string[] {
  const out = new Set<string>();
  CASE_NUMBER_RE.lastIndex = 0;
  for (const m of text.matchAll(CASE_NUMBER_RE)) {
    const cleaned = m[0].replace(/\s+/g, '');
    if (cleaned.length >= 6) out.add(cleaned);
  }
  return [...out].sort((a, b) => a.localeCompare(b, 'ko'));
}

export function extractNormCitations(text: string): string[] {
  const out = new Set<string>();
  NORM_CITATION_RE.lastIndex = 0;
  for (const m of text.matchAll(NORM_CITATION_RE)) {
    const rawLaw = m[1]!;
    const rawArt = m[2];
    const id = canonicalNormId(rawLaw, rawArt);
    if (id && id !== 'norm:조합규약') out.add(id);
  }
  return [...out].sort((a, b) => a.localeCompare(b, 'ko'));
}

export function inferTopicIdsFromText(text: string, fallback: string[] = []): string[] {
  const found = new Set<string>(fallback);
  for (const rule of TOPIC_KEYWORD_RULES) {
    if (rule.keywords.some((kw) => text.includes(kw))) {
      found.add(rule.topicId);
    }
  }
  return [...found].sort((a, b) => a.localeCompare(b, 'en'));
}

export type LetterCounterparty = 'rep_union' | 'employer' | 'principal' | 'commission' | 'unknown';

export interface LetterReplyLink {
  recvDocId: string;
  sentDocId: string;
  evidenceQuote: string;
}

function resolvePrimaryCaseId(fm: WorkDocFrontmatter): string | null {
  if (CASE_FOLDER_NAMES.has(fm.sourceFolder)) {
    return `case:${fm.sourceFolder}`;
  }
  return fm.caseIds[0] ?? null;
}

function extractCitedIsoDates(text: string): Set<string> {
  const out = new Set<string>();
  const re = /((?:19|20)\d{2})\s*[.\-년]\s*(\d{1,2})\s*[.\-월]\s*(\d{1,2})\s*일?/g;
  for (const m of text.matchAll(re)) {
    const candidate = `${m[1]}-${m[2]!.padStart(2, '0')}-${m[3]!.padStart(2, '0')}`;
    if (isIsoDate(candidate)) out.add(candidate);
  }
  return out;
}

function extractOfficialDocNumbers(text: string): Set<string> {
  const out = new Set<string>();
  const re = /물류노조\s*제?\s*(20\d{2}-\d+(?:-\d+)?호)/g;
  for (const m of text.matchAll(re)) {
    out.add(m[1]!.replace(/\s+/g, ''));
  }
  return out;
}

function extractHeaderFieldLine(body: string, labelRe: RegExp): string {
  const head = body.split(/\r?\n/).slice(0, 35);
  const found: string[] = [];
  for (const line of head) {
    const clean = line.replace(/\*\*/g, '').replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();
    if (labelRe.test(clean)) found.push(clean);
  }
  return found.join('\n');
}

function extractTitleKeywords(title: string): Set<string> {
  const stop = new Set([
    '공문', '우체국물류지원단', '물류노동조합', '노동조합', '앞', '요청', '협조', '회신', '답변',
    '및', '등', '대한', '관한', '건', '1차', '2차', '2차공문', '재요청',
  ]);
  const tokens = title
    .replace(/[()[\].,·'":;<>-]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !stop.has(t));
  return new Set(tokens);
}

function matchCounterpartyText(text: string, allowLooseEmployer: boolean): LetterCounterparty {
  if (!text) return 'unknown';
  if (/교섭대표\s*(?:노동)?조합|교대노조|우체국물류지원단\s*노동조합\s*위원장|우물지노/.test(text)) {
    return 'rep_union';
  }
  if (/지방노동위원회|중앙노동위원회|노동위원회/.test(text)) {
    return 'commission';
  }
  if (/우정사업본부|과학기술정보통신부/.test(text)) {
    return 'principal';
  }
  if (
    /사측\s*앞|사측앞|사측-|우체국물류지원단\s*이사장|\(재\)\s*우체국물류지원단|윤리경영노무법무실|경영지원실|답변부서/.test(text) ||
    (allowLooseEmployer && /우체국물류지원단\s*공문/.test(text))
  ) {
    return 'employer';
  }
  return 'unknown';
}

export function inferLetterCounterparty(doc: VaultDocRecord): LetterCounterparty {
  const fm = doc.frontmatter;
  const slug = fm.id.split(':').pop() ?? fm.id;
  const metaProbe = `${fm.title} ${slug}`;

  if (fm.docRole === 'official_sent') {
    const byMeta = matchCounterpartyText(metaProbe, false);
    if (byMeta !== 'unknown') return byMeta;
    const byReceiver = matchCounterpartyText(fm.receiver ?? '', false);
    if (byReceiver !== 'unknown') return byReceiver;
    const recvLine = extractHeaderFieldLine(doc.body, /^수\s*신(?:\s*자)?(?:\s*[:：]|\s+)/);
    return matchCounterpartyText(recvLine, false);
  }

  if (fm.docRole === 'official_received') {
    const byMeta = matchCounterpartyText(metaProbe, true);
    if (byMeta !== 'unknown') return byMeta;
    const bySender = matchCounterpartyText(fm.sender ?? '', true);
    if (bySender !== 'unknown') return bySender;
    const senderLine = extractHeaderFieldLine(
      doc.body,
      /^(?:발\s*신(?:\s*명\s*의)?|소관\s*부서|답변\s*부서)(?:\s*[:：]|\s+)/,
    );
    const bySenderLine = matchCounterpartyText(senderLine, true);
    if (bySenderLine !== 'unknown') return bySenderLine;
    if (fm.submittedBy === 'commission') return 'commission';
    if (fm.submittedBy === 'employer') return 'employer';
  }

  return 'unknown';
}

export function inferLetterReplyLinks(docs: ReadonlyArray<VaultDocRecord>): LetterReplyLink[] {
  const sentDocs = docs
    .filter((d) => d.frontmatter.docRole === 'official_sent' && d.frontmatter.issuedOn && d.frontmatter.datePrecision === 'exact_day')
    .sort((a, b) => (a.frontmatter.issuedOn ?? '').localeCompare(b.frontmatter.issuedOn ?? ''));
  const recvDocs = docs
    .filter((d) => d.frontmatter.docRole === 'official_received' && d.frontmatter.issuedOn && d.frontmatter.datePrecision === 'exact_day')
    .sort((a, b) => (a.frontmatter.issuedOn ?? '').localeCompare(b.frontmatter.issuedOn ?? ''));

  const sentMeta = sentDocs.map((doc) => ({
    doc,
    id: doc.frontmatter.id,
    date: doc.frontmatter.issuedOn!,
    party: inferLetterCounterparty(doc),
    primaryCaseId: resolvePrimaryCaseId(doc.frontmatter),
    caseSet: new Set(doc.frontmatter.caseIds),
    docNums: extractOfficialDocNumbers(doc.body.slice(0, 1200)),
    titleKeywords: extractTitleKeywords(doc.frontmatter.title),
    citedDates: extractCitedIsoDates(
      (doc.body.split(/\r?\n/).filter((l) => /관련|나\.\s*물류노조|가\.\s*물류노조/.test(l)).join('\n')) ||
        doc.body.slice(0, 1500),
    ),
    isFollowUp: /2차|재요청|재촉구/.test(`${doc.frontmatter.title} ${doc.frontmatter.id}`),
  }));

  const links: LetterReplyLink[] = [];
  const seenEdge = new Set<string>();
  const repliedSentIds = new Set<string>();
  const pushLink = (recvDocId: string, sentDocId: string, evidenceQuote: string): void => {
    const k = `${recvDocId}|${sentDocId}`;
    if (seenEdge.has(k)) return;
    seenEdge.add(k);
    repliedSentIds.add(sentDocId);
    links.push({ recvDocId, sentDocId, evidenceQuote });
  };

  for (const recv of recvDocs) {
    const recvDate = recv.frontmatter.issuedOn!;
    const recvParty = inferLetterCounterparty(recv);
    const recvPrimary = resolvePrimaryCaseId(recv.frontmatter);
    const recvCases = new Set(recv.frontmatter.caseIds);
    const recvCitedDates = extractCitedIsoDates(recv.body.slice(0, 2000));
    const recvCitedNums = extractOfficialDocNumbers(recv.body.slice(0, 2000));
    const recvKeywords = extractTitleKeywords(recv.frontmatter.title);

    // Prevent commission hearing notices from accidentally closing employer/rep_union letters
    if (recvParty === 'commission' && !sentMeta.some((s) => s.party === 'commission')) {
      continue;
    }

    const candidates: Array<{ sent: (typeof sentMeta)[number]; score: number; days: number }> = [];
    for (const s of sentMeta) {
      const days = Math.round(
        (Date.parse(`${recvDate}T00:00:00Z`) - Date.parse(`${s.date}T00:00:00Z`)) / 86400000,
      );
      if (days < 0 || days > 30) continue;
      if (recvParty !== 'unknown' && s.party !== 'unknown' && recvParty !== s.party) continue;

      const caseOverlap = [...recvCases].some((cid) => s.caseSet.has(cid));
      const citesDocNum = [...s.docNums].some((num) => recvCitedNums.has(num));
      const citesDate = recvCitedDates.has(s.date);
      if (!caseOverlap && !citesDocNum && !citesDate) continue;

      let score = 0;
      if (citesDocNum) score += 100;
      if (citesDate) score += 60;
      if (recvParty !== 'unknown' && s.party === recvParty) score += 30;
      if (recvPrimary && s.primaryCaseId === recvPrimary) score += 25;
      else if (caseOverlap) score += 10;

      let kwOverlap = 0;
      for (const kw of recvKeywords) {
        if (s.titleKeywords.has(kw)) kwOverlap += 1;
      }
      score += kwOverlap * 12;
      // Prefer more recent outbound letters within 30 days
      score += Math.max(0, 30 - days) * 0.1;

      candidates.push({ sent: s, score, days });
    }

    if (candidates.length === 0) continue;
    candidates.sort((a, b) => b.score - a.score || a.days - b.days || a.sent.id.localeCompare(b.sent.id, 'ko'));
    const best = candidates[0]!.sent;
    pushLink(recv.frontmatter.id, best.id, `${best.date} 발신 → ${recvDate} 회신`);

    // Chain-resolve an earlier unanswered outbound letter explicitly referenced by a follow-up letter (2차/재요청)
    if (best.isFollowUp) {
      for (const earlier of sentMeta) {
        if (earlier.id === best.id || repliedSentIds.has(earlier.id)) continue;
        if (earlier.date > best.date) continue;
        const daysToRecv = Math.round(
          (Date.parse(`${recvDate}T00:00:00Z`) - Date.parse(`${earlier.date}T00:00:00Z`)) / 86400000,
        );
        if (daysToRecv < 0 || daysToRecv > 30) continue;
        if (best.party !== 'unknown' && earlier.party !== best.party) continue;
        if (best.primaryCaseId && earlier.primaryCaseId !== best.primaryCaseId) continue;
        if (!best.citedDates.has(earlier.date)) continue;
        pushLink(
          recv.frontmatter.id,
          earlier.id,
          `${earlier.date} 발신(선행) → ${best.date} 재요청·${recvDate} 회신`,
        );
      }
    }
  }

  return links;
}

export function inferCaseIdsFromText(
  sourceFolder: string,
  title: string,
  body: string,
): string[] {
  const out = new Set<string>();
  const primary = CASE_FOLDER_NAMES.has(sourceFolder) ? `case:${sourceFolder}` : null;
  if (primary) {
    out.add(primary);
  }
  const probe = `${title}\n${body}`;
  for (const c of DEFAULT_CASES) {
    if (out.has(c.id)) continue;
    let hits = 0;
    for (const kw of c.keywords) {
      if (probe.includes(kw)) hits += 1;
    }
    // Non-case folders need strong signal (title match or >=2 keyword hits)
    const titleHit = c.keywords.some((kw) => kw.length >= 2 && title.includes(kw));
    if (titleHit || hits >= 2) {
      out.add(c.id);
    }
  }
  const sorted = [...out].sort((a, b) => a.localeCompare(b, 'ko'));
  if (primary) {
    return [primary, ...sorted.filter((id) => id !== primary)];
  }
  return sorted;
}

export function buildDocMetadata(params: {
  group: DistillationGroup;
  bodyText: string;
  extractMethod: ExtractMethod;
  rawArtifacts: RawArtifactRef[];
  nowIso: string;
}): WorkDocFrontmatter {
  const { group, bodyText, extractMethod, rawArtifacts, nowIso } = params;
  const primaryName = group.primaryTextFile?.relPath.split('/').pop() ?? group.baseTitle;

  // Prefer Markdown H1 title when clean, else filename title
  const h1Match = bodyText.match(/^#\s+([^\r\n#]+)$/m);
  const titleFromBody = h1Match?.[1]?.replace(/\*\*/g, '').trim();
  const title =
    titleFromBody && titleFromBody.length >= 2 && titleFromBody.length <= 120
      ? titleFromBody
      : stripTrailingParenDate(group.baseTitle) || group.baseTitle;

  const { issuedOn, datePrecision } = extractDateFromTextOrName(primaryName, bodyText);
  const docRole = group.docRoleHint ?? inferDocRole(group.sourceFolder, primaryName, group.exhibitNo);
  const caseNumbers = extractCaseNumbers(`${primaryName}\n${bodyText.slice(0, 6000)}`);
  const citesNorms = extractNormCitations(bodyText.slice(0, 25000));
  const citesPrecedents = caseNumbers.map(canonicalPrecedentId).filter(Boolean);
  const caseIds = inferCaseIdsFromText(group.sourceFolder, `${primaryName} ${title}`, bodyText);

  const fallbackTopics = DEFAULT_CASES.filter((c) => caseIds.includes(c.id)).flatMap((c) =>
    c.topicIds.slice(0, 2),
  );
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
    },
    body: `# ${spec.title}\n\n${spec.summary}\n\n## 집행부 메모\n- 이 파일(\`_cases/${spec.slug}.md\`)은 본 사안의 후속조치(\`actions\`), 오탐 억제(\`suppressedEdgeIds\`), 수동 연결(\`manualLinks\`)을 관리하는 정본 문서입니다.\n- \`decision distill\` 재실행 시에도 이 파일은 덮어쓰지 않고 보존됩니다.\n`,
  }));
}

// ── Knowledge Graph Extraction from work-md Vault ─────────────────────────

function makeEdgeId(src: string, pred: KgEdgeKind, dst: string): string {
  return `e:${src}|${pred}|${dst}`;
}

function parseMarkdownTableCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((c) => c.trim());
}

function isMarkdownSeparatorRow(line: string): boolean {
  const cells = parseMarkdownTableCells(line);
  return cells.length >= 2 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function stripHtmlBr(cell: string): string {
  return cell
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .replace(/\s+\n/g, '\n')
    .trim();
}

function extractKeyFigures(text: string): string[] {
  const figures = new Set<string>();
  const re =
    /(?:\d{1,3}(?:,\d{3})*(?:\.\d+)?\s*(?:원|만\s*원|백만\s*원|억\s*원|명|일|시간|%|℃|개월|년))/g;
  for (const m of text.matchAll(re)) {
    const val = m[0].replace(/\s+/g, ' ').trim();
    if (figures.size < 8) figures.add(val);
  }
  return [...figures];
}

function chunkMarkdownBody(doc: VaultDocRecord): KgChunk[] {
  const chunks: KgChunk[] = [];
  const lines = doc.body.split(/\r?\n/);
  let currentPage: number | null = null;
  let headingPath = doc.frontmatter.title;
  let buffer: string[] = [];
  let seq = 0;

  const flush = (): void => {
    const content = buffer.join('\n').trim();
    buffer = [];
    if (content.length < 15) return;
    // Split oversized chunks (~1500 chars)
    const maxLen = 1400;
    for (let i = 0; i < content.length; i += maxLen) {
      seq += 1;
      chunks.push({
        chunkId: `${doc.frontmatter.id}#c${seq}`,
        docNodeId: doc.frontmatter.id,
        relPath: doc.relPath,
        pageNo: currentPage,
        headingPath,
        content: content.slice(i, i + maxLen),
      });
    }
  };

  for (const rawLine of lines) {
    const pageMatch = rawLine.match(/<!--\s*page:\s*(\d+)\s*-->/);
    if (pageMatch) {
      flush();
      currentPage = Number(pageMatch[1]);
      continue;
    }
    const headingMatch = rawLine.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      flush();
      headingPath = `${doc.frontmatter.title} > ${headingMatch[2]!.trim()}`;
      buffer.push(rawLine);
      continue;
    }
    buffer.push(rawLine);
    if (buffer.join('\n').length >= 1200 && rawLine.trim() === '') {
      flush();
    }
  }
  flush();

  if (chunks.length === 0) {
    chunks.push({
      chunkId: `${doc.frontmatter.id}#c1`,
      docNodeId: doc.frontmatter.id,
      relPath: doc.relPath,
      pageNo: currentPage,
      headingPath: doc.frontmatter.title,
      content: `${doc.frontmatter.title}\n${doc.frontmatter.summary}`.trim(),
    });
  }
  return chunks;
}

function classifyCouncilStatus(outcome: string): string {
  const s = outcome.replace(/\s+/g, ' ').trim();
  if (s.includes('미시행') || s.includes('진행상황')) return '미시행 재상정';
  if (PRINCIPAL_REF_RE.test(s)) return '유관기관·우본 협의';
  if (s.includes('합의') || s.includes('지급') || s.includes('완료')) return '합의';
  if (s.includes('현행유지') || s.includes('어려움') || s.includes('불가')) return '현행유지';
  if (s.includes('추후') || s.includes('검토') || s.includes('실태')) return '추후 검토·협의';
  return '기타';
}

function parseCbaArticlesFromMarkdown(
  body: string,
  normPrefix: '단체협약' | '조합규약',
  tier: NormTier,
): Array<{ nodeId: string; articleNo: string; title: string; text: string }> {
  const results: Array<{ nodeId: string; articleNo: string; title: string; text: string }> = [];
  const lines = body.split(/\r?\n/);
  let cur: { artNo: string; title: string; lines: string[] } | null = null;

  const commit = (): void => {
    if (!cur) return;
    const text = cur.lines.join('\n').trim();
    if (text.length < 20) {
      cur = null;
      return;
    }
    const id = `norm:${normPrefix}:${cur.artNo}`;
    // Keep the fullest body if TOC & body both appeared
    const existingIdx = results.findIndex((r) => r.nodeId === id);
    if (existingIdx >= 0) {
      if (text.length > results[existingIdx]!.text.length) {
        results[existingIdx] = { nodeId: id, articleNo: cur.artNo, title: cur.title, text };
      }
    } else {
      results.push({ nodeId: id, articleNo: cur.artNo, title: cur.title, text });
    }
    cur = null;
  };

  for (const line of lines) {
    // Match headings or bold starts like: **제38조【휴게시간】** or ### 제38조(휴게시간)
    const artMatch = line.match(
      /^(?:#{1,4}\s+)?\*{0,2}(제\d+조(?:의\d+)?)\s*(?:【([^】]+)】|\(([^)]+)\)|\[([^\]]+)\])\*{0,2}/,
    );
    if (artMatch && !line.trim().startsWith('-') && !line.trim().startsWith('|')) {
      commit();
      cur = {
        artNo: artMatch[1]!,
        title: (artMatch[2] || artMatch[3] || artMatch[4] || '').trim(),
        lines: [line],
      };
      continue;
    }
    if (cur) {
      if (/^#{1,2}\s+제\s*\d+\s*장/.test(line) || /^---\s*$/.test(line)) {
        commit();
      } else {
        cur.lines.push(line);
      }
    }
  }
  commit();
  void tier;
  return results;
}

export function extractGraphFromVaultDocs(params: {
  cases: CaseDossierRecord[];
  docs: VaultDocRecord[];
  contentGraph?: ContentGraph;
  portalDocs?: PortalDocLite[];
  bylawsMarkdown?: string;
  unionSnapshot?: UnionReadOnlySnapshot;
  nowIso?: string;
}): GraphExtractionOutput {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const nodeMap = new Map<string, KgNode>();
  const edgeMap = new Map<string, KgEdge>();
  const allChunks: KgChunk[] = [];

  const upsertNode = (node: KgNode): void => {
    const existing = nodeMap.get(node.nodeId);
    if (!existing) {
      nodeMap.set(node.nodeId, node);
      return;
    }
    if (EPISTEMIC_CONFIDENCE[node.origin] >= EPISTEMIC_CONFIDENCE[existing.origin]) {
      nodeMap.set(node.nodeId, {
        ...existing,
        ...node,
        summary: node.summary.length >= existing.summary.length ? node.summary : existing.summary,
        props: { ...existing.props, ...node.props },
      });
    }
  };

  const addEdge = (paramsEdge: {
    srcId: string;
    predicate: KgEdgeKind;
    dstId: string;
    polarity?: ArgumentPolarity;
    origin: EpistemicOrigin;
    chunkId?: string | null;
    evidenceQuote?: string;
    props?: Record<string, unknown>;
  }): void => {
    const edgeId = makeEdgeId(paramsEdge.srcId, paramsEdge.predicate, paramsEdge.dstId);
    const weight = EPISTEMIC_CONFIDENCE[paramsEdge.origin];
    const existing = edgeMap.get(edgeId);
    if (existing && existing.weight > weight) return;
    edgeMap.set(edgeId, {
      edgeId,
      srcId: paramsEdge.srcId,
      predicate: paramsEdge.predicate,
      dstId: paramsEdge.dstId,
      polarity: paramsEdge.polarity ?? 'neutral',
      weight,
      origin: paramsEdge.origin,
      chunkId: paramsEdge.chunkId ?? null,
      evidenceQuote: (paramsEdge.evidenceQuote ?? '').slice(0, 260),
      props: paramsEdge.props ?? {},
    });
  };

  // Seed core actors (distinguishing union units, workplaces, statutory organs, principal employer)
  const coreActors: Array<{ id: string; label: string; kind: string }> = [
    { id: 'actor:unit:HQ', label: '본조 (본부)', kind: 'union_unit' },
    { id: 'actor:unit:AY', label: '안양지부 (안물)', kind: 'union_unit' },
    { id: 'actor:unit:BP', label: '부평지부 (부평물)', kind: 'union_unit' },
    { id: 'actor:unit:SS', label: '서서울지부 (서물 · 폐지)', kind: 'union_unit' },
    { id: 'actor:organ:OP_COMMITTEE', label: '운영위원회 (OP_COMMITTEE)', kind: 'union_organ' },
    { id: 'actor:organ:AUDIT_COMMITTEE', label: '회계감사위원회 (AUDIT_COMMITTEE)', kind: 'union_organ' },
    { id: 'actor:organ:ELECTION_COMMITTEE', label: '선거관리위원회 (ELECTION_COMMITTEE)', kind: 'union_organ' },
    { id: 'actor:employer:지원단', label: '(재)우체국물류지원단 (사용자)', kind: 'employer' },
    { id: 'actor:principal:우정사업본부', label: '우정사업본부 (원청)', kind: 'principal_employer' },
    { id: 'actor:rep_union:교대노조', label: '우체국물류지원단노동조합 (교섭대표노조)', kind: 'rep_union' },
    { id: 'actor:commission:노동위원회', label: '노동위원회 (서울지노위·중노위)', kind: 'commission_court' },
    { id: 'actor:court:법원', label: '법원 (대법원·하급심)', kind: 'commission_court' },
    { id: 'actor:workplace:안양사업소', label: '안양사업소 (안양우편물류센터)', kind: 'employer_workplace' },
    { id: 'actor:workplace:부평사업소', label: '부평사업소 (부평물류센터)', kind: 'employer_workplace' },
  ];
  for (const a of coreActors) {
    upsertNode({
      nodeId: a.id,
      kind: 'actor',
      label: a.label,
      caseId: null,
      summary: a.kind,
      props: { actorKind: a.kind },
      origin: 'portal_acl',
      updatedAt: nowIso,
    });
  }

  // Enrich unit/organ labels from live unionSnapshot if present
  if (params.unionSnapshot) {
    for (const u of params.unionSnapshot.units) {
      upsertNode({
        nodeId: `actor:unit:${u.code}`,
        kind: 'actor',
        label: `${u.officialName} (${u.shortName})`,
        caseId: null,
        summary: u.note,
        props: { actorKind: 'union_unit', unitCode: u.code, status: u.status },
        origin: 'portal_acl',
        updatedAt: nowIso,
      });
    }
    for (const o of params.unionSnapshot.organs) {
      const seats = params.unionSnapshot.organMemberships.filter(
        (m) => m.organCode === o.code && !m.endedOn && !m.validTo,
      );
      const votingCount = seats.filter((s) => s.seatType !== 'observer').length;
      const observerCount = seats.filter((s) => s.seatType === 'observer').length;
      upsertNode({
        nodeId: `actor:organ:${o.code}`,
        kind: 'actor',
        label: `${o.name} (${o.code})`,
        caseId: null,
        summary: `규약 ${o.bylawsRef} · 의결위원 ${votingCount}명 · 배석 ${observerCount}명`,
        props: {
          actorKind: 'union_organ',
          organCode: o.code,
          bylawsRef: o.bylawsRef,
          votingCount,
          observerCount,
          quorumRequired: votingCount > 0 ? Math.floor(votingCount / 2) + 1 : 0,
        },
        origin: 'portal_acl',
        updatedAt: nowIso,
      });
    }
  }

  // 1. Seed Case nodes and curated actions
  const suppressedEdgeIds = new Set<string>();
  for (const c of params.cases) {
    const fm = c.frontmatter;
    upsertNode({
      nodeId: fm.id,
      kind: 'case',
      label: fm.title,
      caseId: fm.id,
      summary: fm.summary,
      props: {
        status: fm.status,
        forum: fm.forum,
        caseNumbers: fm.caseNumbers,
        topicIds: fm.topicIds,
        openedOn: fm.openedOn,
        updatedOn: fm.updatedOn,
        relPath: c.relPath,
      },
      origin: 'curated',
      updatedAt: nowIso,
    });
    for (const sup of fm.suppressedEdgeIds) suppressedEdgeIds.add(sup);
    for (const act of fm.actions) {
      upsertNode({
        nodeId: act.actionId,
        kind: 'action',
        label: act.title,
        caseId: fm.id,
        summary: act.note,
        props: {
          actionStatus: act.status,
          clockKind: act.clockKind,
          dueDate: act.dueDate,
          baseDate: act.baseDate ?? null,
          relatedDocId: act.relatedDocId ?? null,
          ownerRole: act.ownerRole ?? '',
        },
        origin: 'curated',
        updatedAt: nowIso,
      });
      addEdge({
        srcId: fm.id,
        predicate: 'TRIGGERS_ACTION',
        dstId: act.actionId,
        origin: 'curated',
      });
    }
  }

  // 2. Parse union bylaws (_source/union/bylaws.md)
  if (params.bylawsMarkdown) {
    for (const art of parseCbaArticlesFromMarkdown(params.bylawsMarkdown, '조합규약', 'union_bylaws')) {
      upsertNode({
        nodeId: art.nodeId,
        kind: 'norm',
        label: `조합규약 ${art.articleNo}${art.title ? `【${art.title}】` : ''}`,
        caseId: null,
        summary: art.text.slice(0, 260),
        props: {
          tier: 'union_bylaws',
          lawName: '조합규약',
          articleNo: art.articleNo,
          articleTitle: art.title,
          articleText: art.text.slice(0, 4000),
        },
        origin: 'portal_acl',
        updatedAt: nowIso,
      });
    }
  }

  // 3. Process all vault documents
  for (const doc of params.docs) {
    const fm = doc.frontmatter;
    if (
      fm.sourceFolder === 'Asset' &&
      fm.extractMethod === 'stub_needs_summary' &&
      fm.rawArtifacts.length > 0 &&
      fm.rawArtifacts.every((a) => IMAGE_EXTS.has(a.ext.toLowerCase()))
    ) {
      continue;
    }
    const primaryCaseId = resolvePrimaryCaseId(fm);
    const resolvedDate =
      fm.datePrecision === 'undated' && fm.reviewStatus !== 'curated'
        ? extractDateFromTextOrName(fm.id.split(':').pop() ?? fm.title, doc.body)
        : { issuedOn: fm.issuedOn, datePrecision: fm.datePrecision };

    upsertNode({
      nodeId: fm.id,
      kind: 'document',
      label: fm.title,
      caseId: primaryCaseId,
      summary: fm.summary,
      props: {
        relPath: doc.relPath,
        vaultAxis: fm.vaultAxis,
        sourceFolder: fm.sourceFolder,
        docRole: fm.docRole,
        normTier: fm.normTier ?? null,
        exhibitNo: fm.exhibitNo ?? null,
        submittedBy: fm.submittedBy ?? null,
        sender: fm.sender ?? null,
        receiver: fm.receiver ?? null,
        issuedOn: resolvedDate.issuedOn,
        datePrecision: resolvedDate.datePrecision,
        caseIds: fm.caseIds,
        topicIds: fm.topicIds,
        extractMethod: fm.extractMethod,
        reviewStatus: fm.reviewStatus,
        rawArtifactCount: fm.rawArtifacts.length,
        rawArtifacts: fm.rawArtifacts.map((a) => ({
          path: a.path,
          ext: a.ext,
          pages: a.pages ?? null,
          role: a.role,
        })),
      },
      origin: fm.reviewStatus === 'curated' ? 'curated' : 'frontmatter',
      updatedAt: nowIso,
    });

    // FTS5 chunks
    const docChunks = chunkMarkdownBody(doc);
    allChunks.push(...docChunks);

    // Case links
    for (const cid of fm.caseIds) {
      if (!nodeMap.has(cid)) continue;
      const predicate: KgEdgeKind =
        fm.vaultAxis === '사안' ? 'BELONGS_TO_CASE' : 'ADDRESSES_CASE';
      addEdge({
        srcId: fm.id,
        predicate,
        dstId: cid,
        origin: fm.reviewStatus === 'curated' ? 'curated' : 'frontmatter',
      });
    }

    // Explicit repliesTo frontmatter
    for (const targetDocId of fm.repliesTo) {
      addEdge({
        srcId: fm.id,
        predicate: 'REPLIES_TO',
        dstId: targetDocId,
        origin: fm.reviewStatus === 'curated' ? 'curated' : 'frontmatter',
      });
    }

    // Actors involved
    if (fm.submittedBy === 'union') {
      addEdge({ srcId: fm.id, predicate: 'INVOLVES_ACTOR', dstId: 'actor:unit:HQ', origin: 'header_meta' });
    } else if (fm.submittedBy === 'employer') {
      addEdge({ srcId: fm.id, predicate: 'INVOLVES_ACTOR', dstId: 'actor:employer:지원단', origin: 'header_meta' });
    } else if (fm.submittedBy === 'commission') {
      addEdge({ srcId: fm.id, predicate: 'INVOLVES_ACTOR', dstId: 'actor:commission:노동위원회', origin: 'header_meta' });
    } else if (fm.submittedBy === 'court') {
      addEdge({ srcId: fm.id, predicate: 'INVOLVES_ACTOR', dstId: 'actor:court:법원', origin: 'header_meta' });
    }
    if (doc.body.includes('우정사업본부') || doc.body.includes('우본')) {
      addEdge({ srcId: fm.id, predicate: 'INVOLVES_ACTOR', dstId: 'actor:principal:우정사업본부', origin: 'regex_mention' });
    }
    if (doc.body.includes('교섭대표노조') || doc.body.includes('교대노조')) {
      addEdge({ srcId: fm.id, predicate: 'INVOLVES_ACTOR', dstId: 'actor:rep_union:교대노조', origin: 'regex_mention' });
    }

    // Timeline event node for key dated procedural documents
    if (
      resolvedDate.issuedOn &&
      resolvedDate.datePrecision === 'exact_day' &&
      ['official_sent', 'official_received', 'ruling', 'mediation', 'brief', 'opponent_brief', 'statement', 'demand_agenda'].includes(fm.docRole)
    ) {
      const eventId = `event:${resolvedDate.issuedOn}:${fm.id.replace(/^doc:/, '')}`;
      upsertNode({
        nodeId: eventId,
        kind: 'event',
        label: fm.title,
        caseId: primaryCaseId,
        summary: fm.summary,
        props: {
          eventDate: resolvedDate.issuedOn,
          eventKind: fm.docRole,
          docId: fm.id,
          submittedBy: fm.submittedBy ?? null,
        },
        origin: 'header_meta',
        updatedAt: nowIso,
      });
      if (primaryCaseId) {
        addEdge({ srcId: eventId, predicate: 'BELONGS_TO_CASE', dstId: primaryCaseId, origin: 'header_meta' });
      }
      addEdge({ srcId: eventId, predicate: 'SUPPORTED_BY', dstId: fm.id, origin: 'header_meta' });
    }

    // Exhibit node
    if (fm.exhibitNo) {
      const evId = `ev:${fm.sourceFolder}:${fm.exhibitNo.replace(/\s+/g, '-')}`;
      upsertNode({
        nodeId: evId,
        kind: 'evidence',
        label: `${fm.exhibitNo} · ${fm.title}`,
        caseId: primaryCaseId,
        summary: fm.summary,
        props: {
          exhibitNo: fm.exhibitNo,
          submittedBy: fm.submittedBy ?? (fm.exhibitNo.startsWith('노 ') ? 'union' : 'employer'),
          docId: fm.id,
        },
        origin: 'header_meta',
        updatedAt: nowIso,
      });
      addEdge({
        srcId: fm.id,
        predicate: 'SUBMITTED_AS_EXHIBIT',
        dstId: evId,
        origin: 'header_meta',
      });
      if (primaryCaseId) {
        addEdge({ srcId: evId, predicate: 'BELONGS_TO_CASE', dstId: primaryCaseId, origin: 'header_meta' });
      }
    }

    // Norm citations
    for (const normId of fm.citesNorms) {
      const parts = normId.split(':');
      const lawName = parts[1] ?? '';
      const artNo = parts[2] ?? '';
      upsertNode({
        nodeId: normId,
        kind: 'norm',
        label: artNo ? `${lawName} ${artNo}` : lawName,
        caseId: null,
        summary: `${lawName}${artNo ? ` ${artNo}` : ''}`,
        props: {
          tier: inferNormTierFromName(lawName),
          lawName,
          articleNo: artNo,
        },
        origin: 'regex_mention',
        updatedAt: nowIso,
      });
      addEdge({
        srcId: fm.id,
        predicate: 'CITES_NORM',
        dstId: normId,
        origin: 'regex_mention',
      });
    }

    // Precedent citations with Dialectical Polarity
    for (const precId of fm.citesPrecedents) {
      const caseNo = precId.replace(/^prec:/, '');
      const polarity: ArgumentPolarity = WON_CASES_RE.test(caseNo)
        ? 'binding_ruling'
        : DISTINGUISH_CASES_RE.test(caseNo)
          ? 'distinguishing'
          : 'supporting';
      const forum = caseNo.startsWith('중앙')
        ? '중앙노동위원회'
        : caseNo.startsWith('서울')
          ? '서울지방노동위원회'
          : caseNo.startsWith('충남')
            ? '충남지방노동위원회'
            : caseNo.includes('다')
              ? '대법원'
              : '법원';
      upsertNode({
        nodeId: precId,
        kind: 'precedent',
        label: `${forum} ${caseNo}`,
        caseId: primaryCaseId,
        summary:
          polarity === 'binding_ruling'
            ? '당해/동종 확정 판정·판결 (이행·원용 무기)'
            : polarity === 'distinguishing'
              ? '상대방 원용 또는 절차 구별 대상 결정례'
              : '참조 선행 결정·판례',
        props: { caseNo, forum, polarity },
        origin: 'header_meta',
        updatedAt: nowIso,
      });
      addEdge({
        srcId: fm.id,
        predicate: 'CITES_PRECEDENT',
        dstId: precId,
        polarity,
        origin: 'regex_mention',
      });
    }

    // Special structural extractors by docRole
    if (fm.docRole === 'cba') {
      const arts = parseCbaArticlesFromMarkdown(doc.body, '단체협약', 'cba');
      for (const art of arts) {
        upsertNode({
          nodeId: art.nodeId,
          kind: 'norm',
          label: `단체협약 ${art.articleNo}${art.title ? `【${art.title}】` : ''}`,
          caseId: null,
          summary: art.text.slice(0, 260),
          props: {
            tier: 'cba',
            lawName: '단체협약',
            articleNo: art.articleNo,
            articleTitle: art.title,
            articleText: art.text.slice(0, 4000),
            definedInDocId: fm.id,
          },
          origin: 'structured_table',
          updatedAt: nowIso,
        });
        addEdge({
          srcId: art.nodeId,
          predicate: 'DEFINED_IN_DOC',
          dstId: fm.id,
          origin: 'structured_table',
        });
      }
    }

    if (fm.docRole === 'side_agreement') {
      const amendedIds =
        fm.reviewStatus === 'curated'
          ? (fm.amendsNorms ?? [])
          : extractCbaAmendments(`${fm.id} ${fm.title}`, doc.body);
      for (const normId of amendedIds) {
        const artNo = normId.split(':')[2] ?? '';
        upsertNode({
          nodeId: normId,
          kind: 'norm',
          label: `단체협약 ${artNo}`,
          caseId: null,
          summary: `별도합의·보충협약 개정·보충 대상`,
          props: { tier: 'cba', lawName: '단체협약', articleNo: artNo },
          origin: 'structured_table',
          updatedAt: nowIso,
        });
        addEdge({
          srcId: fm.id,
          predicate: 'AMENDS_NORM',
          dstId: normId,
          polarity: 'supporting',
          origin: 'structured_table',
          evidenceQuote: fm.title,
        });
      }
    }

    if (fm.docRole === 'wage_agreement' || fm.docRole === 'side_agreement') {
      const terms = extractTreatmentTermsFromAgreement(doc);
      for (const t of terms) {
        upsertNode({
          nodeId: t.termId,
          kind: 'norm',
          label: `${t.year} ${t.employmentGroup} · ${t.termCategory}`,
          caseId: null,
          summary: t.excerpt.slice(0, 220),
          props: {
            tier: t.tier,
            lawName: fm.title,
            isTreatmentTerm: true,
            year: t.year,
            employmentGroup: t.employmentGroup,
            termCategory: t.termCategory,
            excerpt: t.excerpt,
            figures: t.figures,
            clauseRef: t.clauseRef,
            scopeNote: t.scopeNote,
            docId: t.docId,
            issuedOn: t.issuedOn,
          },
          origin: 'structured_table',
          updatedAt: nowIso,
        });
        addEdge({
          srcId: fm.id,
          predicate: 'ESTABLISHES_TERM',
          dstId: t.termId,
          origin: 'structured_table',
          evidenceQuote: t.excerpt,
        });
      }
    }

    if (fm.docRole === 'council_minutes') {
      parseCouncilMinutesTable(doc, upsertNode, addEdge, nowIso);
    }

    if (fm.docRole === 'guideline') {
      const guidelineNormId = `norm:지침:${fm.title.replace(/\s+/g, '').slice(0, 30)}`;
      upsertNode({
        nodeId: guidelineNormId,
        kind: 'norm',
        label: fm.title,
        caseId: null,
        summary: fm.summary,
        props: {
          tier: 'admin_guideline',
          lawName: '고용노동부 지침·매뉴얼',
          definedInDocId: fm.id,
          issuedOn: fm.issuedOn,
        },
        origin: 'header_meta',
        updatedAt: nowIso,
      });
      addEdge({
        srcId: guidelineNormId,
        predicate: 'DEFINED_IN_DOC',
        dstId: fm.id,
        origin: 'header_meta',
      });
    }

    // Rebuttal tables (e.g., 피신청인 제출 자료 | 주장 요지 | 핵심 반박)
    parseRebuttalTables(doc, primaryCaseId, upsertNode, addEdge, nowIso);

    // Demand agendas (e.g., #### [안건 1-1] ...)
    if (fm.docRole === 'demand_agenda') {
      parseDemandAgendas(doc, primaryCaseId, upsertNode, addEdge, nowIso);
    }
  }

  // 4. Infer official letter REPLIES_TO chains (counterparty-aware + cross-folder + follow-up chain)
  for (const link of inferLetterReplyLinks(params.docs)) {
    addEdge({
      srcId: link.recvDocId,
      predicate: 'REPLIES_TO',
      dstId: link.sentDocId,
      origin: 'header_meta',
      evidenceQuote: link.evidenceQuote,
    });
  }

  // 5. Read-Only ACL: Link Portal ContentGraph docs (_source/)
  const portalDocs: PortalDocLite[] =
    params.portalDocs ??
    (params.contentGraph?.documents.map((d) => ({
      id: d.id,
      category: d.category,
      title: d.title,
      summary: d.summary,
      publishedOn: d.dates.publishedOn,
      visibility: d.workflow.visibility,
      topicIds: d.topicIds,
      route: d.route,
    })) ?? []);

  for (const pd of portalDocs) {
    const portalNodeId = `doc:portal:${pd.id}`;
    const caseIdsMatched = inferCaseIdsFromText('', pd.title, pd.summary);
    upsertNode({
      nodeId: portalNodeId,
      kind: 'document',
      label: `[포털 ${pd.category}] ${pd.title}`,
      caseId: caseIdsMatched[0] ?? null,
      summary: pd.summary,
      props: {
        isPortalDoc: true,
        portalDocId: pd.id,
        category: pd.category,
        publishedOn: pd.publishedOn,
        visibility: pd.visibility,
        route: pd.route,
        topicIds: pd.topicIds,
      },
      origin: 'portal_acl',
      updatedAt: nowIso,
    });
    for (const cid of caseIdsMatched) {
      addEdge({
        srcId: portalNodeId,
        predicate: 'LINKED_PORTAL_DOC',
        dstId: cid,
        origin: 'portal_acl',
      });
    }
    // Match portal mom:YYYYMM with vault op_minutes for same YYYY-MM
    const momYm = pd.id.match(/^mom:(\d{4})(\d{2})/)?.[1]
      ? `${pd.id.match(/^mom:(\d{4})(\d{2})/)![1]}-${pd.id.match(/^mom:(\d{4})(\d{2})/)![2]}`
      : null;
    if (momYm) {
      for (const vd of params.docs) {
        if (
          vd.frontmatter.docRole === 'op_minutes' &&
          vd.frontmatter.issuedOn?.slice(0, 7) === momYm
        ) {
          addEdge({
            srcId: vd.frontmatter.id,
            predicate: 'LINKED_PORTAL_DOC',
            dstId: portalNodeId,
            origin: 'portal_acl',
          });
        }
      }
    }
  }

  // 6. Read-Only ACL: Link relevant union.db finance transactions (sanitized fields ONLY)
  if (params.unionSnapshot) {
    const relevantTxs = params.unionSnapshot.ledgerEntries.filter(
      (tx) => tx.gwan === '교섭·투쟁·권익비' && tx.exp > 0,
    );
    const linksByTx = new Map<string, DocumentLedgerLink[]>();
    for (const link of params.unionSnapshot.documentLinks) {
      const list = linksByTx.get(link.txId) ?? [];
      list.push(link);
      linksByTx.set(link.txId, list);
    }

    for (const tx of relevantTxs) {
      const txNodeId = `tx:${tx.txId}`;
      // Never put personal names into KG node label/summary! Use COA + anonymized summary
      const safeLabel = `${tx.ym} · ${tx.hang} · ${tx.mok} (${tx.exp.toLocaleString('ko-KR')}원)`;
      upsertNode({
        nodeId: txNodeId,
        kind: 'finance_tx',
        label: safeLabel,
        caseId: null,
        summary: `${tx.unitName} · ${tx.gwan} > ${tx.hang} > ${tx.mok}`,
        props: {
          txId: tx.txId,
          unitCode: tx.unitCode,
          unitName: tx.unitName,
          ym: tx.ym,
          date: tx.date,
          gwan: tx.gwan,
          hang: tx.hang,
          mok: tx.mok,
          expAmount: tx.exp,
        },
        origin: 'portal_acl',
        updatedAt: nowIso,
      });

      const matchProbe = `${tx.hang} ${tx.mok} ${tx.note} ${tx.memo}`;
      for (const spec of DEFAULT_CASES) {
        if (spec.keywords.some((kw) => kw.length >= 2 && matchProbe.includes(kw))) {
          addEdge({
            srcId: spec.id,
            predicate: 'FUNDED_BY_TX',
            dstId: txNodeId,
            origin: 'portal_acl',
          });
        }
      }
      for (const l of linksByTx.get(tx.txId) ?? []) {
        const portalNodeId = `doc:portal:${l.docId}`;
        if (nodeMap.has(portalNodeId)) {
          addEdge({
            srcId: portalNodeId,
            predicate: 'FUNDED_BY_TX',
            dstId: txNodeId,
            origin: 'portal_acl',
          });
        }
      }
    }
  }

  // 7. Apply manual links from _cases/*.md (highest priority)
  for (const c of params.cases) {
    for (const ml of c.frontmatter.manualLinks) {
      addEdge({
        srcId: ml.srcId,
        predicate: ml.predicate,
        dstId: ml.dstId,
        polarity: ml.polarity ?? 'neutral',
        origin: 'curated',
        evidenceQuote: ml.note ?? '',
      });
    }
  }

  // 8. Remove suppressed auto-extracted edges (curated edges stay intact)
  const edges = [...edgeMap.values()].filter(
    (e) => e.origin === 'curated' || !suppressedEdgeIds.has(e.edgeId),
  );

  return {
    nodes: [...nodeMap.values()],
    edges,
    chunks: allChunks,
  };
}

function parseCouncilMinutesTable(
  doc: VaultDocRecord,
  upsertNode: (n: KgNode) => void,
  addEdge: (e: {
    srcId: string;
    predicate: KgEdgeKind;
    dstId: string;
    polarity?: ArgumentPolarity;
    origin: EpistemicOrigin;
    evidenceQuote?: string;
  }) => void,
  nowIso: string,
): void {
  const fm = doc.frontmatter;
  const lines = doc.body.split(/\r?\n/);
  const quarterMatch = fm.title.match(/(\d)분기|(\d)Q|제(\d)차/) ?? doc.relPath.match(/(\dQ|임시_제\d차)/);
  const meetingDate = fm.issuedOn ?? '';
  const quarter = quarterMatch?.[0] ?? '';

  let section = '일반안건';
  for (let i = 0; i < lines.length - 2; i += 1) {
    const line = lines[i]!;
    if (/^###\s+/.test(line)) {
      section = line.replace(/^###\s+/, '').replace(/^[□■·\s]+/, '').trim();
      continue;
    }
    if (!line.trim().startsWith('|')) continue;
    if (!isMarkdownSeparatorRow(lines[i + 1]!)) continue;

    const headers = parseMarkdownTableCells(line).map((h) => h.replace(/\s+/g, ''));
    const agendaCol = headers.findIndex((h) => h.includes('안건'));
    const resultCol = headers.findIndex(
      (h) => h.includes('결과') || h.includes('합의내용') || h.includes('검토내용'),
    );
    if (agendaCol < 0 || resultCol < 0) continue;

    const reasonCol = headers.findIndex((h) => h.includes('상정사유') || h.includes('사유'));
    const deptCol = headers.findIndex((h) => h.includes('관련부서') || h.includes('부서'));
    const noteCol = headers.findIndex((h) => h.includes('비고'));
    const seqCol = headers.findIndex((h) => h.includes('순번') || h === '번호');

    for (let r = i + 2; r < lines.length; r += 1) {
      const rowLine = lines[r]!;
      if (!rowLine.trim().startsWith('|')) {
        i = r - 1;
        break;
      }
      const cells = parseMarkdownTableCells(rowLine);
      const agendaText = stripHtmlBr(cells[agendaCol] ?? '');
      const outcomeText = stripHtmlBr(cells[resultCol] ?? '');
      if (!agendaText || agendaText.length < 3) continue;

      const seq = (seqCol >= 0 ? cells[seqCol] : String(r - i - 1))?.trim() || String(r);
      const reason = reasonCol >= 0 ? stripHtmlBr(cells[reasonCol] ?? '') : '';
      const dept = deptCol >= 0 ? stripHtmlBr(cells[deptCol] ?? '') : '';
      const note = noteCol >= 0 ? stripHtmlBr(cells[noteCol] ?? '') : '';
      const fullProbe = `${agendaText}\n${reason}\n${outcomeText}\n${note}`;
      const resolutionStatus = classifyCouncilStatus(outcomeText);
      const refersToPrincipal = PRINCIPAL_REF_RE.test(fullProbe);

      const itemId = `council:${meetingDate || fm.id.slice(-8)}:${stableSlug(section).slice(0, 12)}:${seq}`;
      upsertNode({
        nodeId: itemId,
        kind: 'council_item',
        label: agendaText.split('\n')[0]!.replace(/^[▣○·-]\s*/, '').slice(0, 110),
        caseId: refersToPrincipal ? 'case:원청교섭' : null,
        summary: outcomeText.slice(0, 240),
        props: {
          meetingDate,
          quarter,
          section,
          seq,
          agenda: agendaText,
          reason,
          department: dept,
          outcome: outcomeText,
          note,
          resolutionStatus,
          refersToPrincipal,
          docId: fm.id,
        },
        origin: 'structured_table',
        updatedAt: nowIso,
      });
      addEdge({ srcId: itemId, predicate: 'SUPPORTED_BY', dstId: fm.id, origin: 'structured_table' });

      if (refersToPrincipal) {
        addEdge({
          srcId: itemId,
          predicate: 'REFERS_TO_PRINCIPAL',
          dstId: 'actor:principal:우정사업본부',
          polarity: 'supporting',
          origin: 'structured_table',
          evidenceQuote: outcomeText.slice(0, 180),
        });
        addEdge({
          srcId: itemId,
          predicate: 'ADDRESSES_CASE',
          dstId: 'case:원청교섭',
          polarity: 'supporting',
          origin: 'structured_table',
        });
      }
      for (const spec of DEFAULT_CASES) {
        if (spec.id === 'case:원청교섭' && refersToPrincipal) continue;
        if (spec.keywords.some((kw) => kw.length >= 2 && fullProbe.includes(kw))) {
          addEdge({
            srcId: itemId,
            predicate: 'ADDRESSES_CASE',
            dstId: spec.id,
            origin: 'regex_mention',
          });
        }
      }
    }
  }
}

function parseRebuttalTables(
  doc: VaultDocRecord,
  primaryCaseId: string | null,
  upsertNode: (n: KgNode) => void,
  addEdge: (e: {
    srcId: string;
    predicate: KgEdgeKind;
    dstId: string;
    polarity?: ArgumentPolarity;
    origin: EpistemicOrigin;
    evidenceQuote?: string;
  }) => void,
  nowIso: string,
): void {
  const lines = doc.body.split(/\r?\n/);
  for (let i = 0; i < lines.length - 2; i += 1) {
    const line = lines[i]!;
    if (!line.trim().startsWith('|')) continue;
    if (!isMarkdownSeparatorRow(lines[i + 1]!)) continue;

    const headers = parseMarkdownTableCells(line);
    const claimCol = headers.findIndex((h) => h.includes('주장'));
    const rebutCol = headers.findIndex((h) => h.includes('반박'));
    if (claimCol < 0 || rebutCol < 0) continue;
    const srcCol = headers.findIndex((h) => h.includes('자료') || h.includes('호증') || h.includes('근거'));

    for (let r = i + 2; r < lines.length; r += 1) {
      const rowLine = lines[r]!;
      if (!rowLine.trim().startsWith('|')) {
        i = r - 1;
        break;
      }
      const cells = parseMarkdownTableCells(rowLine);
      const claimText = stripHtmlBr(cells[claimCol] ?? '');
      const rebutText = stripHtmlBr(cells[rebutCol] ?? '');
      const refText = srcCol >= 0 ? stripHtmlBr(cells[srcCol] ?? '') : '';
      if (!claimText || !rebutText) continue;

      const idx = r - i - 1;
      const empId = `claim:${doc.frontmatter.id}:emp:${idx}`;
      const uniId = `claim:${doc.frontmatter.id}:rebut:${idx}`;
      const keyFigures = extractKeyFigures(rebutText);

      upsertNode({
        nodeId: empId,
        kind: 'claim',
        label: `[상대 주장] ${claimText.slice(0, 80)}`,
        caseId: primaryCaseId,
        summary: claimText.slice(0, 300),
        props: {
          stance: 'employer_claim',
          sourceRef: refText,
          docId: doc.frontmatter.id,
        },
        origin: 'structured_table',
        updatedAt: nowIso,
      });
      upsertNode({
        nodeId: uniId,
        kind: 'claim',
        label: `[노조 반박] ${rebutText.split('\n')[0]!.slice(0, 80)}`,
        caseId: primaryCaseId,
        summary: rebutText.slice(0, 400),
        props: {
          stance: 'union_rebuttal',
          keyFigures,
          sourceRef: refText,
          docId: doc.frontmatter.id,
        },
        origin: 'structured_table',
        updatedAt: nowIso,
      });
      addEdge({
        srcId: uniId,
        predicate: 'REBUTS',
        dstId: empId,
        polarity: 'rebutting',
        origin: 'structured_table',
        evidenceQuote: rebutText.slice(0, 220),
      });
      addEdge({ srcId: uniId, predicate: 'SUPPORTED_BY', dstId: doc.frontmatter.id, origin: 'structured_table' });
      if (primaryCaseId) {
        addEdge({ srcId: empId, predicate: 'BELONGS_TO_CASE', dstId: primaryCaseId, origin: 'structured_table' });
        addEdge({ srcId: uniId, predicate: 'BELONGS_TO_CASE', dstId: primaryCaseId, origin: 'structured_table' });
      }
      // Link referenced exhibits inside refText
      EXHIBIT_RE.lastIndex = 0;
      for (const em of refText.matchAll(EXHIBIT_RE)) {
        const exId = `ev:${doc.frontmatter.sourceFolder}:${em[1]}-제${em[2]}호증`;
        addEdge({
          srcId: empId,
          predicate: 'CONTRADICTED_BY',
          dstId: exId,
          polarity: 'rebutting',
          origin: 'structured_table',
        });
        addEdge({
          srcId: uniId,
          predicate: 'SUPPORTED_BY',
          dstId: exId,
          polarity: 'supporting',
          origin: 'structured_table',
        });
      }
    }
  }
}

function parseDemandAgendas(
  doc: VaultDocRecord,
  primaryCaseId: string | null,
  upsertNode: (n: KgNode) => void,
  addEdge: (e: {
    srcId: string;
    predicate: KgEdgeKind;
    dstId: string;
    polarity?: ArgumentPolarity;
    origin: EpistemicOrigin;
    evidenceQuote?: string;
  }) => void,
  nowIso: string,
): void {
  const yearMatch = doc.frontmatter.title.match(/(202\d)년도?/);
  const targetYear = yearMatch?.[1] ?? '2027';
  const lines = doc.body.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const m = lines[i]!.match(/^#{2,5}\s*\[안건\s*(\d+-\d+)\]\s*(.+)$/);
    if (!m) continue;
    const code = m[1]!;
    const title = m[2]!.trim();
    const block: string[] = [];
    for (let j = i + 1; j < lines.length; j += 1) {
      if (/^#{2,5}\s*\[안건\s*\d+-\d+\]/.test(lines[j]!) || /^###\s+\d+\./.test(lines[j]!)) break;
      block.push(lines[j]!);
    }
    const bodyText = block.join('\n').trim();
    const agendaId = `agenda:${targetYear}:${code}`;
    const priorityTier = code.startsWith('1-') ? '1순위' : code.startsWith('2-') ? '2순위' : '3순위';

    upsertNode({
      nodeId: agendaId,
      kind: 'agenda',
      label: `[${priorityTier} · 안건 ${code}] ${title}`,
      caseId: primaryCaseId,
      summary: bodyText.replace(/\s+/g, ' ').slice(0, 320),
      props: {
        code,
        priorityTier,
        targetYear,
        docId: doc.frontmatter.id,
        excerpt: bodyText.slice(0, 1200),
      },
      origin: 'structured_table',
      updatedAt: nowIso,
    });
    addEdge({ srcId: agendaId, predicate: 'SUPPORTED_BY', dstId: doc.frontmatter.id, origin: 'structured_table' });
    if (primaryCaseId) {
      addEdge({ srcId: primaryCaseId, predicate: 'DERIVES_AGENDA', dstId: agendaId, origin: 'structured_table' });
    }
    // Cross-link to underlying rulings/cases
    for (const precNo of extractCaseNumbers(bodyText)) {
      addEdge({
        srcId: canonicalPrecedentId(precNo),
        predicate: 'DERIVES_AGENDA',
        dstId: agendaId,
        polarity: 'binding_ruling',
        origin: 'structured_table',
      });
    }
    for (const spec of DEFAULT_CASES) {
      if (spec.id === primaryCaseId) continue;
      if (spec.keywords.some((kw) => kw.length >= 2 && `${title}\n${bodyText}`.includes(kw))) {
        addEdge({
          srcId: spec.id,
          predicate: 'DERIVES_AGENDA',
          dstId: agendaId,
          origin: 'regex_mention',
        });
      }
    }
  }
}
