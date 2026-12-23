/**
 * Pure domain types, canonicalizers, and validators for the Decision Support
 * Ontology & Knowledge Graph bounded context (Work -> work-md -> decision.db).
 * Zero external I/O dependencies (ADR-0001 / ADR-0004).
 */

export type KgNodeKind =
  | 'case'
  | 'document'
  | 'agenda'
  | 'council_item'
  | 'claim'
  | 'evidence'
  | 'norm'
  | 'precedent'
  | 'event'
  | 'action'
  | 'actor'
  | 'finance_tx';

export type KgEdgeKind =
  | 'BELONGS_TO_CASE'
  | 'ADDRESSES_CASE'
  | 'REBUTS'
  | 'SUPPORTED_BY'
  | 'CONTRADICTED_BY'
  | 'CITES_NORM'
  | 'CITES_PRECEDENT'
  | 'SUBMITTED_AS_EXHIBIT'
  | 'DEFINED_IN_DOC'
  | 'AMENDS_NORM'
  | 'ESTABLISHES_TERM'
  | 'REFERS_TO_PRINCIPAL'
  | 'REPLIES_TO'
  | 'DERIVES_AGENDA'
  | 'TRIGGERS_ACTION'
  | 'LINKED_PORTAL_DOC'
  | 'FUNDED_BY_TX'
  | 'INVOLVES_ACTOR'
  | 'SUPERSEDES'
  | 'CONFLICTS_WITH';

export type VisibilityTier = 'core' | 'supporting' | 'archive';

export type DateStatus = 'inferred' | 'confirmed' | 'confirmed_undated';

export type DateCandidateSource =
  | 'body_heading'
  | 'body_table'
  | 'filename'
  | 'raw_mtime_ref_only';

export interface DateCandidate {
  date: string;
  precision: 'exact_day' | 'month_only';
  source: DateCandidateSource;
  snippet: string;
}

export interface DerivationTrace {
  ruleId: string;
  origin: EpistemicOrigin;
  matchedSignals: string[];
  inputIds: string[];
  edgeId?: string;
  overrideState: 'auto' | 'manual' | 'suppressed' | 'ambiguous';
}

export interface SuppressedEdgeAuditEntry {
  edgeId: string;
  caseId: string;
  srcId: string;
  predicate: string;
  dstId: string;
  reason: string;
  status: 'suppressed' | 'stale';
}

export type ArgumentPolarity =
  | 'supporting'
  | 'binding_ruling'
  | 'distinguishing'
  | 'rebutting'
  | 'neutral';

export type EpistemicOrigin =
  | 'curated'
  | 'frontmatter'
  | 'structured_table'
  | 'header_meta'
  | 'portal_acl'
  | 'regex_mention';

export type NormTier =
  | 'statute'
  | 'enforcement_decree'
  | 'admin_guideline'
  | 'cba'
  | 'side_agreement'
  | 'wage_agreement'
  | 'work_rule'
  | 'union_bylaws';

export type DatePrecision = 'exact_day' | 'month_only' | 'undated';

export type DocRole =
  | 'brief'
  | 'opponent_brief'
  | 'exhibit'
  | 'official_sent'
  | 'official_received'
  | 'ruling'
  | 'mediation'
  | 'strategy'
  | 'demand_agenda'
  | 'cba'
  | 'side_agreement'
  | 'wage_agreement'
  | 'guideline'
  | 'council_minutes'
  | 'op_minutes'
  | 'statement'
  | 'poster'
  | 'reference';

export type ExtractMethod =
  | 'paired_md'
  | 'standalone_md'
  | 'pdfjs_reflow'
  | 'html_text'
  | 'hwp_prvtext'
  | 'stub_needs_summary'
  | 'google_shortcut';

export type ReviewStatus = 'auto' | 'curated';

export type BriefMode = 'negotiation' | 'letter' | 'hearing' | 'op_committee';

export type ActionStatus =
  | 'open'
  | 'waiting_reply'
  | 'in_progress'
  | 'completed'
  | 'overdue';

