import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHtmlDocument } from '../src/domain/html-ast.js';
import { DEFAULT_STRIP_TOKENS } from '../src/domain/person-normalizer.js';
import {
  computePrivacyHashes,
  createPrivacyVerifier,
  policyForDocument,
  policyForSiteRoute,
  sanitizeLedgerRecords,
  verifyPublicProjectionTexts,
} from '../src/domain/privacy.js';
import type { DirectoryBundle, LedgerEntry } from '../src/domain/types.js';

function makePrivacyBundle(): DirectoryBundle {
  return {
    people: [
      {
        personId: 'M-9001',
        kind: 'member',
        name: '홍길동',
        phone: '010-0000-0000',
        email: 'hong@example.org',
        status: 'active',
        note: '',
      },
      {
        personId: 'M-9002',
        kind: 'member',
        name: '김철수',
        phone: '',
        email: '',
        status: 'active',
        note: '',
      },
      {
        personId: 'M-9003',
        kind: 'member',
        name: '박민수',
        phone: '',
        email: '',
        status: 'active',
        note: '',
      },
      {
        personId: 'E-9001',
        kind: 'external',
        name: '이영희',
        phone: '',
        email: '',
        status: 'active',
        note: '',
      },
    ],
    members: [
      {
        personId: 'M-9001',
        kind: 'member',
        name: '홍길동',
        phone: '010-0000-0000',
        email: 'hong@example.org',
        status: 'active',
        note: '',
        unitCode: 'HQ',
        birthDate: '900101',
        shift: '주간',
        employmentType: '공무직',
        firstJoinedOn: '2025-01-01',
        joinedOn: '2025-01-01',
        leftOn: '',
        memberWish: '',
        applicationDocKey: '',
      },
      {
        personId: 'M-9002',
        kind: 'member',
        name: '김철수',
        phone: '',
        email: '',
        status: 'active',
        note: '',
        unitCode: 'AY',
        birthDate: '',
        shift: '',
        employmentType: '공무직',
        firstJoinedOn: '2025-01-01',
        joinedOn: '2025-01-01',
        leftOn: '',
        memberWish: '',
        applicationDocKey: '',
      },
      {
        personId: 'M-9003',
        kind: 'member',
        name: '박민수',
        phone: '',
        email: '',
        status: 'active',
        note: '',
        unitCode: 'BP',
        birthDate: '',
        shift: '',
        employmentType: '공무직',
        firstJoinedOn: '2025-01-01',
        joinedOn: '2025-01-01',
        leftOn: '',
        memberWish: '',
        applicationDocKey: '',
      },
    ],
    externals: [
      {
        personId: 'E-9001',
        kind: 'external',
        name: '이영희',
        phone: '',
        email: '',
        status: 'active',
        note: '',
        org: '교섭대표노조',
        category: '연대노조',
      },
    ],
    membershipEvents: [],
    memberDocuments: [],
    aliases: [
      {
        alias: '박 반장',
        personId: 'M-9003',
        matchMode: 'exact',
        note: '',
      },
    ],
    roles: [
      {
        roleId: 'R-9001',
        personId: 'M-9001',
        org: '본조',
        title: '위원장',
        publicDisclosure: 'public_official',
        validFrom: '2025-01',
        validTo: '2026-08',
        isPrimary: true,
      },
      {
        roleId: 'R-9002',
        personId: 'M-9002',
        org: '안양지부',
        title: '소통간사',
        publicDisclosure: 'masked',
        validFrom: null,
        validTo: null,
        isPrimary: true,
      },
      {
        roleId: 'R-9003',
        personId: 'E-9001',
        org: '교섭대표노조',
        title: '위원장',
        publicDisclosure: 'public_official',
        validFrom: null,
        validTo: null,
        isPrimary: true,
      },
    ],
    stripTokens: DEFAULT_STRIP_TOKENS,
    privacy: {
      forbiddenNames: ['홍길동', '김철수', '박민수', '이영희', '박 반장'],
      targetMask: { 김철수: '조합원' },
      exactNoteReplacements: { '김철수 모친상 조의금': '조합원 경조사(안물)' },
    },
    idToName: {
      'M-9001': '홍길동',
      'M-9002': '김철수',
      'M-9003': '박민수',
      'E-9001': '이영희',
    },
  };
}

