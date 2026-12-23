/**
 * Pure domain extractors shared across the Decision CQRS write (distill) and read (projector) sides.
 * Zero external I/O dependencies (ADR-0001 / ADR-0004).
 */
import {
  DEFAULT_CASES,
  canonicalNormId,
  isIsoDate,
  normalizeArticleRef,
  normalizeKoreanLawName,
  resolveAllCaseSpecs,
  type ArgumentPolarity,
  type DateCandidate,
  type DatePrecision,
  type DocRole,
  type ResolvedCaseSpec,
  type VaultDocRecord,
  type WorkDocFrontmatter,
} from './decision-ontology.js';

export const CASE_FOLDER_NAMES = new Set(DEFAULT_CASES.map((c) => c.slug));
export const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.svg', '.gif']);

export function stableSlug(value: string): string {
  return String(value ?? '')
    .normalize('NFC')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._]+|[._]+$/g, '')
    .slice(0, 120) || 'untitled';
}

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

export const WON_CASES_RE = /(?:중앙\s*2026\s*차별\s*20|2026\s*다\s*202306|2024\s*나\s*226635)/;
export const DISTINGUISH_CASES_RE = /(?:서울\s*2026\s*교섭\s*152|충남\s*2026\s*단위\s*23)/;

const CASE_NUMBER_RE =
  /(?:중앙|서울|충남|경기|부산|인천|전남|전북|경남|경북|강원|충북|제주)?\s*(?:19|20)\d{2}\s*(?:차별|교섭|단위|부노|부해|조정|다|나|가합|가단|구합|구단|두|누)\s*\d+/g;

export const EXHIBIT_RE = /(노|사|갑|을)\s*제?\s*(\d+(?:-\d+)?)\s*호증/g;

const NORM_CITATION_RE =
  /(?:「)?(노동조합\s*및\s*노동관계\s*조정법\s*시행령|노동조합법\s*시행령|노조법\s*시행령|노동조합\s*및\s*노동관계\s*조정법|노동조합법|노조법|근로기준법\s*시행령|근기법\s*시행령|근로기준법|근기법|산업안전보건법\s*시행령|산안법\s*시행령|산업안전보건법|산안법|기간제\s*및\s*단시간근로자\s*보호\s*등에\s*관한\s*법률|기간제법|근로자참여\s*및\s*협력증진에\s*관한\s*법률|근로자참여법|근참법|우정사업\s*운영에\s*관한\s*특례법\s*시행령|우정사업\s*운영에\s*관한\s*특례법|우정사업특례법|근로자퇴직급여\s*보장법|퇴직급여\s*보장법|단체협약|단협|취업규칙|임금협약|임금협정서|조합\s*규약|규약)(?:」)?\s*(제\s*\d+\s*조(?:\s*의\s*\d+)?(?:\s*제\s*\d+\s*항)?)?/g;

