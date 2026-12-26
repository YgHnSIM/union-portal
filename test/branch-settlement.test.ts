import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  type BranchSettlement,
  reconcileBranchGrantsWithHq,
  summarizeBranchSettlement,
  validateBranchSettlements,
} from '../src/domain/branch-settlement.js';
import {
  type PublicLedgerJson,
  publicLedgerToEntries,
} from '../src/domain/public-projection.js';
import type { Account, Unit } from '../src/domain/types.js';
import { groupBranchSettlementsForSite } from '../src/site/pages/branch-settlements.js';
import { FileSystemContentSource } from '../src/storage/content-source.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoContentSource = new FileSystemContentSource(REPO_ROOT, { memoize: true });

let cachedMasterConfig: { units: Unit[]; accounts: Account[] } | undefined;
function loadMasterConfig(): { units: Unit[]; accounts: Account[] } {
  if (!cachedMasterConfig) {
    const portalCfg = repoContentSource.loadPortalConfig();
    cachedMasterConfig = { units: portalCfg.units, accounts: portalCfg.coa.accounts };
  }
  return cachedMasterConfig;
}

let cachedSettlements: BranchSettlement[] | undefined;
function getSettlements(units: Unit[], accounts: Account[]): BranchSettlement[] {
  if (!cachedSettlements) {
    cachedSettlements = repoContentSource.loadBranchSettlements(units, accounts);
  }
  return cachedSettlements;
}

test('부평지부 2022~2024년 결산서 JSON이 스키마·1원 검산·이월 연속성·COA 매핑을 통과한다', () => {
  const { units, accounts } = loadMasterConfig();
  const settlements = getSettlements(units, accounts);
  assert.equal(settlements.length, 3);

  const byYear = new Map(settlements.map((s) => [s.year, summarizeBranchSettlement(s)]));
  const s2022 = byYear.get(2022)!;
  const s2023 = byYear.get(2023)!;
  const s2024 = byYear.get(2024)!;

  assert.equal(s2022.carryOver, 3501);
  assert.equal(s2022.grantsTotal, 1984000);
  assert.equal(s2022.currentIncome, 3494340);
  assert.equal(s2022.endingBalance, 536321);

  assert.equal(s2023.carryOver, 536321);
  assert.equal(s2023.grantsTotal, 2756000);
  assert.equal(s2023.currentIncome, 3513770);
  assert.equal(s2023.endingBalance, 672991);

  assert.equal(s2024.carryOver, 672991);
  assert.equal(s2024.grantsTotal, 2880000);
  assert.equal(s2024.currentIncome, 3412940);
  assert.equal(s2024.endingBalance, 712991);

  assert.equal(s2023.doubleCountRiskTotal, 700000);
  assert.equal(s2024.doubleCountRiskTotal, 100000);
});

test('부평지부 2022~2024년 결산서와 본조 공개 원장의 교부금 교차대조 결과가 정확하다', () => {
  const { units, accounts } = loadMasterConfig();
  const settlements = getSettlements(units, accounts);
  const bpUnit = units.find((u) => u.code === 'BP')!;

  const pubLedger = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, 'data', 'public', 'ledger_public.json'), 'utf8'),
  ) as PublicLedgerJson;
  const unitByName = new Map<string, Unit>();
  for (const u of units) {
    unitByName.set(u.shortName, u);
    unitByName.set(u.officialName, u);
    unitByName.set(u.code, u);
  }
  const entries = publicLedgerToEntries(pubLedger, unitByName);

  const r2022 = reconcileBranchGrantsWithHq(
    settlements.find((s) => s.year === 2022)!,
    entries,
    bpUnit,
  );
  assert.equal(r2022.hasHqData, false);
  assert.equal(r2022.branchTotal, 1984000);

  const r2023 = reconcileBranchGrantsWithHq(
    settlements.find((s) => s.year === 2023)!,
    entries,
    bpUnit,
  );
  assert.equal(r2023.hasHqData, true);
  assert.equal(r2023.hqTotal, 2872000);
  assert.equal(r2023.branchTotal, 2756000);
  assert.equal(r2023.diffTotal, -116000);
  assert.equal(r2023.matchedMonths, 11);
  assert.equal(r2023.mismatchedMonths, 1);
  assert.equal(r2023.months.find((m) => m.month === 2)?.diffAmount, -116000);

  const r2024 = reconcileBranchGrantsWithHq(
    settlements.find((s) => s.year === 2024)!,
    entries,
    bpUnit,
  );
  assert.equal(r2024.hasHqData, true);
  assert.equal(r2024.hqTotal, 2872000);
  assert.equal(r2024.branchTotal, 2880000);
  assert.equal(r2024.diffTotal, 8000);
  assert.equal(r2024.matchedMonths, 11);
  assert.equal(r2024.mismatchedMonths, 1);
  assert.equal(r2024.months.find((m) => m.month === 1)?.diffAmount, 8000);
});

