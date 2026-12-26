import { createHmac } from 'node:crypto';
import * as parse5 from 'parse5';
import { CATEGORY_REGISTRY } from './content-graph.js';
import {
  getAttr,
  isElement,
  textContent,
  type AstDocument,
  type AstNode,
} from './html-ast.js';
import {
  inferRoleScope,
  isPortalEligibleRoleScope,
} from './organ-governance.js';
import {
  collectPersonEmails,
  collectPersonNames,
  collectPersonPhones,
  escapeRegExp,
  normalizePersonMentions,
} from './person-normalizer.js';
import {
  isActiveUnionOfficialForPortal,
  type PublicOfficialsJson,
} from './public-projection.js';
import type {
  DirectoryBundle,
  DocumentRecordV3,
  LedgerEntry,
  PersonRole,
  PublicDisclosure,
  RoleScope,
} from './types.js';

export const VALID_ROLE_SCOPES = new Set<RoleScope>([
  'executive',
  'branch_head',
  'auditor',
  'special_committee',
  'staff_rotating',
  'external_rep',
  'other',
]);

export function parseRoleScope(raw: string | undefined, fallback: RoleScope): RoleScope {
  if (!raw?.trim()) return fallback;
  const trimmed = raw.trim();
  const normalized = (trimmed === 'committee' ? 'special_committee' : trimmed) as RoleScope;
  if (!VALID_ROLE_SCOPES.has(normalized)) {
    throw new Error(
      `허용되지 않은 직책 구분(role_scope)입니다: ${raw} (허용: ${[...VALID_ROLE_SCOPES].join(', ')})`,
    );
  }
  return normalized;
}

/**
 * Enforces ADR-0003 invariant: rotating staff roles may never be marked public_official.
 */
export function assertValidRoleDisclosure(
  roleScope: RoleScope | undefined,
  disclosure: PublicDisclosure,
): void {
  if (roleScope === 'staff_rotating' && disclosure === 'public_official') {
    throw new Error(
      '순번제·비공개 관리 직책(staff_rotating)은 public_official로 공개할 수 없습니다 (ADR-0003).',
    );
  }
}

const PHONE_RE = /01[016789]-?\d{3,4}-?\d{4}/g;
const PERSONAL_EMAIL_RE =
  /[A-Za-z0-9._%+-]+@(?:naver\.com|gmail\.com|hanmail\.net|daum\.net|kakao\.com|nate\.com)\b/gi;
const GENERIC_FAMILY_EVENT_RE =
  /[가-힣]{2,4}(?:님|팀장|조합원|위원장|사무국장)\s*(?:모친상|부친상|장인상|장모상|빙모상|빙부상|시모상|시부상|조모상|조부상)/g;

export interface PrivacyHashIndex {
  algorithm: 'hmac-sha256';
  hangulLengths: number[];
  phraseTokens: boolean;
  hashes: string[];
}

export type PrivacyFindingType =
  | 'masked_person'
  | 'finance_context_name'
  | 'phone'
  | 'email'
  | 'family_event'
  | 'hash_match';

export interface PrivacyFinding {
  line: number;
  type: PrivacyFindingType;
  maskedToken: string;
  section?: string;
}

function maskToken(value: string): string {
  const s = String(value ?? '').trim();
  if (!s) return '***';
  if (s.includes('@')) {
    const [, domain = '***'] = s.split('@');
    return `***@${domain}`;
  }
  if (/^01/.test(s)) {
    return `${s.slice(0, 3)}-****-${s.slice(-4)}`;
  }
  if (s.length <= 2) return `${s[0]}*`;
  return `${s[0]}${'*'.repeat(Math.max(1, s.length - 2))}${s[s.length - 1]}`;
}

function isPublicOfficialOn(
  roles: PersonRole[],
  personId: string,
  isoDate?: string | null,
): boolean {
  const targetYm =
    isoDate && isoDate.trim().length >= 7 ? isoDate.trim().slice(0, 7) : null;
  return roles.some((role) => {
    if (role.personId !== personId) return false;
    if (role.publicDisclosure !== 'public_official') return false;
    if (!targetYm) return true;
    const fromYm = role.validFrom ? role.validFrom.slice(0, 7) : null;
    const toYm = role.validTo ? role.validTo.slice(0, 7) : null;
    if (fromYm && targetYm < fromYm) return false;
    if (toYm && targetYm > toYm) return false;
    return true;
  });
}

