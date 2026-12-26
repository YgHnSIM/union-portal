import { compileJsonSchema } from './schema-validator.js';
import type { Account, DocVisibility, LedgerEntry, Unit } from './types.js';

export type BranchSettlementSourceFormat =
  | 'annual_summary_pdf'
  | 'annual_summary_sheet'
  | 'annual_summary_doc';

export type BranchLegacyExpenseGroup = '활동비' | '행사비' | '예비비' | '기타';
export type CoaMappingConfidence = 'exact' | 'approximate' | 'mixed';
export type ReconciliationScope = 'grant_diff' | 'double_count' | 'period_note' | 'typo_note';
export type ReconciliationStatus = 'unverified' | 'explained' | 'resolved';

export interface BranchGrantMonthlyRow {
  month: number;
  amount: number;
  note?: string;
  attrYm?: string;
}

export interface BranchExpenseItem {
  legacyGroup: BranchLegacyExpenseGroup;
  legacyItem: string;
  amount: number;
  note: string;
  doubleCountRisk?: boolean;
  mappedCoa: {
    gwan: string;
    hang: string;
    mok: string;
    confidence: CoaMappingConfidence;
    mappingNote?: string;
  };
}

export interface BranchReconciliationNote {
  month?: number;
  scope: ReconciliationScope;
  status: ReconciliationStatus;
  summary: string;
}

export interface BranchSettlement {
  id: string;
  unitCode: string;
  year: number;
  title: string;
  period: {
    from: string;
    to: string;
  };
  visibility: DocVisibility;
  sourceFormat: BranchSettlementSourceFormat;
  sourceNote: string;
  reportedTotals: {
    revenue: number;
    expenditure: number;
  };
  income: {
    carryOver: {
      amount: number;
      reportedLabel: string;
      note?: string;
    };
    grantsMonthly: BranchGrantMonthlyRow[];
    donations: {
      amount: number;
      note?: string;
    };
    interestAndOther: {
      amount: number;
      note?: string;
    };
  };
  expenses: BranchExpenseItem[];
  reconciliationNotes: BranchReconciliationNote[];
}

export interface BranchSettlementFile {
  $schema?: string;
  schemaVersion: number;
  settlements: BranchSettlement[];
}

export interface BranchGwanBreakdownRow {
  gwan: string;
  amount: number;
  pct: number;
  itemCount: number;
  hasDoubleCountRisk: boolean;
}

export interface BranchSettlementSummary {
  id: string;
  unitCode: string;
  year: number;
  carryOver: number;
  grantsTotal: number;
  donations: number;
  interestAndOther: number;
  reportedRevenue: number;
  currentIncome: number;
  expenditure: number;
  endingBalance: number;
  netChange: number;
  grantsMonthCount: number;
  avgMonthlyGrant: number;
  doubleCountRiskTotal: number;
  gwanBreakdown: BranchGwanBreakdownRow[];
}

export interface BranchMonthlyGrantComparison {
  month: number;
  ym: string;
  hqAmount: number;
  branchAmount: number;
  diffAmount: number;
  matched: boolean;
  hqNotes: string[];
  branchNotes: string[];
}

export interface BranchGrantReconciliation {
  unitCode: string;
  year: number;
  hasHqData: boolean;
  hqTotal: number;
  branchTotal: number;
  diffTotal: number;
  matchedMonths: number;
  mismatchedMonths: number;
  months: BranchMonthlyGrantComparison[];
  notes: BranchReconciliationNote[];
}

export function validateBranchSettlementSchema(
  raw: unknown,
  schema: Record<string, unknown>,
): { valid: boolean; data?: BranchSettlementFile; errors: string[] } {
  const validate = compileJsonSchema<BranchSettlementFile>(schema);
  if (validate(raw)) {
    return { valid: true, data: raw, errors: [] };
  }
  const errors = (validate.errors ?? []).map(
    (err) => `${err.instancePath || '/'}: ${err.message ?? 'invalid'}`,
  );
  return { valid: false, errors };
}

/**
 * Single source of truth for public branch annual settlement report routes
 * shared between buildSite (pages/branch-settlements.ts) and validateSite.
 */
export function listPublicBranchRoutes(
  settlements: readonly BranchSettlement[],
  units: readonly Unit[],
): string[] {
  const validCodes = new Set(units.map((u) => u.code));
  const publicCodes = new Set<string>();
  for (const s of settlements) {
    if (s.visibility === 'public' && validCodes.has(s.unitCode)) {
      publicCodes.add(s.unitCode);
    }
  }
  return [...publicCodes]
    .sort((a, b) => a.localeCompare(b))
    .map((code) => `accounting/reports/branch/${code}.html`);
}