test('시점별 public_disclosure 판정 (임기 전·중·후) 및 포털 임원 scope 일관성', () => {
  const bundle = makePrivacyBundle();
  const verifier = createPrivacyVerifier({ bundle });
  const allowedBefore = verifier.resolveAllowedNames({
    mode: 'tiered_public_activity',
    refDate: '2024-12-15',
  });
  const allowedDuring = verifier.resolveAllowedNames({
    mode: 'tiered_public_activity',
    refDate: '2026-05-01',
  });
  const allowedAfter = verifier.resolveAllowedNames({
    mode: 'tiered_public_activity',
    refDate: '2026-09-01',
  });
  assert.equal(allowedBefore.has('홍길동'), false);
  assert.equal(allowedDuring.has('홍길동'), true);
  assert.equal(allowedAfter.has('홍길동'), false);
  assert.equal(allowedDuring.has('김철수'), false);
  assert.equal(allowedDuring.has('이영희'), true);

  // active_portal_officials excludes external_rep/staff_rotating/other and includes external auditor
  const portalBundle: DirectoryBundle = {
    ...bundle,
    people: [
      ...bundle.people,
      {
        personId: 'E-9002',
        kind: 'external',
        name: '박민수',
        phone: '',
        email: '',
        status: 'active',
        note: '',
      },
    ],
    roles: [
      ...bundle.roles,
      {
        roleId: 'R-9004',
        personId: 'E-9002',
        roleScope: 'auditor',
        org: '외부회계법인',
        title: '외부감사',
        publicDisclosure: 'public_official',
        validFrom: '2025-01',
        validTo: null,
        isPrimary: true,
      },
    ],
  };
  const portalAllowed = createPrivacyVerifier({ bundle: portalBundle }).resolveAllowedNames({
    mode: 'active_portal_officials',
    currentYm: '2026-05',
  });
  assert.equal(portalAllowed.has('홍길동'), true);
  assert.equal(portalAllowed.has('박민수'), true);
  assert.equal(portalAllowed.has('이영희'), false);
  assert.equal(portalAllowed.has('김철수'), false);
});

test('sanitizeLedgerRecords는 target/note/memo에서 개인 실명을 비식별 처리한다', () => {
  const bundle = makePrivacyBundle();
  const raw: LedgerEntry[] = [
    {
      txId: 'HQ-2026-901',
      unitCode: 'HQ',
      unitName: '본부',
      year: 2026,
      ym: '2026-05',
      date: '2026-05-10',
      gubun: '지출',
      gwan: '조합원복지·연대비',
      hang: '경조·예우',
      mok: '조합원·임원 경조사',
      expType: '경조금·화환',
      fund: '일반회계',
      target: '김철수 님',
      attrYm: '2026-05',
      inc: 0,
      exp: 100000,
      unitBal: 100000,
      note: '김철수님 모친상 조의금',
      memo: '이영희 찬조 확인',
    },
  ];
  const clean = sanitizeLedgerRecords(raw, bundle);
  assert.equal(clean[0]!.target, '조합원');
  assert.equal(clean[0]!.note, '조합원 경조사(안물)');
  assert.equal(clean[0]!.memo, '관계자 찬조 확인');
});

test('verifyContentPrivacy는 공적 문맥의 현임 공식 직무자·외부 공적 대표자는 허용하고, 소통간사·재정문맥 내 임원은 차단한다', () => {
  const bundle = makePrivacyBundle();
  const doc = `---
id: "mom:202605"
---
# 2026년 5월 운영위원회 회의록
- 참석자: 홍길동(위원장), 김철수(소통간사), 이영희(교섭대표노조 위원장)
## 2. 재정 현황 보고
- 특별 찬조: 홍길동 전 위원장 200,000원 입금
`;
  const findings = createPrivacyVerifier({ bundle }).verify({
    format: 'markdown',
    content: doc,
    policy: { mode: 'tiered_public_activity', refDate: '2026-05-10' },
  });
  assert.equal(findings.length, 2);
  assert.equal(findings[0]!.type, 'masked_person');
  assert.equal(findings[1]!.type, 'finance_context_name');
});