export type ActionClockKind =
  | 'reply_wait'
  | 'wage_limitation_3y'
  | 'fair_rep_3m'
  | 'schedule'
  | 'general';

export type CaseStatus =
  | 'active'
  | 'monitoring_compliance'
  | 'preparing'
  | 'closed';

export interface RawArtifactRef {
  path: string; // POSIX relative path under WORK_RAW_ROOT
  ext: string;
  sha256: string;
  sizeBytes: number;
  mtimeIso: string; // Used ONLY for ingest cache detection, never as issuedOn
  pages?: number;
  role: 'primary_text' | 'original' | 'companion_asset';
}

export interface WorkDocFrontmatter {
  id: string;
  title: string;
  vaultAxis: '사안' | '규범' | '협의-공통';
  sourceFolder: string;
  caseIds: string[];
  topicIds: string[];
  docRole: DocRole;
  normTier?: NormTier;
  exhibitNo?: string | null;
  submittedBy?: 'union' | 'employer' | 'principal_employer' | 'commission' | 'court' | null;
  sender?: string | null;
  receiver?: string | null;
  issuedOn: string | null;
  datePrecision: DatePrecision;
  dateStatus?: DateStatus;
  dateCandidates?: DateCandidate[];
  caseNumbers: string[];
  repliesTo: string[];
  citesNorms: string[];
  citesPrecedents: string[];
  amendsNorms?: string[];
  extractMethod: ExtractMethod;
  reviewStatus: ReviewStatus;
  summary: string;
  rawArtifacts: RawArtifactRef[];
  distilledAt: string;
}

export interface DecisionActionItem {
  actionId: string;
  title: string;
  status: ActionStatus;
  clockKind: ActionClockKind;
  dueDate: string | null;
  baseDate?: string | null;
  relatedDocId?: string | null;
  ownerRole?: string;
  note: string;
  updatedAt?: string;
}

export function buildActionNodeProps(action: DecisionActionItem): Record<string, unknown> {
  return {
    actionStatus: action.status,
    clockKind: action.clockKind,
    dueDate: action.dueDate,
    baseDate: action.baseDate ?? null,
    relatedDocId: action.relatedDocId ?? null,
    ownerRole: action.ownerRole ?? '',
    updatedAt: action.updatedAt ?? null,
  };
}

export interface ManualEdgeOverride {
  srcId: string;
  predicate: KgEdgeKind;
  dstId: string;
  polarity?: ArgumentPolarity;
  note?: string;
}

export interface CaseDossierFrontmatter {
  id: string;
  title: string;
  status: CaseStatus;
  forum: string;
  caseNumbers: string[];
  topicIds: string[];
  summary: string;
  openedOn: string | null;
  updatedOn: string;
  actions: DecisionActionItem[];
  suppressedEdgeIds: string[];
  manualLinks: ManualEdgeOverride[];
  keywords?: string[];
  bindingCaseNumbers?: string[];
  distinguishCaseNumbers?: string[];
  defaultAgendaYear?: string;
}

export interface VaultDocRecord {
  relPath: string; // POSIX relative path under WORK_MD_ROOT
  frontmatter: WorkDocFrontmatter;
  body: string;
}

export interface CaseDossierRecord {
  relPath: string; // POSIX relative path under WORK_MD_ROOT/_cases/
  frontmatter: CaseDossierFrontmatter;
  body: string;
}

export interface KgNode {
  nodeId: string;
  kind: KgNodeKind;
  label: string;
  caseId: string | null;
  summary: string;
  props: Record<string, unknown>;
  origin: EpistemicOrigin;
  updatedAt: string;
}

export interface KgEdge {
  edgeId: string;
  srcId: string;
  predicate: KgEdgeKind;
  dstId: string;
  polarity: ArgumentPolarity;
  weight: number;
  origin: EpistemicOrigin;
  chunkId: string | null;
  evidenceQuote: string;
  props: Record<string, unknown>;
}

export interface KgChunk {
  chunkId: string;
  docNodeId: string;
  relPath: string;
  pageNo: number | null;
  headingPath: string;
  content: string;
}