export function validateBranchSettlements(
  settlements: BranchSettlement[],
  units: Unit[],
  accounts: Account[],
): { errors: string[] } {
  const errors: string[] = [];
  const validUnits = new Set(units.map((u) => u.code));
  const validExpenseCoa = new Set(
    accounts
      .filter((a) => a.category === '지출')
      .map((a) => `${a.gwan}\0${a.hang}\0${a.mok}`),
  );

  const seenIds = new Set<string>();
  const byUnit = new Map<string, BranchSettlement[]>();

  for (const s of settlements) {
    const expectedId = `${s.unitCode}-${s.year}`;
    if (s.id !== expectedId) {
      errors.push(`Invalid settlement id '${s.id}': expected '${expectedId}'`);
    }
    if (seenIds.has(s.id)) {
      errors.push(`Duplicate settlement id: ${s.id}`);
    }
    seenIds.add(s.id);

    if (!validUnits.has(s.unitCode)) {
      errors.push(`Unknown unitCode '${s.unitCode}' in settlement ${s.id}`);
    }

    const grantsSum = s.income.grantsMonthly.reduce((acc, g) => acc + g.amount, 0);
    const calcRevenue =
      s.income.carryOver.amount +
      grantsSum +
      s.income.donations.amount +
      s.income.interestAndOther.amount;
    if (calcRevenue !== s.reportedTotals.revenue) {
      errors.push(
        `Revenue mismatch in ${s.id}: calculated ${calcRevenue}, reported ${s.reportedTotals.revenue}`,
      );
    }

    const calcExpenditure = s.expenses.reduce((acc, e) => acc + e.amount, 0);
    if (calcExpenditure !== s.reportedTotals.expenditure) {
      errors.push(
        `Expenditure mismatch in ${s.id}: calculated ${calcExpenditure}, reported ${s.reportedTotals.expenditure}`,
      );
    }

    for (const exp of s.expenses) {
      const coaKey = `${exp.mappedCoa.gwan}\0${exp.mappedCoa.hang}\0${exp.mappedCoa.mok}`;
      if (!validExpenseCoa.has(coaKey)) {
        errors.push(
          `Invalid mappedCoa in ${s.id} (${exp.legacyItem}): ${exp.mappedCoa.gwan} > ${exp.mappedCoa.hang} > ${exp.mappedCoa.mok}`,
        );
      }
    }

    const list = byUnit.get(s.unitCode) ?? [];
    list.push(s);
    byUnit.set(s.unitCode, list);
  }

  for (const [unitCode, list] of byUnit.entries()) {
    const sorted = [...list].sort((a, b) => a.year - b.year);
    for (let i = 1; i < sorted.length; i += 1) {
      const prev = sorted[i - 1]!;
      const curr = sorted[i]!;
      if (curr.year !== prev.year + 1) continue;
      const prevEndBal = prev.reportedTotals.revenue - prev.reportedTotals.expenditure;
      if (prevEndBal !== curr.income.carryOver.amount) {
        errors.push(
          `Carry-over continuity mismatch for ${unitCode} (${prev.year} -> ${curr.year}): expected ${prevEndBal}, got ${curr.income.carryOver.amount}`,
        );
      }
    }
  }

  return { errors };
}