test('세입·세출 오차, 이월 단절, 미등록 COA 매핑을 정확히 검출한다', () => {
  const { units, accounts } = loadMasterConfig();
  const base: BranchSettlement = {
    id: 'BP-2023',
    unitCode: 'BP',
    year: 2023,
    title: '테스트 결산 2023',
    period: { from: '2023-01-01', to: '2023-12-31' },
    visibility: 'public',
    sourceFormat: 'annual_summary_pdf',
    sourceNote: '테스트',
    reportedTotals: { revenue: 100001, expenditure: 40001 },
    income: {
      carryOver: { amount: 10000, reportedLabel: '통장이월' },
      grantsMonthly: [{ month: 1, amount: 90000 }],
      donations: { amount: 0 },
      interestAndOther: { amount: 0 },
    },
    expenses: [
      {
        legacyGroup: '활동비',
        legacyItem: '간담회',
        amount: 40000,
        note: '',
        mappedCoa: {
          gwan: '없는관',
          hang: '없는항',
          mok: '없는목',
          confidence: 'exact',
        },
      },
    ],
    reconciliationNotes: [],
  };

  const nextYear: BranchSettlement = {
    ...base,
    id: 'BP-2024',
    year: 2024,
    title: '테스트 결산 2024',
    period: { from: '2024-01-01', to: '2024-12-31' },
    reportedTotals: { revenue: 50000, expenditure: 20000 },
    income: {
      carryOver: { amount: 50000, reportedLabel: '통장이월' },
      grantsMonthly: [],
      donations: { amount: 0 },
      interestAndOther: { amount: 0 },
    },
    expenses: [
      {
        legacyGroup: '행사비',
        legacyItem: '복날',
        amount: 20000,
        note: '',
        mappedCoa: {
          gwan: '조합원복지·연대비',
          hang: '명절·기념일',
          mok: '복날·계절 이벤트',
          confidence: 'exact',
        },
      },
    ],
  };

  const res = validateBranchSettlements([base, nextYear], units, accounts);
  assert.ok(res.errors.some((e) => e.includes('Revenue mismatch')));
  assert.ok(res.errors.some((e) => e.includes('Expenditure mismatch')));
  assert.ok(res.errors.some((e) => e.includes('Invalid mappedCoa')));
  assert.ok(res.errors.some((e) => e.includes('Carry-over continuity mismatch')));
});

test('internal_only 결산서는 공개 그룹에서 제외되고 unlisted는 비목록 처리된다', () => {
  const { units, accounts } = loadMasterConfig();
  const settlements = repoContentSource.loadBranchSettlements(units, accounts);

  const internalOnly = settlements.map((s) => ({
    ...s,
    visibility: 'internal_only' as const,
  }));
  assert.equal(groupBranchSettlementsForSite(internalOnly, [], units).length, 0);

  const unlistedOnly = settlements.map((s) => ({
    ...s,
    visibility: 'unlisted' as const,
  }));
  const groups = groupBranchSettlementsForSite(unlistedOnly, [], units);
  assert.equal(groups.length, 1);
  assert.equal(groups[0]!.isPublicListed, false);
});