export interface IngestManifestEntry {
  rawPath: string;
  sha256: string;
  sizeBytes: number;
  mtimeIso: string;
  ext: string;
  canonicalDocId: string;
  vaultDocPath: string;
  extractMethod: ExtractMethod;
  needsReview: boolean;
  reason?: string;
}

export interface IngestManifest {
  generatedAt: string;
  rawFileCount: number;
  vaultDocCount: number;
  entries: IngestManifestEntry[];
}

export interface RawFileDescriptor {
  relPath: string; // POSIX relative path under WORK_RAW_ROOT
  ext: string; // lowercase with leading dot, e.g. '.pdf'
  sha256: string;
  sizeBytes: number;
  mtimeIso: string;
}

export interface CaseSeedSpec {
  id: string;
  slug: string;
  title: string;
  status: CaseStatus;
  forum: string;
  caseNumbers: string[];
  topicIds: string[];
  summary: string;
  openedOn: string | null;
  keywords: string[];
  bindingCaseNumbers?: string[];
  distinguishCaseNumbers?: string[];
  defaultAgendaYear?: string;
  defaultActions: DecisionActionItem[];
}

export interface ResolvedCaseSpec {
  id: string;
  slug: string;
  title: string;
  status: CaseStatus;
  forum: string;
  caseNumbers: string[];
  topicIds: string[];
  summary: string;
  openedOn: string | null;
  keywords: string[];
  bindingCaseNumbers: string[];
  distinguishCaseNumbers: string[];
  defaultAgendaYear: string;
}