export function sanitizeLedgerRecords(
  records: LedgerEntry[],
  bundle: DirectoryBundle,
): LedgerEntry[] {
  const targetMask = bundle.privacy.targetMask;
  const noteMap = bundle.privacy.exactNoteReplacements;
  const forbidden = collectPersonNames(bundle);

  return records.map((r) => {
    const nr: LedgerEntry = { ...r };

    const rawTarget = normalizePersonMentions(nr.target, forbidden, bundle);
    nr.target = targetMask[rawTarget] ?? targetMask[nr.target] ?? rawTarget;
    for (const name of forbidden) {
      if (nr.target.includes(name)) {
        nr.target = '개인';
      }
    }

    const rawNote = normalizePersonMentions(nr.note, forbidden, bundle);
    let note: string;
    if (rawNote in noteMap) {
      note = noteMap[rawNote]!;
    } else if (nr.note in noteMap) {
      note = noteMap[nr.note]!;
    } else {
      note = rawNote;
      for (const name of forbidden) {
        if (note.includes(name)) {
          const re = new RegExp(
            `${escapeRegExp(name)}(?:\\s*(?:님|팀장|조합원|위원장|사무국장|단장|지부장|처장|실장|반장))?`,
            'g',
          );
          note = note.replace(re, '관계자');
        }
      }
    }
    nr.note = note;

    let memo = normalizePersonMentions(nr.memo, forbidden, bundle);
    for (const name of forbidden) {
      if (memo.includes(name)) {
        memo = memo.split(name).join('관계자');
      }
    }
    nr.memo = memo;
    return nr;
  });
}

function hmacToken(token: string, salt: string): string {
  return createHmac('sha256', salt).update(token.normalize('NFC')).digest('hex');
}

export function computePrivacyHashes(
  bundle: Partial<DirectoryBundle>,
  salt: string,
): PrivacyHashIndex {
  if (!salt) {
    throw new Error('PRIVACY_HMAC_SALT must not be empty');
  }
  const names = collectPersonNames(bundle);
  const emails = collectPersonEmails(bundle);
  const phones = collectPersonPhones(bundle);
  const exactAliases = (bundle.aliases ?? [])
    .filter((a) => a.matchMode === 'exact')
    .map((a) => a.alias.trim())
    .filter(Boolean);

  const allTokens = new Set<string>([...names, ...exactAliases, ...emails, ...phones]);
  for (const ph of phones) {
    const digits = ph.replace(/\D/g, '');
    if (digits.length >= 10) allTokens.add(digits);
  }

  const hangulLengths = new Set<number>();
  let phraseTokens = false;
  const hashes = new Set<string>();

  for (const token of allTokens) {
    const clean = token.normalize('NFC').trim();
    if (!clean) continue;
    hashes.add(hmacToken(clean, salt));
    if (/^[가-힣]+$/.test(clean)) {
      hangulLengths.add(clean.length);
    } else if (!clean.includes('@') && !/^\d+$/.test(clean.replace(/-/g, ''))) {
      phraseTokens = true;
    }
  }

  return {
    algorithm: 'hmac-sha256',
    hangulLengths: [...hangulLengths].sort((a, b) => a - b),
    phraseTokens,
    hashes: [...hashes].sort(),
  };
}

