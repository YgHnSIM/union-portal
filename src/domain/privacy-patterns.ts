/**
 * Pure PII detection regex patterns shared across domain modules without Node.js crypto dependencies.
 */
export const PHONE_RE = /01[016789]-?\d{3,4}-?\d{4}/g;
export const PERSONAL_EMAIL_RE =
  /[A-Za-z0-9._%+-]+@(?:naver\.com|gmail\.com|hanmail\.net|daum\.net|kakao\.com|nate\.com)\b/gi;
export const GENERIC_FAMILY_EVENT_RE =
  /[가-힣]{2,4}(?:님|팀장|조합원|위원장|사무국장)\s*(?:모친상|부친상|장인상|장모상|빙모상|빙부상|시모상|시부상|조모상|조부상)/g;