export const DEFAULT_CASES: readonly CaseSeedSpec[] = [
  {
    id: 'case:원청교섭',
    slug: '원청교섭',
    title: '우정사업본부 원청 사용자성 및 직접교섭 시정신청',
    status: 'active',
    forum: '서울지방노동위원회',
    caseNumbers: ['서울2026교섭152', '충남2026단위23'],
    topicIds: ['lead-employer-status', 'collective-bargaining', 'bargaining-unit', 'health-rights', 'rest-time'],
    summary:
      '우정사업본부를 상대로 노동안전 및 휴식·휴게 공간 마련 등 작업환경 의제의 원청 사용자성 인정과 직접교섭을 구하는 시정신청 사건입니다.',
    openedOn: '2026-10-16',
    keywords: ['원청', '우정사업본부', '우본', '사용자성', '공생협의체', '시설관리단', '시설지원단', '시정신청', '서울2026교섭152', '충남2026단위23', '수선유지비', '온실가스', '냉난방', '휴게공간'],
    distinguishCaseNumbers: ['서울2026교섭152', '충남2026단위23'],
    defaultActions: [
      {
        actionId: 'act:원청교섭:결정서-분석',
        title: '노동위원회 결정 결과에 따른 원청 직접교섭 요구·후속 대응 전략 확정',
        status: 'in_progress',
        clockKind: 'schedule',
        dueDate: null,
        baseDate: '2026-11-23',
        relatedDocId: null,
        ownerRole: '위원장·사무국장',
        note: '2026.11.23 심문회의 의결 결과 통지 기준 후속 절차(재심 또는 본교섭 요구) 점검',
      },
    ],
  },
  {
    id: 'case:병가차별',
    slug: '병가차별',
    title: '단시간근로자 유급병가 이중삭감 차별시정',
    status: 'monitoring_compliance',
    forum: '중앙노동위원회',
    caseNumbers: ['중앙2026차별20'],
    topicIds: ['sick-leave', 'discrimination', 'health-rights'],
    summary:
      '단시간근로자 유급병가를 연 60일에서 30일로 축소한 2025 노사협정서에 대해 중앙노동위원회 재심 판정(조정조서)을 확보하고, 사측·교섭대표노조에 시정 이행을 촉구 중인 사안입니다.',
    openedOn: '2026-02-01',
    keywords: ['병가', '유급병가', '이중삭감', '중앙2026차별20', '단시간근로자', '60일', '30일', '조정조서', '차별시정'],
    bindingCaseNumbers: ['중앙2026차별20'],
    defaultActions: [
      {
        actionId: 'act:병가차별:시정촉구-회신확인',
        title: '2026-12-14 사측·교섭대표노조 병가차별 시정촉구 공문 회신 여부 확인 및 2차 촉구 검토',
        status: 'waiting_reply',
        clockKind: 'reply_wait',
        dueDate: '2026-12-28',
        baseDate: '2026-12-14',
        relatedDocId: null,
        ownerRole: '위원장·사무국장',
        note: '발송 후 14일 기준 회신 점검 및 단협·취업규칙 개정 이행 확인',
      },
    ],
  },
  {
    id: 'case:연차수당',
    slug: '연차수당',
    title: '퇴직자 미사용 연차수당 회계연도 기준 보장 및 부당공제 반환',
    status: 'active',
    forum: '고용노동부·사법절차',
    caseNumbers: ['2026다202306', '2024나226635'],
    topicIds: ['wages', 'discrimination', 'employment-stability'],
    summary:
      '퇴직 시 명문 근거 없는 입사일 기준 역산·임금 상계에 대해 대법원 확정 판결(2026다202306)을 근거로 지급 최고·자료 교부 및 최근 3년 소멸시효 내 부당 공제분 반환을 추진 중인 사안입니다.',
    openedOn: '2026-06-25',
    keywords: ['연차수당', '미사용 연차', '회계연도', '입사일', '2026다202306', '2024나226635', '내용증명', '상계', '소멸시효'],
    bindingCaseNumbers: ['2026다202306', '2024나226635'],
    defaultActions: [
      {
        actionId: 'act:연차수당:소멸시효-점검',
        title: '최근 3년 이내 퇴직·전보 대상자 미사용 연차수당 소멸시효(근로기준법 제49조) 도래분 전수 점검',
        status: 'open',
        clockKind: 'wage_limitation_3y',
        dueDate: null,
        baseDate: '2026-06-25',
        relatedDocId: null,
        ownerRole: '사무국장',
        note: '3년 임금채권 소멸시효 도과 전 자료교부 촉구 및 신고·최고 진행',
      },
    ],
  },
  {
    id: 'case:임금교섭',
    slug: '임금교섭',
    title: '2027년도 임금교섭·노동조건 개선 및 공정대표의무 이행',
    status: 'active',
    forum: '노사교섭·교섭대표노조',
    caseNumbers: [],
    topicIds: ['wages', 'collective-bargaining', 'job-allowance', 'discrimination', 'performance-pay', 'rest-time'],
    summary:
      '2027년도 임금교섭 요구안(기 판정·판결 이행, 가족수당·직무수당·명절보로금 차별 철폐, 냉난방·인력충원 등) 및 교섭대표노조에 대한 공정대표의무 정보제공·의견수렴 요구 사안입니다.',
    openedOn: '2026-10-19',
    keywords: ['임금교섭', '공정대표의무', '교섭대표노조', '교대노조', '가족수당', '직무수당', '명절보로금', '식대', '정액급식비', '2027년도'],
    defaultAgendaYear: '2027',
    defaultActions: [
      {
        actionId: 'act:임금교섭:공정대표의무-3개월',
        title: '교섭대표노조 정보제공·의견수렴 누락 시 공정대표의무 위반 시정신청 제척기간(3개월) 관리',
        status: 'in_progress',
        clockKind: 'fair_rep_3m',
        dueDate: '2027-02-17',
        baseDate: '2026-11-17',
        relatedDocId: null,
        ownerRole: '위원장·사무국장',
        note: '노동조합법 제29조의4 위반 시 위반일로부터 3개월 이내 노동위원회 시정신청 기한 점검',
      },
    ],
  },
  {
    id: 'case:기간제',
    slug: '기간제',
    title: '공무직 채용 시 현장 기간제 노동자 우선 고용 및 처우개선',
    status: 'active',
    forum: '사측 협의·선전',
    caseNumbers: [],
    topicIds: ['employment-stability', 'staffing', 'discrimination'],
    summary:
      '공무직(발착) 채용 시 숙련 현장 기간제 노동자의 우선 고용과 1개월 단위 쪼개기 계약 개선을 요구하고 공문 답변 및 성명서로 대응하는 사안입니다.',
    openedOn: '2026-11-20',
    keywords: ['기간제', '우선 고용', '발착', '무기계약직', '공무직 전환', '1개월 단위', '처우개선'],
    defaultActions: [
      {
        actionId: 'act:기간제:가이드라인-확인',
        title: '사측 답변(2026-11-30) 및 공공부문 비정규직 처우개선 가이드라인 이행 여부 후속 점검',
        status: 'open',
        clockKind: 'general',
        dueDate: null,
        baseDate: '2026-11-30',
        relatedDocId: null,
        ownerRole: '위원장·지부장',
        note: '노사협의회 2026-3Q 합의사항(비정규직 처우개선 운영 가이드라인) 배포 여부와 연계 확인',
      },
    ],
  },
];