test('HMAC-SHA256 해시 인덱스가 원문 실명·별칭·전화번호 유출을 탐지하고 정제본은 통과한다', () => {
  const bundle = makePrivacyBundle();
  const salt = 'test-salt-secret-value';
  const index = computePrivacyHashes(bundle, salt);

  const hashVerifier = createPrivacyVerifier({ hashIndex: index, salt });
  const leaked = hashVerifier.verify({
    format: 'text',
    content: '참석자 박 반장 연락처 010-0000-0000 및 김철수',
    policy: { mode: 'zero_pii' },
  });
  assert.ok(leaked.length >= 3);

  const clean = hashVerifier.verify({
    format: 'text',
    content: '참석자 위원장 1명 및 소통간사 1명',
    policy: { mode: 'zero_pii' },
  });
  assert.equal(clean.length, 0);
});


test('verifyContentPrivacy는 HTML data-privacy-zone="finance" 내부 임원도 차단하고 연혁 문서에 allowHistoricalOfficials를 허용한다', () => {
  const bundle = makePrivacyBundle();
  const retiredBundle: DirectoryBundle = {
    ...bundle,
    roles: [
      {
        roleId: 'R-9009',
        personId: 'M-9001',
        org: '본조',
        title: '초대 위원장',
        publicDisclosure: 'public_official',
        validFrom: '2018-01',
        validTo: '2020-12',
        isPrimary: true,
      },
    ],
  };

  const html = `<article>
    <p>행사 인사말: 홍길동 초대 위원장</p>
    <section data-privacy-zone="finance">
      <p>전달 금액: 홍길동 찬조 100,000원</p>
    </section>
  </article>`;

  const retiredVerifier = createPrivacyVerifier({ bundle: retiredBundle });
  const defaultFindings = retiredVerifier.verify({
    format: 'html',
    content: html,
    policy: {
      mode: 'tiered_public_activity',
      refDate: '2026-05-10',
      allowHistoricalOfficials: false,
    },
  });
  // Outside finance zone fails as masked_person when retired & !allowHistoricalOfficials, inside fails as finance_context_name
  assert.ok(defaultFindings.some((f) => f.type === 'masked_person'));
  assert.ok(defaultFindings.some((f) => f.type === 'finance_context_name'));

  const historyFindings = retiredVerifier.verify({
    format: 'html',
    content: html,
    policy: {
      mode: 'tiered_public_activity',
      refDate: '2026-05-10',
      allowHistoricalOfficials: true,
    },
  });
  assert.equal(historyFindings.length, 1);
  assert.equal(historyFindings[0]!.type, 'finance_context_name');
});

