import { parseYamlFrontmatter } from './frontmatter.js';

export interface BylawsMeta {
  title: string;
  enactedOn: string;
  amendedOn: string;
  summary: string;
  historyItems: string[];
}

export interface BylawSubItem {
  marker: string;
  text: string;
}

export interface BylawItem {
  num: string;
  leadBold?: string;
  text: string;
  editorialNote?: string;
  subItems: BylawSubItem[];
}

export interface BylawParagraph {
  marker?: string;
  leadBold?: string;
  text: string;
  editorialNote?: string;
  items: BylawItem[];
}

export interface BylawArticle {
  id: string;
  num: number;
  label: string;
  title: string;
  chapterId: string;
  chapterNumber: number;
  chapterTitle: string;
  sectionId?: string;
  sectionTitle?: string;
  topicGroup: string;
  paragraphs: BylawParagraph[];
  editorialNotes: string[];
  plainText: string;
}

export interface BylawSection {
  id: string;
  heading: string;
  articles: BylawArticle[];
}

export interface BylawChapter {
  id: string;
  number: number;
  label: string;
  title: string;
  fullHeading: string;
  topicGroup: string;
  leadArticles: BylawArticle[];
  sections: BylawSection[];
}

export interface BylawAttachment {
  id: string;
  label: string;
  text: string;
}

export interface BylawsDocument {
  meta: BylawsMeta;
  preamble: string;
  chapters: BylawChapter[];
  addenda: {
    id: string;
    heading: string;
    articles: BylawArticle[];
    attachments: BylawAttachment[];
  };
  allArticles: BylawArticle[];
  articleById: Map<string, BylawArticle>;
}

export const BYLAW_TOPIC_GROUPS = [
  { key: 'all', label: '전체' },
  { key: 'general-org', label: '총칙·조직' },
  { key: 'rights-dues', label: '권리·조합비' },
  { key: 'organs-meetings', label: '기관·회의' },
  { key: 'officers-depts', label: '임원·부서' },
  { key: 'finance', label: '회계' },
  { key: 'dispute-bargaining', label: '쟁의·교섭' },
  { key: 'discipline-dissolution', label: '징계·탄핵·해산' },
  { key: 'addenda', label: '부칙·별첨' },
] as const;

export type LawDiagnosisSeverity = 'risk' | 'recommend' | 'caution' | 'aligned';

export type LawComparisonTopic =
  | 'organization'
  | 'governance'
  | 'officers'
  | 'finance'
  | 'bargaining-dispute'
  | 'discipline-dissolution';

export type LawReferenceKind = 'statute' | 'decree' | 'precedent' | 'interpretation';

export interface BylawRefLink {
  id: string;
  label: string;
}

export interface BylawsLawMeta {
  title: string;
  subtitle: string;
  bylawsEnactedOn: string;
  bylawsAmendedOn: string;
  lawName: string;
  lawEffectiveOn: string;
  lawMst: string;
  decreeName: string;
  decreeEffectiveOn: string;
  decreeMst: string;
  verifiedOn: string;
  disclaimer: string;
}

export interface AmendmentHighlightItem {
  id: string;
  badge: string;
  title: string;
  bylawRefs: BylawRefLink[];
  lawChange: string;
  unionImpact: string;
}

export interface MandatoryArt11Item {
  no: number;
  lawItem: string;
  bylawRefs: BylawRefLink[];
  status: LawDiagnosisSeverity;
  note: string;
}

export interface LawReferenceEntry {
  kind: LawReferenceKind;
  citation: string;
  excerpt: string;
}

export interface BylawsLawComparison {
  id: string;
  topic: LawComparisonTopic;
  severity: LawDiagnosisSeverity;
  title: string;
  bylawRefs: BylawRefLink[];
  lawRefs: string[];
  bylawSummary: string;
  lawSummary: string;
  analysis: string;
  references: LawReferenceEntry[];
  revisionDiffId?: string;
  revisionArtId?: string;
}