export const VALID_NODE_KINDS = new Set<KgNodeKind>([
  'case', 'document', 'agenda', 'council_item', 'claim', 'evidence',
  'norm', 'precedent', 'event', 'action', 'actor', 'finance_tx',
]);

export const VALID_EDGE_KINDS = new Set<KgEdgeKind>([
  'BELONGS_TO_CASE', 'ADDRESSES_CASE', 'REBUTS', 'SUPPORTED_BY', 'CONTRADICTED_BY',
  'CITES_NORM', 'CITES_PRECEDENT', 'SUBMITTED_AS_EXHIBIT', 'DEFINED_IN_DOC',
  'AMENDS_NORM', 'ESTABLISHES_TERM', 'REFERS_TO_PRINCIPAL', 'REPLIES_TO',
  'DERIVES_AGENDA', 'TRIGGERS_ACTION', 'LINKED_PORTAL_DOC', 'FUNDED_BY_TX',
  'INVOLVES_ACTOR', 'SUPERSEDES', 'CONFLICTS_WITH',
]);

export const VALID_VISIBILITY_TIERS = new Set<VisibilityTier>([
  'core', 'supporting', 'archive',
]);

export const VALID_DATE_STATUSES = new Set<DateStatus>([
  'inferred', 'confirmed', 'confirmed_undated',
]);

export function resolveCaseSpecWithFallback(dossier: CaseDossierFrontmatter): ResolvedCaseSpec {
  const seed = DEFAULT_CASES.find((c) => c.id === dossier.id);
  const slug = dossier.id.startsWith('case:') ? dossier.id.slice('case:'.length) : dossier.id;
  return {
    id: dossier.id,
    slug: seed?.slug ?? slug,
    title: dossier.title,
    status: dossier.status,
    forum: dossier.forum,
    caseNumbers: [...dossier.caseNumbers],
    topicIds: [...dossier.topicIds],
    summary: dossier.summary,
    openedOn: dossier.openedOn,
    keywords: dossier.keywords !== undefined ? [...dossier.keywords] : [...(seed?.keywords ?? [])],
    bindingCaseNumbers:
      dossier.bindingCaseNumbers !== undefined
        ? [...dossier.bindingCaseNumbers]
        : [...(seed?.bindingCaseNumbers ?? [])],
    distinguishCaseNumbers:
      dossier.distinguishCaseNumbers !== undefined
        ? [...dossier.distinguishCaseNumbers]
        : [...(seed?.distinguishCaseNumbers ?? [])],
    defaultAgendaYear:
      dossier.defaultAgendaYear !== undefined
        ? dossier.defaultAgendaYear
        : (seed?.defaultAgendaYear ?? '2027'),
  };
}