export function summarizeBranchSettlement(
  settlement: BranchSettlement,
): BranchSettlementSummary {
  const carryOver = settlement.income.carryOver.amount;
  const grantsTotal = settlement.income.grantsMonthly.reduce((a, g) => a + g.amount, 0);
  const donations = settlement.income.donations.amount;
  const interestAndOther = settlement.income.interestAndOther.amount;
  const reportedRevenue = settlement.reportedTotals.revenue;
  const currentIncome = grantsTotal + donations + interestAndOther;
  const expenditure = settlement.reportedTotals.expenditure;
  const endingBalance = reportedRevenue - expenditure;
  const netChange = currentIncome - expenditure;

  const uniqueMonths = new Set(settlement.income.grantsMonthly.map((g) => g.month));
  const grantsMonthCount = uniqueMonths.size;
  const avgMonthlyGrant =
    grantsMonthCount > 0 ? Math.round(grantsTotal / grantsMonthCount) : 0;

  let doubleCountRiskTotal = 0;
  const gwanAgg = new Map<
    string,
    { amount: number; itemCount: number; hasDoubleCountRisk: boolean }
  >();

  for (const exp of settlement.expenses) {
    if (exp.doubleCountRisk) {
      doubleCountRiskTotal += exp.amount;
    }
    const gwan = exp.mappedCoa.gwan;
    const prev = gwanAgg.get(gwan) ?? {
      amount: 0,
      itemCount: 0,
      hasDoubleCountRisk: false,
    };
    prev.amount += exp.amount;
    prev.itemCount += 1;
    if (exp.doubleCountRisk) prev.hasDoubleCountRisk = true;
    gwanAgg.set(gwan, prev);
  }

  const denom = expenditure || 1;
  const gwanBreakdown: BranchGwanBreakdownRow[] = [...gwanAgg.entries()]
    .map(([gwan, info]) => ({
      gwan,
      amount: info.amount,
      pct: (info.amount / denom) * 100,
      itemCount: info.itemCount,
      hasDoubleCountRisk: info.hasDoubleCountRisk,
    }))
    .sort((a, b) => b.amount - a.amount);

  return {
    id: settlement.id,
    unitCode: settlement.unitCode,
    year: settlement.year,
    carryOver,
    grantsTotal,
    donations,
    interestAndOther,
    reportedRevenue,
    currentIncome,
    expenditure,
    endingBalance,
    netChange,
    grantsMonthCount,
    avgMonthlyGrant,
    doubleCountRiskTotal,
    gwanBreakdown,
  };
}

function matchesUnitTarget(entry: LedgerEntry, unit: Unit): boolean {
  const candidates = [unit.shortName, unit.name, unit.officialName, unit.code]
    .map((s) => s.trim())
    .filter(Boolean);
  const target = entry.target.trim();
  const note = entry.note.trim();
  return candidates.some((c) => target === c || target.includes(c) || note.includes(c));
}

export function reconcileBranchGrantsWithHq(
  settlement: BranchSettlement,
  hqEntries: LedgerEntry[],
  unit: Unit,
): BranchGrantReconciliation {
  const hqYearEntries = hqEntries.filter(
    (e) =>
      e.year === settlement.year &&
      (e.unitCode === 'HQ' || e.unitName === '본부') &&
      e.gwan === '내부이전' &&
      e.mok === '지부 교부금' &&
      e.gubun === '내부이전(전출)' &&
      matchesUnitTarget(e, unit),
  );

  const hasHqData = hqYearEntries.length > 0;
  const hqByMonth = new Map<number, { amount: number; notes: string[] }>();
  for (const e of hqYearEntries) {
    const m = Number(e.ym.slice(5, 7));
    if (!Number.isFinite(m) || m < 1 || m > 12) continue;
    const prev = hqByMonth.get(m) ?? { amount: 0, notes: [] };
    prev.amount += e.exp;
    const label = `${e.date}${e.note ? ` · ${e.note}` : ''}`;
    prev.notes.push(label);
    hqByMonth.set(m, prev);
  }

  const branchByMonth = new Map<number, { amount: number; notes: string[] }>();
  for (const g of settlement.income.grantsMonthly) {
    const prev = branchByMonth.get(g.month) ?? { amount: 0, notes: [] };
    prev.amount += g.amount;
    if (g.note) prev.notes.push(g.note);
    branchByMonth.set(g.month, prev);
  }

  const months: BranchMonthlyGrantComparison[] = [];
  let hqTotal = 0;
  let branchTotal = 0;
  let matchedMonths = 0;
  let mismatchedMonths = 0;

  for (let m = 1; m <= 12; m += 1) {
    const ym = `${settlement.year}-${String(m).padStart(2, '0')}`;
    const hq = hqByMonth.get(m);
    const br = branchByMonth.get(m);
    const hqAmount = hq?.amount ?? 0;
    const branchAmount = br?.amount ?? 0;
    const diffAmount = branchAmount - hqAmount;
    const matched = !hasHqData ? true : diffAmount === 0;

    hqTotal += hqAmount;
    branchTotal += branchAmount;
    if (hasHqData) {
      if (matched) matchedMonths += 1;
      else mismatchedMonths += 1;
    }

    months.push({
      month: m,
      ym,
      hqAmount,
      branchAmount,
      diffAmount,
      matched,
      hqNotes: hq?.notes ?? [],
      branchNotes: br?.notes ?? [],
    });
  }

  return {
    unitCode: settlement.unitCode,
    year: settlement.year,
    hasHqData,
    hqTotal,
    branchTotal,
    diffTotal: branchTotal - hqTotal,
    matchedMonths,
    mismatchedMonths,
    months,
    notes: settlement.reconciliationNotes,
  };
}