export interface TftChecklistItem {
  priority: string;
  severity: LawDiagnosisSeverity;
  targetRef: BylawRefLink;
  issue: string;
  basis: string;
  currentDraft: string;
  proposedDraft: string;
  revisionDiffId?: string;
  revisionArtId?: string;
}

export interface ChapterMappingItem {
  chapterId: string;
  chapterLabel: string;
  lawArticles: string;
  severity: LawDiagnosisSeverity;
  summary: string;
}

export interface BylawsLawDocument {
  meta: BylawsLawMeta;
  amendment2026Highlights: AmendmentHighlightItem[];
  mandatoryItems: MandatoryArt11Item[];
  comparisons: BylawsLawComparison[];
  tftChecklist: TftChecklistItem[];
  chapterMapping: ChapterMappingItem[];
}

export type BylawsRevisionChangeType =
  | 'substantive'
  | 'renumbered'
  | 'wording'
  | 'unchanged';

export type BylawsDeliberationStatus =
  | 'pending'
  | 'scheduled'
  | 'discussing'
  | 'confirmed_revision'
  | 'confirmed_current';

export type BylawsTargetWave = 'unassigned' | 'wave-1' | 'wave-2';

export type BylawsTftPriority = 'P1' | 'P2' | 'P3' | null;

export interface BylawsArticleMeetingLog {
  meetingId: string;
  date: string;
  meetingTitle: string;
  speakerRole: string;
  summary: string;
  decision: string;
  updatedLines?: string[];
  archiveDocId?: string | null;
}

export interface BylawsArticleDeliberation {
  status: BylawsDeliberationStatus;
  targetWave: BylawsTargetWave;
  tftPriority: BylawsTftPriority;
  workingLines: string[] | null;
  meetingLogs: BylawsArticleMeetingLog[];
  updatedOn: string | null;
}

export interface BylawsRevisionMeta {
  title: string;
  subtitle: string;
  enactedOn: string;
  lastAmendedOn: string;
  draftDate: string;
  lawRefNote: string;
  auditedNote: string;
  changeLabels: Record<BylawsRevisionChangeType, string>;
  deliberationStatusLabels?: Record<BylawsDeliberationStatus, string>;
  targetWaveLabels?: Record<BylawsTargetWave, string>;
}

export interface BylawsRevisionPreamble {
  id: string;
  label: string;
  changeType: BylawsRevisionChangeType;
  reason: string;
  currentText: string;
  revisedText: string;
  currentArtId: string | null;
  lawCmpId: string | null;
  deliberation?: BylawsArticleDeliberation;
}

export interface BylawsRevisionArticle {
  id: string;
  currentRef: string;
  revisedRef: string;
  changeType: BylawsRevisionChangeType;
  reason: string;
  currentLines: string[];
  revisedLines: string[];
  currentArtId: string | null;
  lawCmpId: string | null;
  deliberation?: BylawsArticleDeliberation;
}

export interface BylawsRevisionSection {
  id: string;
  heading: string;
  currentHeading?: string;
  articles: BylawsRevisionArticle[];
}

export interface BylawsRevisionChapter {
  id: string;
  number: number;
  heading: string;
  currentHeading?: string;
  articles?: BylawsRevisionArticle[];
  sections?: BylawsRevisionSection[];
}

export interface BylawsRevisionAttachment {
  id: string;
  currentRef: string;
  revisedRef: string;
  changeType: BylawsRevisionChangeType;
  reason: string;
  currentText: string;
  revisedText: string;
  currentArtId: string | null;
  lawCmpId: string | null;
  deliberation?: BylawsArticleDeliberation;
}

export interface BylawsRevisionAddenda {
  id: string;
  heading: string;
  articles: BylawsRevisionArticle[];
  attachments: BylawsRevisionAttachment[];
}

export interface BylawsRevisionDocument {
  meta: BylawsRevisionMeta;
  preamble: BylawsRevisionPreamble;
  chapters: BylawsRevisionChapter[];
  addenda: BylawsRevisionAddenda;
}