function scanTextWithHashSet(
  text: string,
  hashIndex: PrivacyHashIndex,
  hashSet: ReadonlySet<string>,
  salt: string,
  allowedNormalized: ReadonlySet<string>,
  hmacMatchCache?: Map<string, string | null>,
): Array<{ hash: string; maskedToken: string }> {
  const hits: Array<{ hash: string; maskedToken: string }> = [];
  const seen = new Set<string>();
  const normalizedText = text.normalize('NFC');

  const checkCandidate = (cand: string): void => {
    const norm = cand.trim();
    if (!norm || allowedNormalized.has(norm)) return;
    let matchedDigest: string | null;
    if (hmacMatchCache) {
      const cached = hmacMatchCache.get(norm);
      if (cached !== undefined) {
        matchedDigest = cached;
      } else {
        const digest = createHmac('sha256', salt).update(norm).digest('hex');
        matchedDigest = hashSet.has(digest) ? digest : null;
        hmacMatchCache.set(norm, matchedDigest);
      }
    } else {
      const digest = createHmac('sha256', salt).update(norm).digest('hex');
      matchedDigest = hashSet.has(digest) ? digest : null;
    }
    if (matchedDigest !== null && !seen.has(matchedDigest)) {
      seen.add(matchedDigest);
      hits.push({ hash: matchedDigest, maskedToken: maskToken(norm) });
    }
  };

  // 1. Scan Hangul runs for lengths registered in index
  const hangulRunRe = /[가-힣]{2,}/g;
  for (const match of normalizedText.matchAll(hangulRunRe)) {
    const run = match[0];
    for (const len of hashIndex.hangulLengths) {
      if (run.length < len) continue;
      for (let i = 0; i <= run.length - len; i += 1) {
        checkCandidate(run.slice(i, i + len));
      }
    }
  }

  // 2. Scan multi-word Hangul/title phrases (2-word and 3-word sliding windows across whitespace)
  if (hashIndex.phraseTokens) {
    const wordMatches = [...normalizedText.matchAll(/[가-힣A-Za-z0-9]{1,6}/g)];
    const isWsGap = (a: RegExpMatchArray, b: RegExpMatchArray): boolean =>
      /^\s+$/.test(normalizedText.slice((a.index ?? 0) + a[0].length, b.index ?? 0));
    for (let i = 0; i < wordMatches.length - 1; i += 1) {
      const m1 = wordMatches[i]!;
      const m2 = wordMatches[i + 1]!;
      if (!isWsGap(m1, m2)) continue;
      const pair = `${m1[0]} ${m2[0]}`;
      if (/[가-힣]/.test(pair)) {
        checkCandidate(pair);
      }
      if (i + 2 < wordMatches.length) {
        const m3 = wordMatches[i + 2]!;
        if (!isWsGap(m2, m3)) continue;
        const triple = `${pair} ${m3[0]}`;
        if (/[가-힣]/.test(triple)) {
          checkCandidate(triple);
        }
      }
    }
  }

  // 3. Scan email and phone candidates
  const emailRe = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
  for (const match of normalizedText.matchAll(emailRe)) {
    checkCandidate(match[0]);
  }
  const phoneRe = /01[016789]-?\d{3,4}-?\d{4}/g;
  for (const match of normalizedText.matchAll(phoneRe)) {
    checkCandidate(match[0]);
    checkCandidate(match[0].replace(/\D/g, ''));
  }

  return hits;
}

function scanTextWithHashes(
  text: string,
  hashIndex: PrivacyHashIndex,
  salt: string,
  allowedPlaintextTokens?: Set<string>,
): Array<{ hash: string; maskedToken: string }> {
  const hashSet = new Set(hashIndex.hashes);
  const allowedNormalized = new Set(
    [...(allowedPlaintextTokens ?? [])].map((t) => t.normalize('NFC').trim()),
  );
  return scanTextWithHashSet(text, hashIndex, hashSet, salt, allowedNormalized);
}

function isFinanceHeading(headingText: string): boolean {
  return /(?:재정\s*(?:현황|운영|결산|과\s*운영)|조합원\s*및\s*재정|찬조금|통장\s*잔액|수입·지출|지출\s*내역)/.test(
    headingText,
  );
}

export type PrivacyZonePolicy =
  | { mode: 'zero_pii' }
  | { mode: 'active_portal_officials'; currentYm: string }
  | {
      mode: 'tiered_public_activity';
      refDate?: string | null;
      currentYm?: string;
      allowHistoricalOfficials?: boolean;
    }
  | { mode: 'allowlist'; allowedNames: ReadonlySet<string> };

export interface PrivacyVerifierMaterial {
  bundle?: DirectoryBundle;
  officialsJson?: PublicOfficialsJson;
  hashIndex?: PrivacyHashIndex;
  salt?: string;
}

export type VerifyContentPrivacyInput =
  | {
      format: 'html';
      content: string;
      parsedAst?: AstDocument;
      policy: PrivacyZonePolicy;
    }
  | {
      format: 'markdown' | 'text';
      content: string;
      policy: PrivacyZonePolicy;
    };