export const PRINCIPAL_REF_RE = /우정사업본부|우본|공생협의체|시설관리단|시설지원단|유관기관/;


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
  effectiveOn: string | null;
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
  const rawYear =
    docSlug.match(/\(?(20\d{2})년\)?/)?.[1] ??
    (shortTitleYear ? `20${shortTitleYear}` : null) ??
    fm.title.match(/(20\d{2})년/)?.[1] ??
    fm.issuedOn?.slice(0, 4) ??
    '';
  const year = /^20\d{2}$/.test(rawYear) ? rawYear : '연도미상';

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
  let docEffectiveOn: string | null = null;
  const docEffectiveExcludedArticles = new Set<string>();
  const articleEffectiveOn = new Map<string, string>();

  for (let idx = 0; idx < clauses.length; idx += 1) {
    const cl = clauses[idx]!;
    const cleanHeading = (cl.heading ?? '').replace(/\s+/g, '');
    const textWithoutLeadNum = cl.text.replace(ARTICLE_HEAD_RE, '').replace(/^\d+\.\s*/, '').trim();
    const isMetaTitle = Boolean(cl.heading && META_CLAUSE_TITLE_RE.test(cl.heading.trim()));
    const isScopeTitle = Boolean(cl.heading && SCOPE_CLAUSE_TITLE_RE.test(cl.heading.trim()));
    const isMetaLead = /^(?:본\s*합의서|본\s*협정서|위\s*합의|본\s*합의|이\s*합의서).*(?:적용한다|시행한다|소급)/.test(
      textWithoutLeadNum,
    );

    if (isMetaTitle || isMetaLead) {
      metaClauseIndices.add(idx);
      const eff = extractEffectiveOnFromClause(textWithoutLeadNum);
      if (eff.effectiveOn) {
        if (eff.targetArticles.length > 0 && eff.excludedArticles.length === 0) {
          for (const art of eff.targetArticles) {
            articleEffectiveOn.set(art, eff.effectiveOn);
          }
        } else if (!docEffectiveOn) {
          docEffectiveOn = eff.effectiveOn;
          for (const exArt of eff.excludedArticles) {
            docEffectiveExcludedArticles.add(exArt);
          }
        }
      }
    }
    if (!isScopeTitle && !(isMetaLead && /적용한다/.test(textWithoutLeadNum))) continue;

    const { matched } = matchClauseGroups(textWithoutLeadNum);
    const primaryMatched = matched.filter((g) => g !== '단시간');
    if (primaryMatched.length === 0 && !cleanHeading.includes('적용범위') && !cleanHeading.includes('적용대상')) {
      continue;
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
  }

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
    effectiveOn: string | null;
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
        let clauseEff: string | null = extractEffectiveOnFromClause(cl.text).effectiveOn;
        if (!clauseEff && cl.articleNo) {
          clauseEff = articleEffectiveOn.get(cl.articleNo) ?? null;
        }
        if (
          !clauseEff &&
          docEffectiveOn &&
          (!cl.articleNo || !docEffectiveExcludedArticles.has(cl.articleNo))
        ) {
          clauseEff = docEffectiveOn;
        }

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
            effectiveOn: clauseEff,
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
          if (!existing.effectiveOn && clauseEff) {
            existing.effectiveOn = clauseEff;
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
      effectiveOn: entry.effectiveOn,
      tier,
    };
  });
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

