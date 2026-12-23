import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BRANCH_GRANT_MOK,
  DUES_GWAN,
  buildMonthlyBalanceSeries,
  computePeriodBalanceSnapshot,
  isBranchGrantOut,
  isDuesIncome,
  summarizeByFund,
  summarizeDuesAndGrants,
  summarizeExpenses,
  summarizePeriod,
  summarizePeriodActivities,
  validateLedgerRecords,
} from '../src/domain/accounting.js';
import type { Account, LedgerEntry } from '../src/domain/types.js';

const ACCOUNTS: Account[] = [
  {
    category: '기초이월',
    gwan: '기초이월',
    hang: '기초이월',
    mok: '전년도 이월잔액',
    description: '',
  },
  {
    category: '수입',
    gwan: '조합비수입',
    hang: '정기조합비',
    mok: '공무직 조합비',
    description: '',
  },
  {
    category: '지출',
    gwan: '운영비',
    hang: '회의비',
    mok: '정기 운영위원회',
    description: '',
  },
  {
    category: '내부이전',
    gwan: '내부이전',
    hang: '정기교부금',
    mok: '지부 교부금',
    description: '',
  },
];

function makeEntry(overrides: Partial<LedgerEntry>): LedgerEntry {
  return {
    txId: 'HQ-2026-001',
    unitCode: 'HQ',
    unitName: '본부',
    year: 2026,
    ym: '2026-01',
    date: '2026-01-01',
    gubun: '수입',
    gwan: '조합비수입',
    hang: '정기조합비',
    mok: '공무직 조합비',
    expType: '',
    fund: '일반회계',
    target: '조합원',
    attrYm: '2026-01',
    inc: 0,
    exp: 0,
    unitBal: 0,
    note: '',
    memo: '',
    ...overrides,
  };
}

test('정상 원장은 COA 및 잔액 검증을 통과하고 내부이전을 상계 집계한다', () => {
  const entries: LedgerEntry[] = [
    makeEntry({
      txId: 'HQ-2026-001',
      gubun: '기초이월',
      gwan: '기초이월',
      hang: '기초이월',
      mok: '전년도 이월잔액',
      inc: 100000,
      unitBal: 100000,
    }),
    makeEntry({
      txId: 'HQ-2026-002',
      gubun: '수입',
      inc: 50000,
      unitBal: 150000,
    }),
    makeEntry({
      txId: 'HQ-2026-003',
      gubun: '내부이전(전출)',
      gwan: '내부이전',
      hang: '정기교부금',
      mok: '지부 교부금',
      exp: 30000,
      unitBal: 120000,
    }),
    makeEntry({
      txId: 'AY-2026-001',
      unitCode: 'AY',
      unitName: '안물',
      gubun: '내부이전(전입)',
      gwan: '내부이전',
      hang: '정기교부금',
      mok: '지부 교부금',
      inc: 30000,
      unitBal: 30000,
    }),
    makeEntry({
      txId: 'AY-2026-002',
      unitCode: 'AY',
      unitName: '안물',
      gubun: '지출',
      gwan: '운영비',
      hang: '회의비',
      mok: '정기 운영위원회',
      exp: 10000,
      unitBal: 20000,
    }),
  ];

  const val = validateLedgerRecords(entries, ACCOUNTS);
  assert.deepEqual(val.errors, []);
  assert.deepEqual(val.unitBalances, { 본부: 120000, 안물: 20000 });

  const sum = summarizePeriod(entries);
  assert.equal(sum.op, 100000);
  assert.equal(sum.inc, 50000);
  assert.equal(sum.exp, 10000);
  assert.equal(sum.trNet, 0);
  assert.equal(sum.net, 40000);
});

test('미등록 COA, 누적잔액 불일치, 엑셀 수식 오류를 검출한다', () => {
  const entries: LedgerEntry[] = [
    makeEntry({
      txId: 'HQ-2026-001',
      gwan: '없는관',
      inc: 1000,
      unitBal: 9999,
      note: '#REF! 오류',
    }),
  ];
  const val = validateLedgerRecords(entries, ACCOUNTS);
  assert.equal(val.errors.length, 3);
});

test('조합비·교부금 판정 헬퍼는 관 기준으로 신규 조합비 목을 포함하고 내부이전(전입)을 교부금 지출에서 제외한다', () => {
  const duesOld = makeEntry({
    txId: 'HQ-2026-010',
    gubun: '수입',
    gwan: DUES_GWAN,
    mok: '공무직 조합비',
    inc: 50000,
  });
  const duesNew = makeEntry({
    txId: 'HQ-2026-011',
    gubun: '수입',
    gwan: DUES_GWAN,
    mok: '특별촉탁 조합비',
    inc: 20000,
  });
  const otherInc = makeEntry({
    txId: 'HQ-2026-012',
    gubun: '수입',
    gwan: '기타수입',
    mok: '이자수입',
    inc: 5000,
  });
  const grantOut = makeEntry({
    txId: 'HQ-2026-013',
    gubun: '내부이전(전출)',
    gwan: '내부이전',
    hang: '정기교부금',
    mok: BRANCH_GRANT_MOK,
    exp: 30000,
  });
  const grantIn = makeEntry({
    txId: 'AY-2026-013',
    unitCode: 'AY',
    unitName: '안물',
    gubun: '내부이전(전입)',
    gwan: '내부이전',
    hang: '정기교부금',
    mok: BRANCH_GRANT_MOK,
    inc: 30000,
  });

  assert.equal(isDuesIncome(duesOld), true);
  assert.equal(isDuesIncome(duesNew), true);
  assert.equal(isDuesIncome(otherInc), false);
  assert.equal(isBranchGrantOut(grantOut), true);
  assert.equal(isBranchGrantOut(grantIn), false);

  const dg = summarizeDuesAndGrants([duesOld, duesNew, otherInc, grantOut, grantIn]);
  assert.deepEqual(dg, { dues: 70000, grants: 30000 });
});