export interface CompiledPrivacyVerifier {
  verify(input: VerifyContentPrivacyInput): PrivacyFinding[];
  resolveAllowedNames(policy: PrivacyZonePolicy): Set<string>;
}

interface PrivacyTextSegment {
  text: string;
  line: number;
  inFinanceZone: boolean;
}

function resolveAllowedOfficialNames(
  policy: PrivacyZonePolicy,
  verifier: PrivacyVerifierMaterial,
): Set<string> {
  if (policy.mode === 'zero_pii') {
    return new Set<string>();
  }
  if (policy.mode === 'allowlist') {
    return new Set<string>(policy.allowedNames);
  }
  if (policy.mode === 'active_portal_officials') {
    const allowed = new Set<string>();
    if (verifier.officialsJson) {
      for (const o of verifier.officialsJson.officials) {
        if (isActiveUnionOfficialForPortal(o, policy.currentYm)) {
          allowed.add(o.name);
        }
      }
      return allowed;
    }
    if (verifier.bundle) {
      const personById = new Map(verifier.bundle.people.map((p) => [p.personId, p]));
      const refDate = `${policy.currentYm}-01`;
      for (const r of verifier.bundle.roles) {
        if (r.publicDisclosure !== 'public_official') continue;
        const p = personById.get(r.personId);
        if (!p?.name) continue;
        const scope = inferRoleScope(r, p.kind);
        if (!isPortalEligibleRoleScope(scope)) continue;
        if (p.kind !== 'member' && scope !== 'auditor') continue;
        if (isPublicOfficialOn(verifier.bundle.roles, r.personId, refDate)) {
          allowed.add(p.name);
        }
      }
    }
    return allowed;
  }

  // tiered_public_activity
  const allowed = new Set<string>();
  const refDate =
    policy.refDate ?? (policy.currentYm ? `${policy.currentYm}-01` : null);
  const allowHistorical = Boolean(policy.allowHistoricalOfficials);

  if (verifier.bundle) {
    const allowedPersonIds = new Set<string>();
    const nameById = new Map(verifier.bundle.people.map((p) => [p.personId, p.name]));
    for (const r of verifier.bundle.roles) {
      if (r.publicDisclosure !== 'public_official') continue;
      if (allowHistorical || isPublicOfficialOn(verifier.bundle.roles, r.personId, refDate)) {
        allowedPersonIds.add(r.personId);
        const name = nameById.get(r.personId);
        if (name) allowed.add(name);
      }
    }
    for (const alias of verifier.bundle.aliases) {
      if (alias.matchMode === 'exact' && allowedPersonIds.has(alias.personId)) {
        const clean = alias.alias.trim();
        if (clean) allowed.add(clean);
      }
    }
    return allowed;
  }

  if (verifier.officialsJson) {
    const targetYm = refDate ? refDate.slice(0, 7) : (policy.currentYm ?? '');
    for (const o of verifier.officialsJson.officials) {
      if (!o.name) continue;
      if (allowHistorical) {
        allowed.add(o.name);
        continue;
      }
      const fromOk = !targetYm || !o.validFrom || o.validFrom.slice(0, 7) <= targetYm;
      const toOk = !targetYm || !o.validTo || o.validTo.slice(0, 7) >= targetYm;
      if (fromOk && toOk) allowed.add(o.name);
    }
  }
  return allowed;
}