export function resolveAllCaseSpecs(
  cases?: ReadonlyArray<CaseDossierRecord | CaseDossierFrontmatter>,
): ResolvedCaseSpec[] {
  if (!cases || cases.length === 0) {
    return DEFAULT_CASES.map((seed) => ({
      id: seed.id,
      slug: seed.slug,
      title: seed.title,
      status: seed.status,
      forum: seed.forum,
      caseNumbers: [...seed.caseNumbers],
      topicIds: [...seed.topicIds],
      summary: seed.summary,
      openedOn: seed.openedOn,
      keywords: [...seed.keywords],
      bindingCaseNumbers: [...(seed.bindingCaseNumbers ?? [])],
      distinguishCaseNumbers: [...(seed.distinguishCaseNumbers ?? [])],
      defaultAgendaYear: seed.defaultAgendaYear ?? '2027',
    }));
  }
  return cases.map((item) =>
    resolveCaseSpecWithFallback('frontmatter' in item ? item.frontmatter : item),
  );
}

export function getVisibilityTier(
  props: Record<string, unknown> | null | undefined,
): VisibilityTier {
  const raw = props?.visibilityTier;
  if (raw === 'core' || raw === 'supporting' || raw === 'archive') {
    return raw;
  }
  return 'core';
}

export const VALID_DOC_ROLES = new Set<DocRole>([
  'brief', 'opponent_brief', 'exhibit', 'official_sent', 'official_received',
  'ruling', 'mediation', 'strategy', 'demand_agenda', 'cba', 'side_agreement',
  'wage_agreement', 'guideline', 'council_minutes', 'op_minutes', 'statement',
  'poster', 'reference',
]);

export const VALID_EXTRACT_METHODS = new Set<ExtractMethod>([
  'paired_md', 'standalone_md', 'pdfjs_reflow', 'html_text',
  'hwp_prvtext', 'stub_needs_summary', 'google_shortcut',
]);

export const VALID_ACTION_STATUSES = new Set<ActionStatus>([
  'open', 'waiting_reply', 'in_progress', 'completed', 'overdue',
]);

export const EPISTEMIC_CONFIDENCE: Record<EpistemicOrigin, number> = {
  curated: 1.0,
  frontmatter: 0.95,
  structured_table: 0.9,
  header_meta: 0.85,
  portal_acl: 0.9,
  regex_mention: 0.65,
};

export const NORM_TIER_ORDER: Record<NormTier, number> = {
  statute: 1,
  enforcement_decree: 2,
  admin_guideline: 3,
  cba: 4,
  side_agreement: 5,
  wage_agreement: 6,
  work_rule: 7,
  union_bylaws: 8,
};

export const NORM_TIER_LABELS: Record<NormTier, string> = {
  statute: '법률',
  enforcement_decree: '시행령',
  admin_guideline: '고용노동부 지침·매뉴얼',
  cba: '단체협약',
  side_agreement: '별도합의·보충협약',
  wage_agreement: '임금협약',
  work_rule: '취업규칙',
  union_bylaws: '조합규약',
};

export const NODE_KIND_LABELS: Record<KgNodeKind, string> = {
  case: '쟁점 사안',
  document: '문서',
  agenda: '교섭 안건',
  council_item: '노사협의회 안건',
  claim: '주장·반박',
  evidence: '호증·증거',
  norm: '규범·조문',
  precedent: '판례·결정',
  event: '이벤트',
  action: '후속조치',
  actor: '주체·기관',
  finance_tx: '회계 집행',
};

export const DOC_ROLE_LABELS: Record<DocRole, string> = {
  brief: '신청·의견서',
  opponent_brief: '상대방 의견서',
  exhibit: '호증(서증)',
  official_sent: '발신 공문',
  official_received: '수신 공문',
  ruling: '판정·판결서',
  mediation: '조정조서',
  strategy: '전략·정리 노트',
  demand_agenda: '요구안',
  cba: '단체협약',
  side_agreement: '별도합의·보충협약',
  wage_agreement: '임금협약',
  guideline: '정부 지침·매뉴얼',
  council_minutes: '노사협의회 회의록',
  op_minutes: '운영위 회의록',
  statement: '성명서',
  poster: '피켓·선전물',
  reference: '참고·기준자료',
};