export interface BylawsSuiteData {
  bylaws: BylawsDocument | null;
  bylawsRaw: string | null;
  bylawsLaw: BylawsLawDocument | null;
  bylawsLawRaw: string | null;
  bylawsRevision: BylawsRevisionDocument | null;
  bylawsRevisionRaw: string | null;
}

function chapterTopicGroup(chNum: number): string {
  if (chNum <= 2) return 'general-org';
  if (chNum === 3) return 'rights-dues';
  if (chNum <= 5) return 'organs-meetings';
  if (chNum <= 7) return 'officers-depts';
  if (chNum === 8) return 'finance';
  if (chNum <= 10) return 'dispute-bargaining';
  return 'discipline-dissolution';
}

function extractEditorialNote(raw: string): { clean: string; note?: string } {
  const m = raw.match(/\s*\*\((※[^)]+)\)\*\s*$/);
  if (!m) return { clean: raw.trim() };
  return {
    clean: raw.slice(0, m.index).trim(),
    note: m[1]!.trim(),
  };
}

function extractLeadBold(raw: string): { leadBold?: string; text: string } {
  const m = raw.match(/^\*\*([^*]+)\*\*\s*(?:[:：]\s*)?(.*)$/);
  if (!m) return { text: raw.trim() };
  return {
    leadBold: m[1]!.trim(),
    text: m[2]!.trim(),
  };
}

function stripInlineMarkdown(raw: string): string {
  return raw
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .trim();
}

function parseFrontmatter(source: string): {
  data: Record<string, unknown>;
  body: string;
} {
  const { frontmatter, body } = parseYamlFrontmatter<Record<string, unknown>>(source, {
    required: false,
    sourceLabel: 'bylaws.md',
  });
  return { data: frontmatter, body };
}