export function extractDateWithCandidates(
  fileName: string,
  body: string,
  rawMtimeIso?: string | null,
): { issuedOn: string | null; datePrecision: DatePrecision; candidates: DateCandidate[] } {
  const primary = extractDateFromTextOrName(fileName, body);
  const candidates: DateCandidate[] = [];
  const seen = new Set<string>();
  const pushCandidate = (cand: DateCandidate): void => {
    const key = `${cand.source}|${cand.precision}|${cand.date}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push(cand);
  };

  const toIso = (y: string, m: string, d: string): string | null => {
    const iso = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
    return isIsoDate(iso) ? iso : null;
  };

  const name = fileName.normalize('NFC');
  for (const m of name.matchAll(/((?:19|20)\d{2})[-.\s](\d{1,2})[-.\s](\d{1,2})/g)) {
    const iso = toIso(m[1]!, m[2]!, m[3]!);
    if (iso) {
      pushCandidate({ date: iso, precision: 'exact_day', source: 'filename', snippet: name.slice(0, 80) });
    }
  }
  const compactFn = name.match(/(?:^|[_\s(-])((?:19|20)\d{2})(\d{2})(\d{2})(?:$|[_\s.)-])/);
  if (compactFn) {
    const iso = toIso(compactFn[1]!, compactFn[2]!, compactFn[3]!);
    if (iso) {
      pushCandidate({ date: iso, precision: 'exact_day', source: 'filename', snippet: name.slice(0, 80) });
    }
  }
  const ymFn = name.match(/(?:^|[_\s])((?:19|20)\d{2})(0[1-9]|1[0-2])(?:$|[_\s.])/);
  if (ymFn) {
    pushCandidate({
      date: `${ymFn[1]}-${ymFn[2]}-01`,
      precision: 'month_only',
      source: 'filename',
      snippet: name.slice(0, 80),
    });
  }

  const lines = body.split(/\r?\n/);
  const fullDateRe = /((?:19|20)\d{2})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})\s*일?/;
  const ymDateRe = /((?:19|20)\d{2})\s*[.\-/년]\s*(0?[1-9]|1[0-2])\s*월/;
  lines.slice(0, 45).forEach((rawLine, idx) => {
    const line = rawLine.trim();
    if (!line || line.includes('<개정') || line.includes('[본조신설') || line.includes('<신설')) return;
    const source: DateCandidate['source'] =
      line.startsWith('|') || /(?:일자|시행일|체결일|발행일|작성일|선고일|결정일|date)/i.test(line)
        ? 'body_table'
        : 'body_heading';
    if (idx >= 25 && source === 'body_heading') return;
    const dm = line.match(fullDateRe);
    if (dm) {
      const iso = toIso(dm[1]!, dm[2]!, dm[3]!);
      if (iso) {
        pushCandidate({ date: iso, precision: 'exact_day', source, snippet: line.replace(/\s+/g, ' ').slice(0, 100) });
        return;
      }
    }
    const ymm = line.match(ymDateRe);
    if (ymm) {
      pushCandidate({
        date: `${ymm[1]}-${ymm[2]!.padStart(2, '0')}-01`,
        precision: 'month_only',
        source,
        snippet: line.replace(/\s+/g, ' ').slice(0, 100),
      });
    }
  });

  if (rawMtimeIso && /^\d{4}-\d{2}-\d{2}/.test(rawMtimeIso)) {
    const mDate = rawMtimeIso.slice(0, 10);
    if (isIsoDate(mDate)) {
      pushCandidate({
        date: mDate,
        precision: 'exact_day',
        source: 'raw_mtime_ref_only',
        snippet: '원본 파일 수정시각 (참고용 · 자동 적용 금지)',
      });
    }
  }

  return {
    issuedOn: primary.issuedOn,
    datePrecision: primary.datePrecision,
    candidates: candidates.slice(0, 12),
  };
}

export function extractEffectiveOnFromClause(text: string): {
  effectiveOn: string | null;
  excludedArticles: string[];
  targetArticles: string[];
} {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  const excludedArticles: string[] = [];
  const targetArticles: string[] = [];

  for (const em of clean.matchAll(/((?:제\d+조(?:의\d+)?(?:\s*,\s*|\s*및\s*)?)+)\s*(?:을|를)?\s*제외/g)) {
    for (const art of em[1]!.matchAll(/제\d+조(?:의\d+)?/g)) {
      if (!excludedArticles.includes(art[0])) excludedArticles.push(art[0]);
    }
  }
  const withoutExcluded = clean.replace(/((?:제\d+조(?:의\d+)?(?:\s*,\s*|\s*및\s*)?)+)\s*(?:을|를)?\s*제외(?:한|하고)?/g, '');
  if (/(?:적용한다|시행한다|시행일|효력)/.test(withoutExcluded)) {
    for (const tm of withoutExcluded.matchAll(/제\d+조(?:의\d+)?/g)) {
      if (!excludedArticles.includes(tm[0]) && !targetArticles.includes(tm[0])) {
        targetArticles.push(tm[0]);
      }
    }
  }

  const effPatterns = [
    /시행일?\s*[:：]?\s*((?:19|20)\d{2})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})/,
    /((?:19|20)\d{2})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})\s*\.?\s*일?\s*(?:자로\s*|부터\s*)?(?:적용|시행)/,
  ];
  let effectiveOn: string | null = null;
  for (const re of effPatterns) {
    const m = clean.match(re);
    if (m) {
      const candidate = `${m[1]}-${m[2]!.padStart(2, '0')}-${m[3]!.padStart(2, '0')}`;
      if (isIsoDate(candidate)) {
        effectiveOn = candidate;
        break;
      }
    }
  }

  return { effectiveOn, excludedArticles, targetArticles };
}

const TAKEAWAY_ROLES = new Set<DocRole>(['ruling', 'mediation', 'official_sent', 'official_received']);
const TAKEAWAY_ANCHOR_RE = /^(?:#{1,4}\s+)?\*{0,2}(?:\d+\.\s*)?(주문|조정\s*조항|요구\s*사항|요구\s*내용|회신\s*내용|회신|답변\s*내용|답변|결론)\*{0,2}\s*[:：]?\s*(.*)$/;

export function extractCoreKeyTakeaway(docRole: DocRole, body: string): string | null {
  if (!TAKEAWAY_ROLES.has(docRole)) return null;
  const lines = String(body ?? '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const trim = lines[i]!.trim();
    const m = trim.match(TAKEAWAY_ANCHOR_RE);
    if (!m) continue;
    const collected: string[] = [];
    const inlineRest = m[2]?.replace(/[*_`|>]/g, '').trim();
    if (inlineRest) collected.push(inlineRest);
    for (let j = i + 1; j < lines.length && collected.length < 3; j += 1) {
      const next = lines[j]!.trim();
      if (!next) {
        if (collected.length > 0) break;
        continue;
      }
      if (/^#{1,4}\s+/.test(next) || next === '---') break;
      const cleaned = next.replace(/^[-*]\s+/, '').replace(/[*_`|>]/g, '').replace(/\s+/g, ' ').trim();
      if (cleaned) collected.push(cleaned);
    }
    const joined = collected.join(' ').trim();
    if (joined.length >= 8) {
      return joined.length <= 280 ? joined : `${joined.slice(0, 277)}...`;
    }
  }
  return null;
}

export function classifyPrecedentPolarity(
  caseNo: string,
  caseSpecs?: ReadonlyArray<ResolvedCaseSpec>,
): ArgumentPolarity {
  const norm = String(caseNo ?? '').replace(/\s+/g, '');
  if (!norm) return 'supporting';
  const specs = caseSpecs ?? resolveAllCaseSpecs();
  for (const spec of specs) {
    if (spec.bindingCaseNumbers.some((cn) => cn.replace(/\s+/g, '') === norm)) {
      return 'binding_ruling';
    }
  }
  for (const spec of specs) {
    if (spec.distinguishCaseNumbers.some((cn) => cn.replace(/\s+/g, '') === norm)) {
      return 'distinguishing';
    }
  }
  return 'supporting';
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
  matchedSignals?: string[];
}

export function resolvePrimaryCaseId(
  fm: WorkDocFrontmatter,
  caseSlugs?: ReadonlySet<string>,
): string | null {
  const slugs = caseSlugs ?? CASE_FOLDER_NAMES;
  if (slugs.has(fm.sourceFolder)) {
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

export function inferLetterReplyLinks(
  docs: ReadonlyArray<VaultDocRecord>,
  caseSlugs?: ReadonlySet<string>,
): LetterReplyLink[] {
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
    primaryCaseId: resolvePrimaryCaseId(doc.frontmatter, caseSlugs),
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
  const pushLink = (
    recvDocId: string,
    sentDocId: string,
    evidenceQuote: string,
    matchedSignals: string[],
  ): void => {
    const k = `${recvDocId}|${sentDocId}`;
    if (seenEdge.has(k)) return;
    seenEdge.add(k);
    repliedSentIds.add(sentDocId);
    links.push({ recvDocId, sentDocId, evidenceQuote, matchedSignals });
  };

  for (const recv of recvDocs) {
    const recvDate = recv.frontmatter.issuedOn!;
    const recvParty = inferLetterCounterparty(recv);
    const recvPrimary = resolvePrimaryCaseId(recv.frontmatter, caseSlugs);
    const recvCases = new Set(recv.frontmatter.caseIds);
    const recvCitedDates = extractCitedIsoDates(recv.body.slice(0, 2000));
    const recvCitedNums = extractOfficialDocNumbers(recv.body.slice(0, 2000));
    const recvKeywords = extractTitleKeywords(recv.frontmatter.title);

    // Prevent commission hearing notices from accidentally closing employer/rep_union letters
    if (recvParty === 'commission' && !sentMeta.some((s) => s.party === 'commission')) {
      continue;
    }

    const candidates: Array<{
      sent: (typeof sentMeta)[number];
      score: number;
      days: number;
      citesDocNum: boolean;
      citesDate: boolean;
    }> = [];
    for (const s of sentMeta) {
      const days = Math.round(
        (Date.parse(`${recvDate}T00:00:00Z`) - Date.parse(`${s.date}T00:00:00Z`)) / 86400000,
      );
      if (days < 0 || days > 60) continue;
      if (recvParty !== 'unknown' && s.party !== 'unknown' && recvParty !== s.party) continue;

      const caseOverlap = [...recvCases].some((cid) => s.caseSet.has(cid));
      const citesDocNum = [...s.docNums].some((num) => recvCitedNums.has(num));
      const citesDate = recvCitedDates.has(s.date);
      // Beyond 30 days (31-60), require explicit document number or outbound date citation
      if (days > 30 && !citesDocNum && !citesDate) continue;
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
      // Prefer more recent outbound letters within window
      score += Math.max(0, 60 - days) * 0.1;

      candidates.push({ sent: s, score, days, citesDocNum, citesDate });
    }

    if (candidates.length === 0) continue;
    candidates.sort((a, b) => b.score - a.score || a.days - b.days || a.sent.id.localeCompare(b.sent.id, 'ko'));
    const top = candidates[0]!;
    const runnerUpScore = candidates[1] ? Number(candidates[1].score.toFixed(1)) : 0;
    const best = top.sent;
    const matchedSignals = [
      `citesDocNum=${top.citesDocNum}`,
      `citesDate=${top.citesDate}`,
      `party=${best.party}`,
      `days=${top.days}`,
      `score=${Number(top.score.toFixed(1))}`,
      `runnerUpScore=${runnerUpScore}`,
    ];
    pushLink(
      recv.frontmatter.id,
      best.id,
      `${best.date} 발신 → ${recvDate} 회신`,
      matchedSignals,
    );

    // Chain-resolve an earlier unanswered outbound letter explicitly referenced by a follow-up letter (2차/재요청)
    if (best.isFollowUp) {
      for (const earlier of sentMeta) {
        if (earlier.id === best.id || repliedSentIds.has(earlier.id)) continue;
        if (earlier.date > best.date) continue;
        const daysToRecv = Math.round(
          (Date.parse(`${recvDate}T00:00:00Z`) - Date.parse(`${earlier.date}T00:00:00Z`)) / 86400000,
        );
        if (daysToRecv < 0 || daysToRecv > 60) continue;
        if (best.party !== 'unknown' && earlier.party !== best.party) continue;
        if (best.primaryCaseId && earlier.primaryCaseId !== best.primaryCaseId) continue;
        if (!best.citedDates.has(earlier.date)) continue;
        pushLink(
          recv.frontmatter.id,
          earlier.id,
          `${earlier.date} 발신(선행) → ${best.date} 재요청·${recvDate} 회신`,
          [
            `citesDocNum=false`,
            `citesDate=true`,
            `party=${earlier.party}`,
            `days=${daysToRecv}`,
            `chainFollowUp=${best.id}`,
          ],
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
  caseSpecs?: ReadonlyArray<ResolvedCaseSpec>,
): string[] {
  const specs = caseSpecs ?? resolveAllCaseSpecs();
  const slugSet = new Set(specs.map((s) => s.slug));
  const out = new Set<string>();
  const primary = slugSet.has(sourceFolder) ? `case:${sourceFolder}` : null;
  if (primary) {
    out.add(primary);
  }
  const probe = `${title}\n${body}`;
  for (const c of specs) {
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


export function parseMarkdownTableCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((c) => c.trim());
}

export function isMarkdownSeparatorRow(line: string): boolean {
  const cells = parseMarkdownTableCells(line);
  return cells.length >= 2 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

export function stripHtmlBr(cell: string): string {
  return cell
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .replace(/\s+\n/g, '\n')
    .trim();
}

export function extractKeyFigures(text: string): string[] {
  const figures = new Set<string>();
  const re =
    /(?:\d{1,3}(?:,\d{3})*(?:\.\d+)?\s*(?:원|만\s*원|백만\s*원|억\s*원|명|일|시간|%|℃|개월|년))/g;
  for (const m of text.matchAll(re)) {
    const val = m[0].replace(/\s+/g, ' ').trim();
    if (figures.size < 8) figures.add(val);
  }
  return [...figures];
}