test('기간 스냅샷과 월별 롤링 잔액 시리즈는 기초이월·내부이전·이월차액을 반영해 연속성을 유지한다', () => {
  const entries: LedgerEntry[] = [
    makeEntry({
      txId: 'HQ-2026-101',
      ym: '2026-01',
      gubun: '기초이월',
      gwan: '기초이월',
      hang: '기초이월',
      mok: '전년도 이월잔액',
      inc: 100000,
    }),
    makeEntry({
      txId: 'HQ-2026-102',
      ym: '2026-01',
      gubun: '수입',
      inc: 50000,
    }),
    makeEntry({
      txId: 'HQ-2026-103',
      ym: '2026-02',
      gubun: '내부이전(전출)',
      gwan: '내부이전',
      hang: '정기교부금',
      mok: BRANCH_GRANT_MOK,
      exp: 30000,
    }),
    makeEntry({
      txId: 'HQ-2026-104',
      ym: '2026-02',
      gubun: '이월차액',
      gwan: '이월차액',
      hang: '이월차액',
      mok: '조정',
      inc: 2000,
    }),
    makeEntry({
      txId: 'HQ-2026-105',
      ym: '2026-03',
      gubun: '지출',
      gwan: '운영비',
      hang: '회의비',
      mok: '정기 운영위원회',
      exp: 12000,
    }),
  ];

  const series = buildMonthlyBalanceSeries(entries, ['2026-01', '2026-02', '2026-03']);
  assert.equal(series.length, 3);
  assert.equal(series[0]!.openingBalance, 100000);
  assert.equal(series[0]!.closingBalance, 150000);
  assert.equal(series[1]!.openingBalance, 150000);
  assert.equal(series[1]!.summary.net, -28000);
  assert.equal(series[1]!.closingBalance, 122000);
  assert.equal(series[2]!.openingBalance, 122000);
  assert.equal(series[2]!.closingBalance, 110000);

  const febSnap = computePeriodBalanceSnapshot(
    entries,
    (r) => r.ym === '2026-02',
    (r) => r.ym < '2026-02',
  );
  assert.equal(febSnap.priorBalance, 150000);
  assert.equal(febSnap.openingBalance, 150000);
  assert.equal(febSnap.closingBalance, 122000);

  assert.deepEqual(buildMonthlyBalanceSeries(entries, []), []);
});

test('지출 분해·기간 활동 집계·재원별 요약 헬퍼가 정확한 순위, 비중, 정렬을 반환한다', () => {
  const entries: LedgerEntry[] = [
    makeEntry({
      txId: 'HQ-2026-201',
      gubun: '기초이월',
      gwan: '기초이월',
      hang: '기초이월',
      mok: '전년도 이월잔액',
      inc: 50000,
    }),
    makeEntry({
      txId: 'HQ-2026-202',
      gubun: '수입',
      gwan: DUES_GWAN,
      mok: '공무직 조합비',
      fund: '일반회계',
      inc: 100000,
    }),
    makeEntry({
      txId: 'HQ-2026-203',
      gubun: '지출',
      gwan: '운영비',
      hang: '회의비',
      mok: '정기 운영위원회',
      expType: '식대',
      fund: '일반회계',
      exp: 60000,
    }),
    makeEntry({
      txId: 'HQ-2026-204',
      gubun: '지출',
      gwan: '조합원복지·연대비',
      hang: '경조',
      mok: '경조사',
      expType: '화환',
      fund: '특별회계',
      exp: 40000,
    }),
  ];

  const mokOnly = summarizeExpenses(entries, { mokLabelStyle: 'mok_only', topMokLimit: 1 });
  assert.equal(mokOnly.totalExpense, 100000);
  assert.equal(mokOnly.byMok.length, 1);
  assert.equal(mokOnly.byMok[0]!.label, '정기 운영위원회');
  assert.equal(mokOnly.byMok[0]!.pct, 60);
  assert.equal(mokOnly.byMok[0]!.gwan, '운영비');
  assert.equal(mokOnly.byGwan.length, 2);
  assert.equal(mokOnly.byExpType[0]!.label, '식대');

  const mokWithGwan = summarizeExpenses(entries, { mokLabelStyle: 'mok_with_gwan' });
  assert.equal(mokWithGwan.byMok[0]!.label, '정기 운영위원회 (운영비)');
  assert.equal(mokWithGwan.byMok[1]!.label, '경조사 (조합원복지·연대비)');

  const acts = summarizePeriodActivities(entries);
  assert.equal(acts.length, 3);
  assert.ok(acts.every((a) => a.gubun !== '기초이월'));
  assert.equal(acts[0]!.gubun, '수입');
  assert.equal(acts[1]!.gubun, '지출');
  assert.equal(acts[2]!.gubun, '지출');
  assert.ok(acts[1]!.gwan.localeCompare(acts[2]!.gwan) <= 0);

  const funds = summarizeByFund(entries, ['일반회계', '특별회계']);
  assert.equal(funds[0]!.fund, '일반회계');
  assert.equal(funds[0]!.externalDiff, 40000);
  assert.equal(funds[1]!.fund, '특별회계');
  assert.equal(funds[1]!.externalDiff, -40000);
});