export function parseBylawsMarkdown(source: string): BylawsDocument {
  const { data, body } = parseFrontmatter(source);
  const lines = body.split(/\r?\n/);

  const historyItems: string[] = [];
  const preambleLines: string[] = [];
  const chapters: BylawChapter[] = [];
  const addendaArticles: BylawArticle[] = [];
  const attachments: BylawAttachment[] = [];

  type Mode = 'header' | 'preamble' | 'chapter' | 'addenda';
  let mode: Mode = 'header';
  let currentChapter: BylawChapter | undefined;
  let currentSection: BylawSection | undefined;
  let currentArticle: BylawArticle | undefined;
  let currentParagraph: BylawParagraph | undefined;
  let currentItem: BylawItem | undefined;

  const usedArticleIds = new Set<string>();

  const allocateArticleId = (prefix: string, num: number): string => {
    const base = `${prefix}-${num}`;
    if (!usedArticleIds.has(base)) {
      usedArticleIds.add(base);
      return base;
    }
    let suffix = 2;
    while (usedArticleIds.has(`${base}-${suffix}`)) {
      suffix += 1;
    }
    const id = `${base}-${suffix}`;
    usedArticleIds.add(id);
    return id;
  };

  const finalizeArticle = (art: BylawArticle | undefined): void => {
    if (!art) return;
    const chunks: string[] = [art.label, art.title, art.chapterTitle];
    if (art.sectionTitle) chunks.push(art.sectionTitle);
    for (const p of art.paragraphs) {
      if (p.marker) chunks.push(p.marker);
      if (p.leadBold) chunks.push(p.leadBold);
      if (p.text) chunks.push(p.text);
      for (const it of p.items) {
        chunks.push(it.num);
        if (it.leadBold) chunks.push(it.leadBold);
        if (it.text) chunks.push(it.text);
        for (const sub of it.subItems) {
          chunks.push(sub.marker, sub.text);
        }
      }
    }
    art.plainText = chunks.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed === '---') {
      continue;
    }

    if (mode === 'header' && /^#\s+/.test(trimmed)) {
      continue;
    }

    if (mode === 'header' && /^\*\s+/.test(trimmed)) {
      historyItems.push(stripInlineMarkdown(trimmed.replace(/^\*\s+/, '')));
      continue;
    }

    const h2 = trimmed.match(/^##\s+(.+)$/);
    if (h2) {
      finalizeArticle(currentArticle);
      currentArticle = undefined;
      currentParagraph = undefined;
      currentItem = undefined;
      currentSection = undefined;

      const headingText = h2[1]!.trim();
      const compact = headingText.replace(/\s+/g, '');
      if (compact === '전문') {
        mode = 'preamble';
        continue;
      }
      if (compact === '부칙') {
        mode = 'addenda';
        currentChapter = undefined;
        continue;
      }

      const chMatch = headingText.match(/^제(\d+)장\s+(.+)$/);
      if (chMatch) {
        mode = 'chapter';
        const chNum = Number(chMatch[1]);
        const chTitle = chMatch[2]!.trim();
        const ch: BylawChapter = {
          id: `ch-${chNum}`,
          number: chNum,
          label: `제${chNum}장`,
          title: chTitle,
          fullHeading: `제${chNum}장 ${chTitle}`,
          topicGroup: chapterTopicGroup(chNum),
          leadArticles: [],
          sections: [],
        };
        chapters.push(ch);
        currentChapter = ch;
        continue;
      }
    }

    if (mode === 'preamble') {
      preambleLines.push(trimmed);
      continue;
    }

    const h3 = trimmed.match(/^###\s+(.+)$/);
    if (h3 && mode === 'chapter' && currentChapter) {
      finalizeArticle(currentArticle);
      currentArticle = undefined;
      currentParagraph = undefined;
      currentItem = undefined;
      const secHeading = h3[1]!.trim();
      const secNumMatch = secHeading.match(/^제(\d+)절/);
      const secIndex = secNumMatch
        ? Number(secNumMatch[1])
        : currentChapter.sections.length + 1;
      const sec: BylawSection = {
        id: `${currentChapter.id}-sec-${secIndex}`,
        heading: secHeading,
        articles: [],
      };
      currentChapter.sections.push(sec);
      currentSection = sec;
      continue;
    }

    if (mode === 'addenda') {
      const attMatch = trimmed.match(/^\*\s+\*\*(별첨\d+\.?)\*\*\s*(.+)$/);
      if (attMatch) {
        finalizeArticle(currentArticle);
        currentArticle = undefined;
        currentParagraph = undefined;
        currentItem = undefined;
        attachments.push({
          id: `attachment-${attachments.length + 1}`,
          label: attMatch[1]!.replace(/\.$/, ''),
          text: stripInlineMarkdown(attMatch[2]!),
        });
        continue;
      }
    }

    const artMatch = trimmed.match(/^\*\*제(\d+)조\(([^)]+)\)\*\*\s*(.*)$/);
    if (artMatch && (mode === 'chapter' || mode === 'addenda')) {
      finalizeArticle(currentArticle);
      currentParagraph = undefined;
      currentItem = undefined;

      const artNum = Number(artMatch[1]);
      const artTitle = artMatch[2]!.trim();
      const restRaw = artMatch[3]!.trim();
      const isAddendum = mode === 'addenda';
      const id = allocateArticleId(isAddendum ? 'addendum' : 'art', artNum);

      const art: BylawArticle = {
        id,
        num: artNum,
        label: `제${artNum}조`,
        title: artTitle,
        chapterId: isAddendum ? 'addenda' : currentChapter!.id,
        chapterNumber: isAddendum ? 99 : currentChapter!.number,
        chapterTitle: isAddendum ? '부칙' : currentChapter!.fullHeading,
        sectionId: currentSection?.id,
        sectionTitle: currentSection?.heading,
        topicGroup: isAddendum ? 'addenda' : currentChapter!.topicGroup,
        paragraphs: [],
        editorialNotes: [],
        plainText: '',
      };

      if (restRaw) {
        const { clean, note } = extractEditorialNote(restRaw);
        const { leadBold, text } = extractLeadBold(clean);
        const para: BylawParagraph = {
          leadBold,
          text,
          editorialNote: note,
          items: [],
        };
        art.paragraphs.push(para);
        if (note) art.editorialNotes.push(note);
        currentParagraph = para;
      }

      if (isAddendum) {
        addendaArticles.push(art);
      } else if (currentSection) {
        currentSection.articles.push(art);
      } else if (currentChapter) {
        currentChapter.leadArticles.push(art);
      }
      currentArticle = art;
      continue;
    }

    if (!currentArticle) continue;

    const circledMatch = trimmed.match(/^([①②③④⑤⑥⑦⑧⑨⑩])\s*(.+)$/);
    if (circledMatch) {
      const marker = circledMatch[1]!;
      const { clean, note } = extractEditorialNote(circledMatch[2]!);
      const { leadBold, text } = extractLeadBold(clean);
      const para: BylawParagraph = {
        marker,
        leadBold,
        text,
        editorialNote: note,
        items: [],
      };
      currentArticle.paragraphs.push(para);
      if (note) currentArticle.editorialNotes.push(note);
      currentParagraph = para;
      currentItem = undefined;
      continue;
    }

    const subItemMatch = trimmed.match(/^\*\s+([가-힣]\))\s*(.+)$/);
    if (subItemMatch && currentItem) {
      currentItem.subItems.push({
        marker: subItemMatch[1]!,
        text: stripInlineMarkdown(subItemMatch[2]!),
      });
      continue;
    }

    const itemMatch = trimmed.match(/^(\d+)\.\s+(.+)$/);
    if (itemMatch) {
      const { clean, note } = extractEditorialNote(itemMatch[2]!);
      const { leadBold, text } = extractLeadBold(clean);
      if (!currentParagraph) {
        currentParagraph = { text: '', items: [] };
        currentArticle.paragraphs.push(currentParagraph);
      }
      const item: BylawItem = {
        num: `${itemMatch[1]!}.`,
        leadBold,
        text,
        editorialNote: note,
        subItems: [],
      };
      currentParagraph.items.push(item);
      if (note) currentArticle.editorialNotes.push(note);
      currentItem = item;
      continue;
    }

    const { clean, note } = extractEditorialNote(trimmed);
    const { leadBold, text } = extractLeadBold(clean);
    const para: BylawParagraph = {
      leadBold,
      text,
      editorialNote: note,
      items: [],
    };
    currentArticle.paragraphs.push(para);
    if (note) currentArticle.editorialNotes.push(note);
    currentParagraph = para;
    currentItem = undefined;
  }

  finalizeArticle(currentArticle);

  const allArticles: BylawArticle[] = [];
  const articleById = new Map<string, BylawArticle>();
  for (const ch of chapters) {
    for (const a of ch.leadArticles) {
      allArticles.push(a);
      articleById.set(a.id, a);
    }
    for (const s of ch.sections) {
      for (const a of s.articles) {
        allArticles.push(a);
        articleById.set(a.id, a);
      }
    }
  }
  for (const a of addendaArticles) {
    allArticles.push(a);
    articleById.set(a.id, a);
  }

  return {
    meta: {
      title: String(data.title ?? '우체국물류지원단 물류노동조합 규약'),
      enactedOn: String(data.enactedOn ?? '2020-02-20'),
      amendedOn: String(data.amendedOn ?? '2025-12-05'),
      summary: String(
        data.summary ??
          '우체국물류지원단 물류노동조합의 조직, 권리·의무, 기관과 회의, 임원·부서, 회계, 쟁의, 단체교섭 및 규율 통제에 관한 기본 규약입니다.',
      ),
      historyItems,
    },
    preamble: preambleLines.join(' ').trim(),
    chapters,
    addenda: {
      id: 'addenda',
      heading: '부칙',
      articles: addendaArticles,
      attachments,
    },
    allArticles,
    articleById,
  };
}
