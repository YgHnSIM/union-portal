/**
 * Canonical Korean UI & Brief display labels for the Decision Support context.
 * Shared single source of truth across decision-engine, UI, and MCP (zero I/O).
 */
import {
  DOC_ROLE_LABELS,
  NODE_KIND_LABELS,
  NORM_TIER_LABELS,
  type ActionClockKind,
  type ActionStatus,
  type ArgumentPolarity,
  type BriefMode,
  type CaseStatus,
  type ExtractMethod,
  type KgEdgeKind,
  type VisibilityTier,
} from './decision-ontology.js';

export const CASE_STATUS_LABELS: Record<CaseStatus, string> = {
  active: '진행 중',
  monitoring_compliance: '이행 점검 중',
  preparing: '준비 중',
  closed: '종결',
};

export const ACTION_STATUS_LABELS: Record<ActionStatus, string> = {
  open: '예정',
  waiting_reply: '회신 대기',
  in_progress: '진행 중',
  completed: '완료',
  overdue: '기한 초과',
};

export const CLOCK_KIND_LABELS: Record<ActionClockKind, string> = {
  reply_wait: '공문 회신 대기',
  wage_limitation_3y: '임금 소멸시효(3년)',
  fair_rep_3m: '공정대표 제척(3개월)',
  schedule: '일정·기일',
  general: '일반 조치',
};

export const POLARITY_LABELS: Record<ArgumentPolarity, string> = {
  binding_ruling: '당해/동종 확정(원용 무기)',
  supporting: '참조 원용',
  distinguishing: '구별·반박 대상',
  rebutting: '탄핵 근거',
  neutral: '참조',
};

export const VISIBILITY_TIER_LABELS: Record<VisibilityTier, string> = {
  core: '핵심 자료',
  supporting: '보조 근거',
  archive: '참고·단순 언급',
};

export const PREDICATE_LABELS: Record<KgEdgeKind, string> = {
  BELONGS_TO_CASE: '사안 소속',
  ADDRESSES_CASE: '사안 관련',
  REBUTS: '반박',
  SUPPORTED_BY: '근거 지원',
  CONTRADICTED_BY: '모순·탄핵',
  CITES_NORM: '법령·규범 인용',
  CITES_PRECEDENT: '선행 판례·결정 인용',
  SUBMITTED_AS_EXHIBIT: '호증 제출',
  DEFINED_IN_DOC: '문서 정의',
  AMENDS_NORM: '조문 개정·보충',
  ESTABLISHES_TERM: '처우 기준 설정',
  REFERS_TO_PRINCIPAL: '원청 협의 귀결',
  REPLIES_TO: '공문 회신',
  DERIVES_AGENDA: '교섭 안건 도출',
  TRIGGERS_ACTION: '후속조치 발생',
  LINKED_PORTAL_DOC: '포털 문서 연계',
  FUNDED_BY_TX: '재정 집행 연계',
  INVOLVES_ACTOR: '관련 주체',
  SUPERSEDES: '개정·대체됨',
  CONFLICTS_WITH: '이행 공백 충돌',
};

export const EXTRACT_METHOD_LABELS: Record<ExtractMethod, string> = {
  paired_md: '원본+MD 쌍',
  standalone_md: '단독 MD',
  pdfjs_reflow: 'PDF 자동 추출',
  html_text: 'HTML 추출',
  hwp_prvtext: 'HWP 미리보기 추출',
  stub_needs_summary: '요약 필요(스캔본)',
  google_shortcut: '드라이브 바로가기',
};

export const BRIEF_MODE_LABELS: Record<BriefMode, string> = {
  negotiation: '교섭 대비 브리프',
  letter: '공문 작성 브리프',
  hearing: '심문회의 브리프',
  op_committee: '운영위원회 상정 브리프',
};

export interface DecisionUiLabelsBundle {
  caseStatus: Record<CaseStatus, string>;
  actionStatus: Record<ActionStatus, string>;
  clockKind: Record<ActionClockKind, string>;
  polarity: Record<ArgumentPolarity, string>;
  visibilityTier: Record<VisibilityTier, string>;
  predicate: Record<KgEdgeKind, string>;
  extractMethod: Record<ExtractMethod, string>;
  briefMode: Record<BriefMode, string>;
  normTier: Record<string, string>;
  nodeKind: Record<string, string>;
  docRole: Record<string, string>;
}

export function getDecisionUiLabelsBundle(): DecisionUiLabelsBundle {
  return {
    caseStatus: CASE_STATUS_LABELS,
    actionStatus: ACTION_STATUS_LABELS,
    clockKind: CLOCK_KIND_LABELS,
    polarity: POLARITY_LABELS,
    visibilityTier: VISIBILITY_TIER_LABELS,
    predicate: PREDICATE_LABELS,
    extractMethod: EXTRACT_METHOD_LABELS,
    briefMode: BRIEF_MODE_LABELS,
    normTier: NORM_TIER_LABELS,
    nodeKind: NODE_KIND_LABELS,
    docRole: DOC_ROLE_LABELS,
  };
}