test('verifyContentPrivacy는 HTML 제목 기반 재정 구역·DB 연락처·한글 경계·exact 별칭 및 로컬/CI 해시 일관성을 검증한다', () => {
  const base = makePrivacyBundle();
  const bundle: DirectoryBundle = {
    ...base,
    aliases: [
      ...base.aliases,
      {
        alias: '홍 위원장',
        personId: 'M-9001',
        matchMode: 'exact',
        note: '',
      },
    ],
  };
  const salt = 'parity-test-salt';
  const hashIndex = computePrivacyHashes(bundle, salt);
  const officialsJson = {
    officials: [
      {
        roleId: 'R-9001',
        personId: 'M-9001',
        kind: 'member' as const,
        roleScope: 'executive' as const,
        termLabel: '제3기',
        sortOrder: 10,
        name: '홍길동',
        org: '본조',
        title: '위원장',
        memberUnitCode: 'HQ',
        memberUnitName: '본조',
        validFrom: '2025-01',
        validTo: '2026-08',
        isPrimary: true,
      },
    ],
  };

  // 1. Heading-based HTML finance section WITHOUT data-privacy-zone attribute
  const headingFinanceHtml = `<article>
    <section>
      <h2>행사 안내</h2>
      <p>인사말: 홍길동 (홍 위원장)</p>
    </section>
    <section>
      <h2>재정 현황</h2>
      <p>찬조 내역: 홍길동 100,000원</p>
    </section>
  </article>`;
  const localVerifier = createPrivacyVerifier({ bundle });
  const localFindings = localVerifier.verify({
    format: 'html',
    content: headingFinanceHtml,
    policy: { mode: 'tiered_public_activity', refDate: '2026-05-01' },
  });
  assert.equal(localFindings.length, 1);
  assert.equal(localFindings[0]!.type, 'finance_context_name');
  assert.equal(localFindings[0]!.section, 'finance');

  // 2. Local bundle vs CI hash+officials parity on zero_pii and tiered_public_activity
  const sampleHtml = '<article><p>참석자 홍길동, 김철수</p></article>';
  const localTiered = localVerifier.verify({
    format: 'html',
    content: sampleHtml,
    policy: { mode: 'tiered_public_activity', refDate: '2026-05-01' },
  });
  const ciTiered = createPrivacyVerifier({ officialsJson, hashIndex, salt }).verify({
    format: 'html',
    content: sampleHtml,
    policy: { mode: 'tiered_public_activity', refDate: '2026-05-01' },
  });
  assert.deepEqual(
    localTiered.map((f) => f.maskedToken),
    ciTiered.map((f) => f.maskedToken),
  );

  // 3. DB-registered non-generic email & phone detected, Hangul word-edge avoids longer word false positive
  const contactText = '{"target":"홍길동","memo":"박홍길동님은 별개 단어","contact":"hong@example.org 010-0000-0000"}';
  const textFindings = localVerifier.verify({
    format: 'text',
    content: contactText,
    policy: { mode: 'zero_pii' },
  });
  assert.ok(textFindings.some((f) => f.type === 'phone'));
  assert.ok(textFindings.some((f) => f.type === 'email'));
  assert.equal(
    textFindings.filter((f) => f.type === 'masked_person').length,
    1,
    'JSON 내 단독 홍길동만 탐지하고 박홍길동님은 한글 경계로 제외해야 합니다.',
  );

  // 4. exact alias of active official is blocked inside finance zone
  const aliasFinance = localVerifier.verify({
    format: 'html',
    content: '<section><h2>지출 내역</h2><p>홍 위원장 실비</p></section>',
    policy: { mode: 'tiered_public_activity', refDate: '2026-05-01' },
  });
  assert.equal(aliasFinance.length, 1);
  assert.equal(aliasFinance[0]!.type, 'finance_context_name');
});

test('createPrivacyVerifier 세션 메모이제이션과 단일 parseHtmlDocument AST 재사용이 정책별 결과를 동일하게 보장한다', () => {
  const bundle = makePrivacyBundle();
  const salt = 'session-cache-salt-9999';
  const hashIndex = computePrivacyHashes(bundle, salt);
  const officialsJson = {
    officials: [
      {
        roleId: 'R-9001',
        personId: 'M-9001',
        kind: 'member' as const,
        roleScope: 'executive' as const,
        name: '홍길동',
        org: '본조',
        title: '위원장',
        memberUnitCode: 'AY',
        memberUnitName: '안양지부',
        validFrom: '2025-01',
        validTo: null,
        isPrimary: true,
      },
    ],
  };

  const html = `<!DOCTYPE html><html><head><meta name="description" content="회의록 요약"></head><body>
    <p>위원장 홍길동 발언 및 김철수 언급</p>
    <section data-privacy-zone="finance"><p>홍길동 실비 30,000원</p></section>
  </body></html>`;
  const { ast, parseErrors } = parseHtmlDocument(html, { includeLocations: true });
  assert.equal(parseErrors.length, 0);

  const session = createPrivacyVerifier({ officialsJson, hashIndex, salt });

  // 1st call: tiered policy allows 홍길동 outside finance zone, blocks 김철수 & finance-zone 홍길동
  const tieredFromSession = session.verify({
    format: 'html',
    content: html,
    parsedAst: ast,
    policy: { mode: 'tiered_public_activity', refDate: '2026-05-01' },
  });
  const tieredOneShot = createPrivacyVerifier({ officialsJson, hashIndex, salt }).verify({
    format: 'html',
    content: html,
    policy: { mode: 'tiered_public_activity', refDate: '2026-05-01' },
  });
  assert.deepEqual(tieredFromSession, tieredOneShot);

  // 2nd call on same session with zero_pii MUST NOT be poisoned by prior allowlist (홍길동 outside finance must fire!)
  const zeroPiiFromSession = session.verify({
    format: 'html',
    content: html,
    parsedAst: ast,
    policy: { mode: 'zero_pii' },
  });
  assert.ok(
    zeroPiiFromSession.some((f) => f.type === 'hash_match' && f.maskedToken === '홍*동'),
    '세션 캐시가 이전 tiered 허용 정책에 오염되지 않고 zero_pii에서 홍길동을 탐지해야 합니다.',
  );
  assert.ok(
    zeroPiiFromSession.some((f) => f.type === 'hash_match' && f.maskedToken === '김*수'),
  );
  assert.ok(
    zeroPiiFromSession.some(
      (f) => f.type === 'finance_context_name' && f.maskedToken === '홍*동',
    ),
  );
});