const LAW_ALIAS_MAP: ReadonlyArray<[RegExp, string]> = [
  [/노동조합\s*및\s*노동관계\s*조정법\s*시행령|노조법\s*시행령|노동조합법\s*시행령/g, '노동조합법시행령'],
  [/노동조합\s*및\s*노동관계\s*조정법|노동조합법|노조법/g, '노동조합법'],
  [/근로기준법\s*시행령|근기법\s*시행령/g, '근로기준법시행령'],
  [/근로기준법|근기법/g, '근로기준법'],
  [/산업안전보건법\s*시행령|산안법\s*시행령/g, '산업안전보건법시행령'],
  [/산업안전보건법|산안법/g, '산업안전보건법'],
  [/기간제\s*및\s*단시간근로자\s*보호\s*등에\s*관한\s*법률|기간제법/g, '기간제법'],
  [/근로자참여\s*및\s*협력증진에\s*관한\s*법률|근로자참여법|근참법/g, '근로자참여법'],
  [/우정사업\s*운영에\s*관한\s*특례법\s*시행령/g, '우정사업운영특례법시행령'],
  [/우정사업\s*운영에\s*관한\s*특례법|우정사업특례법/g, '우정사업운영특례법'],
  [/고용보험법/g, '고용보험법'],
  [/퇴직급여\s*보장법|근로자퇴직급여\s*보장법/g, '근로자퇴직급여보장법'],
  [/단체협약|단협/g, '단체협약'],
  [/취업규칙/g, '취업규칙'],
  [/임금협약|임금협정서/g, '임금협약'],
  [/조합\s*규약|규약/g, '조합규약'],
];