function extractPrivacySegments(
  input: VerifyContentPrivacyInput,
): PrivacyTextSegment[] {
  const segments: PrivacyTextSegment[] = [];

  if (input.format === 'html') {
    const ast =
      input.parsedAst ?? parse5.parse(input.content, { sourceCodeLocationInfo: true });
    const walk = (
      node: AstNode,
      inHead: boolean,
      inFinanceZone: boolean,
      skipText: boolean,
    ): void => {
      if ('value' in node && node.nodeName === '#text') {
        if (!skipText) {
          const baseLine = node.sourceCodeLocation?.startLine ?? 0;
          const lines = String(node.value ?? '').split(/\r?\n/);
          for (let i = 0; i < lines.length; i += 1) {
            const text = lines[i] ?? '';
            if (text.trim()) {
              segments.push({ text, line: baseLine + i, inFinanceZone });
            }
          }
        }
        return;
      }

      if (!isElement(node)) {
        if ('childNodes' in node && Array.isArray(node.childNodes)) {
          for (const child of node.childNodes) {
            walk(child, inHead, inFinanceZone, skipText);
          }
        }
        return;
      }

      const tag = node.tagName.toLowerCase();
      const nextInHead = inHead || tag === 'head';
      const nextSkipText = skipText || tag === 'script' || tag === 'style';

      if (inHead && tag === 'meta') {
        const mName = (getAttr(node, 'name') ?? '').toLowerCase();
        const mContent = getAttr(node, 'content') ?? '';
        if (mName === 'description' && mContent.trim()) {
          segments.push({
            text: mContent,
            line: node.sourceCodeLocation?.startLine ?? 0,
            inFinanceZone: false,
          });
        }
      }

      const explicitZone = (getAttr(node, 'data-privacy-zone') ?? '').toLowerCase();
      let nextFinance = inFinanceZone || explicitZone === 'finance';

      if (!nextFinance && (tag === 'section' || tag === 'div')) {
        const firstHeading = node.childNodes.find(
          (child) => isElement(child) && /^h[2-6]$/.test(child.tagName.toLowerCase()),
        );
        if (firstHeading && isElement(firstHeading)) {
          if (isFinanceHeading(textContent(firstHeading))) {
            nextFinance = true;
          }
        }
      }

      for (const child of node.childNodes) {
        walk(child, nextInHead, nextFinance, nextSkipText);
      }
    };

    walk(ast, false, false, false);
    return segments;
  }

  const lines = input.content.split(/\r?\n/);
  if (input.format === 'text') {
    for (let idx = 0; idx < lines.length; idx += 1) {
      const text = lines[idx] ?? '';
      if (text.trim()) {
        segments.push({ text, line: idx + 1, inFinanceZone: false });
      }
    }
    return segments;
  }

  // format === 'markdown'
  let inYamlFrontmatter = false;
  let inFinanceSection = false;
  let financeHeadingLevel = 0;

  for (let idx = 0; idx < lines.length; idx += 1) {
    const rawLine = lines[idx] ?? '';
    const lineNo = idx + 1;

    if (idx === 0 && rawLine.trim() === '---') {
      inYamlFrontmatter = true;
      continue;
    }
    if (inYamlFrontmatter) {
      if (rawLine.trim() === '---') {
        inYamlFrontmatter = false;
      }
      continue;
    }

    const mdHeading = rawLine.match(/^(#{1,6})\s+(.+)$/);
    if (mdHeading) {
      const level = mdHeading[1]!.length;
      const title = mdHeading[2]!.replace(/[*_`]/g, '');
      if (level >= 2 && isFinanceHeading(title)) {
        inFinanceSection = true;
        financeHeadingLevel = level;
      } else if (inFinanceSection && level <= financeHeadingLevel) {
        inFinanceSection = false;
        financeHeadingLevel = 0;
      }
    }

    if (rawLine.trim()) {
      segments.push({ text: rawLine, line: lineNo, inFinanceZone: inFinanceSection });
    }
  }

  return segments;
}

export function formatPrivacyFinding(label: string, finding: PrivacyFinding): string {
  if (finding.section === 'finance' || finding.type === 'finance_context_name') {
    return `${label} [finance-zone]: 재정 구역 인물 성명 노출 [${finding.maskedToken}]`;
  }
  switch (finding.type) {
    case 'phone':
      return `${label}: 휴대전화 번호 노출 [${finding.maskedToken}]`;
    case 'email':
      return `${label}: 개인 이메일 노출 [${finding.maskedToken}]`;
    case 'family_event':
      return `${label}: 경조사 성명 노출 [${finding.maskedToken}]`;
    case 'hash_match':
      return `${label}: 해시 비공개 인물 노출 [${finding.maskedToken}]`;
    case 'masked_person':
    default:
      return `${label}: 비공개 인물 성명 노출 [${finding.maskedToken}]`;
  }
}

/**
 * Creates a session-scoped privacy verifier that pre-indexes verifier material
 * and memoizes policy-independent HMAC token lookups across a single verification run.
 */
export function createPrivacyVerifier(
  verifier: PrivacyVerifierMaterial,
): CompiledPrivacyVerifier {
  const emptySet = new Set<string>();
  const bundle = verifier.bundle;
  const bundleExactAliases = bundle
    ? bundle.aliases
        .filter((a) => a.matchMode === 'exact')
        .map((a) => a.alias.trim())
        .filter(Boolean)
    : [];
  const bundleNames = bundle
    ? [...new Set([...collectPersonNames(bundle), ...bundleExactAliases])].sort(
        (a, b) => b.length - a.length,
      )
    : [];
  const bundlePhones = bundle ? collectPersonPhones(bundle) : [];
  const bundleEmails = bundle
    ? collectPersonEmails(bundle).map((raw) => ({ raw, lower: raw.toLowerCase() }))
    : [];
  const hashIndex = verifier.hashIndex;
  const salt = verifier.salt?.trim() || '';
  const hashSet = hashIndex && salt ? new Set(hashIndex.hashes) : null;
  const hmacMatchCache = hashSet ? new Map<string, string | null>() : undefined;

  const verify = (input: VerifyContentPrivacyInput): PrivacyFinding[] => {
    const findings: PrivacyFinding[] = [];
    const segments = extractPrivacySegments(input);
    if (segments.length === 0) return findings;

    const nonFinanceAllowed = resolveAllowedOfficialNames(input.policy, verifier);
    const nonFinanceAllowedNorm = new Set(
      [...nonFinanceAllowed].map((t) => t.normalize('NFC').trim()),
    );

    for (const seg of segments) {
      const line = seg.text;
      const lineNo = seg.line;
      const lowerLine = line.toLowerCase();
      const allowed = seg.inFinanceZone ? emptySet : nonFinanceAllowed;
      const allowedNorm = seg.inFinanceZone ? emptySet : nonFinanceAllowedNorm;
      const seenOnLine = new Set<string>();

      const pushFinding = (finding: PrivacyFinding): void => {
        const key = `${finding.section ?? ''}|${finding.maskedToken}`;
        if (finding.type === 'hash_match' || finding.type === 'finance_context_name') {
          if (seenOnLine.has(key)) return;
        }
        const dedupKey = `${finding.section ?? ''}|${finding.type}|${finding.maskedToken}`;
        if (seenOnLine.has(dedupKey)) return;
        seenOnLine.add(dedupKey);
        seenOnLine.add(key);
        findings.push(finding);
      };

      for (const m of line.matchAll(PHONE_RE)) {
        pushFinding({ line: lineNo, type: 'phone', maskedToken: maskToken(m[0]) });
      }
      for (const m of line.matchAll(PERSONAL_EMAIL_RE)) {
        pushFinding({ line: lineNo, type: 'email', maskedToken: maskToken(m[0]) });
      }
      for (const m of line.matchAll(GENERIC_FAMILY_EVENT_RE)) {
        pushFinding({
          line: lineNo,
          type: 'family_event',
          maskedToken: maskToken(m[0]),
        });
      }

      if (bundle) {
        for (const ph of bundlePhones) {
          if (line.includes(ph)) {
            pushFinding({ line: lineNo, type: 'phone', maskedToken: maskToken(ph) });
          }
        }
        for (const em of bundleEmails) {
          if (lowerLine.includes(em.lower)) {
            pushFinding({ line: lineNo, type: 'email', maskedToken: maskToken(em.raw) });
          }
        }

        // Track matched character ranges so shorter substrings (e.g., 2-char alias inside 3-char name) don't double-fire
        const matchedRanges: Array<[number, number]> = [];
        const overlaps = (start: number, end: number): boolean =>
          matchedRanges.some(([s, e]) => start < e && end > s);

        for (const token of bundleNames) {
          if (!line.includes(token)) continue;
          let searchFrom = 0;
          while (true) {
            const pos = line.indexOf(token, searchFrom);
            if (pos === -1) break;
            const end = pos + token.length;
            searchFrom = pos + 1;

            const prevChar = pos > 0 ? line[pos - 1]! : '';
            const nextChar = end < line.length ? line[end]! : '';
            if (/[가-힣]/.test(prevChar) || /[가-힣]/.test(nextChar)) {
              continue;
            }
            if (overlaps(pos, end)) continue;
            matchedRanges.push([pos, end]);

            if (allowed.has(token)) continue;

            if (seg.inFinanceZone) {
              pushFinding({
                line: lineNo,
                type: 'finance_context_name',
                maskedToken: maskToken(token),
                section: 'finance',
              });
            } else {
              pushFinding({
                line: lineNo,
                type: 'masked_person',
                maskedToken: maskToken(token),
              });
            }
          }
        }
      }

      if (hashIndex && hashSet && salt) {
        const hashHits = scanTextWithHashSet(
          line,
          hashIndex,
          hashSet,
          salt,
          allowedNorm,
          hmacMatchCache,
        );
        for (const hit of hashHits) {
          if (seg.inFinanceZone) {
            pushFinding({
              line: lineNo,
              type: 'finance_context_name',
              maskedToken: hit.maskedToken,
              section: 'finance',
            });
          } else {
            pushFinding({
              line: lineNo,
              type: 'hash_match',
              maskedToken: hit.maskedToken,
            });
          }
        }
      }
    }

    return findings;
  };

  return {
    verify,
    resolveAllowedNames: (policy) => resolveAllowedOfficialNames(policy, verifier),
  };
}

export function policyForDocument(
  doc: Pick<DocumentRecordV3, 'dates' | 'topicIds'>,
  currentYm?: string,
): PrivacyZonePolicy {
  return {
    mode: 'tiered_public_activity',
    refDate: doc.dates.eventOn ?? doc.dates.publishedOn ?? null,
    ...(currentYm ? { currentYm } : {}),
    allowHistoricalOfficials: Boolean(
      !doc.dates.eventOn && doc.topicIds.includes('union-history'),
    ),
  };
}

export function policyForSiteRoute(params: {
  route: string;
  doc?: Pick<DocumentRecordV3, 'dates' | 'topicIds'>;
  currentYm: string;
  allPublicDocOfficialNames: ReadonlySet<string>;
}): PrivacyZonePolicy | null {
  const { route, doc, currentYm, allPublicDocOfficialNames } = params;
  if (
    route === 'index.html' ||
    route.startsWith('accounting/') ||
    route.startsWith('archive/precedents/')
  ) {
    return { mode: 'zero_pii' };
  }
  if (route.startsWith('union/')) {
    return route === 'union/index.html'
      ? { mode: 'active_portal_officials', currentYm }
      : { mode: 'zero_pii' };
  }
  if (route.startsWith('archive/')) {
    const isIndex =
      route === 'archive/index.html' ||
      CATEGORY_REGISTRY.some((c) => route === `${c.directory}/index.html`);
    if (isIndex) {
      return { mode: 'allowlist', allowedNames: allPublicDocOfficialNames };
    }
    return doc
      ? policyForDocument(doc, currentYm)
      : {
          mode: 'tiered_public_activity',
          refDate: null,
          currentYm,
          allowHistoricalOfficials: false,
        };
  }
  return null;
}

export function verifyPublicProjectionTexts(
  verifier: CompiledPrivacyVerifier,
  files: ReadonlyArray<{ label: string; content: string; kind: 'officials' | 'zero_pii' }>,
  officialsJson?: PublicOfficialsJson,
): string[] {
  const errors: string[] = [];
  const allowedAllOfficials = new Set(
    (officialsJson?.officials ?? []).map((o) => o.name).filter(Boolean),
  );
  for (const file of files) {
    const policy: PrivacyZonePolicy =
      file.kind === 'officials'
        ? { mode: 'allowlist', allowedNames: allowedAllOfficials }
        : { mode: 'zero_pii' };
    const findings = verifier.verify({
      format: 'text',
      content: file.content,
      policy,
    });
    for (const f of findings) {
      errors.push(formatPrivacyFinding(file.label, f));
    }
  }
  return errors;
}

function verifyContentPrivacy(
  input: VerifyContentPrivacyInput,
  verifier: PrivacyVerifierMaterial,
): PrivacyFinding[] {
  return createPrivacyVerifier(verifier).verify(input);
}