test('policyForDocument, policyForSiteRoute, verifyPublicProjectionTexts가 라우트별 프라이버시 정책을 일관되게 계산한다', () => {
  const historyDoc = {
    dates: { publishedOn: '2026-05-01', modifiedOn: '2026-05-01', reviewedOn: '2026-05-01' },
    topicIds: ['union-history'],
  };
  const eventDoc = {
    dates: {
      publishedOn: '2026-05-01',
      modifiedOn: '2026-05-01',
      reviewedOn: '2026-05-01',
      eventOn: '2026-04-20',
    },
    topicIds: ['union-history'],
  };
  assert.deepEqual(policyForDocument(historyDoc, '2026-05'), {
    mode: 'tiered_public_activity',
    refDate: '2026-05-01',
    currentYm: '2026-05',
    allowHistoricalOfficials: true,
  });
  assert.deepEqual(policyForDocument(eventDoc, '2026-05'), {
    mode: 'tiered_public_activity',
    refDate: '2026-04-20',
    currentYm: '2026-05',
    allowHistoricalOfficials: false,
  });

  const allowedSet = new Set(['홍길동']);
  assert.equal(
    policyForSiteRoute({ route: 'index.html', currentYm: '2026-05', allPublicDocOfficialNames: allowedSet })?.mode,
    'zero_pii',
  );
  assert.equal(
    policyForSiteRoute({ route: 'union/index.html', currentYm: '2026-05', allPublicDocOfficialNames: allowedSet })?.mode,
    'active_portal_officials',
  );
  assert.equal(
    policyForSiteRoute({ route: 'union/bylaws.html', currentYm: '2026-05', allPublicDocOfficialNames: allowedSet })?.mode,
    'zero_pii',
  );
  assert.equal(
    policyForSiteRoute({ route: 'archive/mom/index.html', currentYm: '2026-05', allPublicDocOfficialNames: allowedSet })?.mode,
    'allowlist',
  );
  assert.equal(
    policyForSiteRoute({ route: 'archive/precedents/sample.html', currentYm: '2026-05', allPublicDocOfficialNames: allowedSet })?.mode,
    'zero_pii',
  );
  assert.equal(
    policyForSiteRoute({ route: 'archive/mom/202605.html', doc: eventDoc, currentYm: '2026-05', allPublicDocOfficialNames: allowedSet })?.mode,
    'tiered_public_activity',
  );

  const bundle = makePrivacyBundle();
  const verifier = createPrivacyVerifier({ bundle });
  const officialsJson = {
    officials: [
      {
        roleId: 'R-9001',
        personId: 'M-9001',
        kind: 'member' as const,
        roleScope: 'executive' as const,
        name: '홍길동',
        org: '본조',
        title: '위원장',
        memberUnitCode: 'HQ',
        memberUnitName: '본조',
        validFrom: '2025-01',
        validTo: null,
        isPrimary: true,
      },
    ],
  };
  const errs = verifyPublicProjectionTexts(
    verifier,
    [
      { label: 'public_officials.json', content: '{"name":"홍길동"}', kind: 'officials' },
      { label: 'ledger_public.json', content: '{"note":"홍길동"}', kind: 'zero_pii' },
    ],
    officialsJson,
  );
  assert.equal(errs.length, 1);
  assert.match(errs[0]!, /ledger_public\.json/);
});