export function normalizeKoreanLawName(raw: string): string {
  const cleaned = String(raw ?? '')
    .replace(/[「」『』《》〈〉\[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  for (const [re, canonical] of LAW_ALIAS_MAP) {
    re.lastIndex = 0;
    if (re.test(cleaned)) {
      return canonical;
    }
  }
  return cleaned.replace(/\s+/g, '');
}

export function inferNormTierFromName(canonicalName: string): NormTier {
  if (canonicalName.endsWith('시행령')) return 'enforcement_decree';
  if (canonicalName === '단체협약') return 'cba';
  if (canonicalName === '임금협약') return 'wage_agreement';
  if (canonicalName === '취업규칙') return 'work_rule';
  if (canonicalName === '조합규약') return 'union_bylaws';
  if (canonicalName.includes('지침') || canonicalName.includes('매뉴얼')) {
    return 'admin_guideline';
  }
  if (canonicalName.includes('합의') || canonicalName.includes('협정') || canonicalName.includes('보충협약')) {
    return 'side_agreement';
  }
  return 'statute';
}

export function normalizeArticleRef(raw?: string | null): string {
  if (!raw) return '';
  const compact = String(raw)
    .replace(/\s+/g, '')
    .replace(/조의(\d+)/g, '조의$1');
  const m = compact.match(/(제\d+조(?:의\d+)?(?:제\d+항)?)/);
  return m?.[1] ?? '';
}

export function canonicalNormId(lawOrDoc: string, articleRef?: string | null): string {
  const law = normalizeKoreanLawName(lawOrDoc);
  const art = normalizeArticleRef(articleRef);
  if (!law) return '';
  return art ? `norm:${law}:${art}` : `norm:${law}`;
}

export function canonicalPrecedentId(caseNo: string): string {
  const cleaned = String(caseNo ?? '').replace(/\s+/g, '').trim();
  return cleaned ? `prec:${cleaned}` : '';
}

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function validateWorkDocFrontmatter(meta: unknown): {
  valid: boolean;
  errors: string[];
} {
  const errors: string[] = [];
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) {
    return { valid: false, errors: ['frontmatter must be an object'] };
  }
  const m = meta as Record<string, unknown>;
  if (typeof m.id !== 'string' || !m.id.startsWith('doc:')) {
    errors.push('id must be a string starting with "doc:"');
  }
  if (typeof m.title !== 'string' || !m.title.trim()) {
    errors.push('title must be a non-empty string');
  }
  if (!['사안', '규범', '협의-공통'].includes(String(m.vaultAxis ?? ''))) {
    errors.push('vaultAxis must be one of 사안, 규범, 협의-공통');
  }
  if (!VALID_DOC_ROLES.has(m.docRole as DocRole)) {
    errors.push(`invalid docRole: ${String(m.docRole)}`);
  }
  if (!VALID_EXTRACT_METHODS.has(m.extractMethod as ExtractMethod)) {
    errors.push(`invalid extractMethod: ${String(m.extractMethod)}`);
  }
  if (m.reviewStatus !== 'auto' && m.reviewStatus !== 'curated') {
    errors.push('reviewStatus must be auto or curated');
  }
  if (m.issuedOn !== null && m.issuedOn !== undefined && !isIsoDate(m.issuedOn)) {
    errors.push(`issuedOn must be YYYY-MM-DD or null (got ${String(m.issuedOn)})`);
  }
  const precision = String(m.datePrecision ?? '');
  if (!['exact_day', 'month_only', 'undated'].includes(precision)) {
    errors.push('datePrecision must be exact_day, month_only, or undated');
  }
  if (m.dateStatus !== undefined && !VALID_DATE_STATUSES.has(m.dateStatus as DateStatus)) {
    errors.push(`invalid dateStatus: ${String(m.dateStatus)}`);
  }
  if (m.dateStatus === 'confirmed_undated') {
    if (m.issuedOn !== null || precision !== 'undated') {
      errors.push('confirmed_undated requires issuedOn === null and datePrecision === "undated"');
    }
  }
  if (precision === 'month_only') {
    if (!isIsoDate(m.issuedOn) || !m.issuedOn.endsWith('-01')) {
      errors.push('month_only requires issuedOn normalized to YYYY-MM-01');
    }
  } else if (precision === 'exact_day') {
    if (!isIsoDate(m.issuedOn)) {
      errors.push('exact_day requires a valid YYYY-MM-DD issuedOn');
    }
  } else if (precision === 'undated') {
    if (m.issuedOn !== null && m.issuedOn !== undefined) {
      errors.push('undated requires issuedOn === null');
    }
  }
  if (!Array.isArray(m.caseIds)) errors.push('caseIds must be an array');
  if (!Array.isArray(m.topicIds)) errors.push('topicIds must be an array');
  if (!Array.isArray(m.rawArtifacts)) errors.push('rawArtifacts must be an array');
  return { valid: errors.length === 0, errors };
}

export function validateCaseDossierFrontmatter(meta: unknown): {
  valid: boolean;
  errors: string[];
} {
  const errors: string[] = [];
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) {
    return { valid: false, errors: ['case frontmatter must be an object'] };
  }
  const m = meta as Record<string, unknown>;
  if (typeof m.id !== 'string' || !m.id.startsWith('case:')) {
    errors.push('id must start with "case:"');
  }
  if (typeof m.title !== 'string' || !m.title.trim()) {
    errors.push('title must be a non-empty string');
  }
  if (!['active', 'monitoring_compliance', 'preparing', 'closed'].includes(String(m.status ?? ''))) {
    errors.push(`invalid case status: ${String(m.status)}`);
  }
  if (!Array.isArray(m.actions)) {
    errors.push('actions must be an array');
  } else {
    m.actions.forEach((act, idx) => {
      const a = act as Record<string, unknown>;
      if (!a || typeof a.actionId !== 'string' || !a.actionId.trim()) {
        errors.push(`actions[${idx}].actionId is required`);
      }
      if (!VALID_ACTION_STATUSES.has(a?.status as ActionStatus)) {
        errors.push(`actions[${idx}].status is invalid`);
      }
    });
  }
  if (!Array.isArray(m.suppressedEdgeIds)) {
    errors.push('suppressedEdgeIds must be an array');
  }
  if (!Array.isArray(m.manualLinks)) {
    errors.push('manualLinks must be an array');
  } else {
    m.manualLinks.forEach((ml, idx) => {
      const link = ml as Record<string, unknown>;
      if (!link || !VALID_EDGE_KINDS.has(link.predicate as KgEdgeKind)) {
        errors.push(`manualLinks[${idx}].predicate is invalid: ${String(link?.predicate)}`);
      }
    });
  }
  return { valid: errors.length === 0, errors };
}
