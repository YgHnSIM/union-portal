import type { Account, LedgerEntry } from './types.js';

export interface PeriodSummary {
  op: number;
  inc: number;
  exp: number;
  trIn: number;
  trOut: number;
  trNet: number;
  adj: number;
  net: number;
  hqExp: number;
}

const FORMULA_ERRORS = ['#REF!', '#NAME?', '#VALUE!', '#N/A', '#DIV/0!'] as const;

export const DUES_GWAN = '조합비수입';
export const BRANCH_GRANT_MOK = '지부 교부금';

export interface DuesAndGrantsSummary {
  dues: number;
  grants: number;
}

export interface PeriodBalanceSnapshot {
  records: LedgerEntry[];
  summary: PeriodSummary;
  priorBalance: number;
  openingBalance: number;
  closingBalance: number;
}

export interface PeriodBalancePoint {
  key: string;
  records: LedgerEntry[];
  count: number;
  summary: PeriodSummary;
  openingBalance: number;
  closingBalance: number;
}

export interface RankedAmountItem {
  label: string;
  amount: number;
  pct: number;
  gwan?: string;
}

export interface ExpenseBreakdown {
  totalExpense: number;
  byGwan: RankedAmountItem[];
  byMok: RankedAmountItem[];
  byExpType: RankedAmountItem[];
}

export interface PeriodActivityRow {
  gubun: string;
  gwan: string;
  hang: string;
  mok: string;
  count: number;
  inc: number;
  exp: number;
}

export interface FundSummaryRow {
  fund: string;
  summary: PeriodSummary;
  externalDiff: number;
}

export function isDuesIncome(entry: LedgerEntry): boolean {
  return entry.gubun === '수입' && entry.gwan === DUES_GWAN && entry.inc > 0;
}

export function isBranchGrantOut(entry: LedgerEntry): boolean {
  return entry.mok === BRANCH_GRANT_MOK && entry.exp > 0;
}

export function summarizeDuesAndGrants(records: LedgerEntry[]): DuesAndGrantsSummary {
  let dues = 0;
  let grants = 0;
  for (const r of records) {
    if (isDuesIncome(r)) dues += r.inc;
    if (isBranchGrantOut(r)) grants += r.exp;
  }
  return { dues, grants };
}

export function computePeriodBalanceSnapshot(
  allEntries: LedgerEntry[],
  isInPeriod: (r: LedgerEntry) => boolean,
  isPrior: (r: LedgerEntry) => boolean,
): PeriodBalanceSnapshot {
  let priorBalance = 0;
  const records: LedgerEntry[] = [];
  for (const r of allEntries) {
    if (isPrior(r)) priorBalance += r.inc - r.exp;
    if (isInPeriod(r)) records.push(r);
  }
  const summary = summarizePeriod(records);
  const openingBalance = priorBalance + summary.op;
  const closingBalance = openingBalance + summary.net;
  return {
    records,
    summary,
    priorBalance,
    openingBalance,
    closingBalance,
  };
}

export function buildMonthlyBalanceSeries(
  allEntries: LedgerEntry[],
  months: string[],
  initialPriorBalance?: number,
): PeriodBalancePoint[] {
  if (months.length === 0) return [];
  let running =
    initialPriorBalance ??
    allEntries
      .filter((r) => r.ym < months[0]!)
      .reduce((acc, r) => acc + r.inc - r.exp, 0);

  return months.map((ym) => {
    const records = allEntries.filter((r) => r.ym === ym);
    const summary = summarizePeriod(records);
    const openingBalance = running + summary.op;
    const closingBalance = openingBalance + summary.net;
    running = closingBalance;
    return {
      key: ym,
      records,
      count: records.length,
      summary,
      openingBalance,
      closingBalance,
    };
  });
}

export function summarizeExpenses(
  records: LedgerEntry[],
  options?: { mokLabelStyle?: 'mok_only' | 'mok_with_gwan'; topMokLimit?: number },
): ExpenseBreakdown {
  const mokLabelStyle = options?.mokLabelStyle ?? 'mok_only';
  const gwanMap = new Map<string, number>();
  const mokMap = new Map<string, { amount: number; gwan: string }>();
  const expTypeMap = new Map<string, number>();
  let totalExpense = 0;

  for (const r of records) {
    if (r.gubun !== '지출') continue;
    totalExpense += r.exp;
    gwanMap.set(r.gwan, (gwanMap.get(r.gwan) ?? 0) + r.exp);
    const mokLabel = mokLabelStyle === 'mok_with_gwan' ? `${r.mok} (${r.gwan})` : r.mok;
    const existingMok = mokMap.get(mokLabel);
    if (existingMok) {
      existingMok.amount += r.exp;
    } else {
      mokMap.set(mokLabel, { amount: r.exp, gwan: r.gwan });
    }
    if (r.expType) {
      expTypeMap.set(r.expType, (expTypeMap.get(r.expType) ?? 0) + r.exp);
    }
  }

  const denom = totalExpense || 1;
  const byGwan: RankedAmountItem[] = [...gwanMap.entries()]
    .filter(([, amount]) => amount > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([label, amount]) => ({
      label,
      amount,
      pct: (amount / denom) * 100,
    }));

  const sortedMok: RankedAmountItem[] = [...mokMap.entries()]
    .filter(([, v]) => v.amount > 0)
    .sort((a, b) => b[1].amount - a[1].amount)
    .map(([label, v]) => ({
      label,
      amount: v.amount,
      pct: (v.amount / denom) * 100,
      gwan: v.gwan,
    }));
  const byMok =
    options?.topMokLimit !== undefined ? sortedMok.slice(0, options.topMokLimit) : sortedMok;

  const byExpType: RankedAmountItem[] = [...expTypeMap.entries()]
    .filter(([, amount]) => amount > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([label, amount]) => ({
      label,
      amount,
      pct: (amount / denom) * 100,
    }));

  return {
    totalExpense,
    byGwan,
    byMok,
    byExpType,
  };
}

export function summarizePeriodActivities(records: LedgerEntry[]): PeriodActivityRow[] {
  const agg = new Map<string, PeriodActivityRow>();
  for (const r of records) {
    if (r.gubun === '기초이월') continue;
    const key = `${r.gubun}||${r.gwan}||${r.hang}||${r.mok}`;
    const cur = agg.get(key) ?? {
      gubun: r.gubun,
      gwan: r.gwan,
      hang: r.hang,
      mok: r.mok,
      count: 0,
      inc: 0,
      exp: 0,
    };
    cur.count += 1;
    cur.inc += r.inc;
    cur.exp += r.exp;
    agg.set(key, cur);
  }
  return [...agg.values()].sort(
    (a, b) =>
      a.gubun.localeCompare(b.gubun) ||
      a.gwan.localeCompare(b.gwan) ||
      a.mok.localeCompare(b.mok),
  );
}

export function summarizeByFund(
  records: LedgerEntry[],
  fundTypes: string[],
): FundSummaryRow[] {
  return fundTypes.map((fund) => {
    const summary = summarizePeriod(records.filter((r) => r.fund === fund));
    return {
      fund,
      summary,
      externalDiff: summary.inc - summary.exp,
    };
  });
}

export interface AnnualCoaSummaryRow {
  category: string;
  gwan: string;
  hang: string;
  mok: string;
  count: number;
  prevAmount: number;
  currentAmount: number;
  diffAmount: number;
  pctText: string;
}

export function summarizePeriod(records: LedgerEntry[]): PeriodSummary {
  let op = 0;
  let inc = 0;
  let exp = 0;
  let trIn = 0;
  let trOut = 0;
  let adj = 0;

  for (const r of records) {
    if (r.gubun === '기초이월') op += r.inc;
    else if (r.gubun === '수입') inc += r.inc;
    else if (r.gubun === '지출') exp += r.exp;
    else if (r.gubun === '내부이전(전입)') trIn += r.inc;
    else if (r.gubun === '내부이전(전출)') trOut += r.exp;
    else if (r.gubun === '이월차액') adj += r.inc - r.exp;
  }

  const trNet = trIn - trOut;
  const net = inc - exp + trNet + adj;
  return {
    op,
    inc,
    exp,
    trIn,
    trOut,
    trNet,
    adj,
    net,
    hqExp: exp + trOut,
  };
}

export function validateLedgerRecords(
  records: LedgerEntry[],
  accounts: Account[],
): { unitBalances: Record<string, number>; errors: string[] } {
  const errors: string[] = [];
  const validCoa = new Set(
    accounts.map(
      (a) =>
        `${a.category === '내부이전' ? '내부이전' : a.category}\0${a.gwan}\0${a.hang}\0${a.mok}`,
    ),
  );

  const unitBalances: Record<string, number> = {};
  const seenTxIds = new Set<string>();

  for (const r of records) {
    if (seenTxIds.has(r.txId)) {
      errors.push(`Duplicate tx_id: ${r.txId}`);
    }
    seenTxIds.add(r.txId);

    if (r.inc < 0 || r.exp < 0) {
      errors.push(`Negative amount at ${r.txId}: inc=${r.inc}, exp=${r.exp}`);
    }

    const cat = r.gubun.startsWith('내부이전') ? '내부이전' : r.gubun;
    const key = `${cat}\0${r.gwan}\0${r.hang}\0${r.mok}`;
    if (!validCoa.has(key)) {
      errors.push(
        `Invalid COA at ${r.txId}: (${cat}, ${r.gwan}, ${r.hang}, ${r.mok})`,
      );
    }

    const fieldsToScan = [
      r.txId,
      r.unitName,
      r.gubun,
      r.gwan,
      r.hang,
      r.mok,
      r.target,
      r.note,
      r.memo,
    ];
    for (const val of fieldsToScan) {
      if (val.startsWith('=')) {
        errors.push(`Unresolved formula '${val}' at ${r.txId}`);
      }
      for (const errTok of FORMULA_ERRORS) {
        if (val.includes(errTok)) {
          errors.push(`Formula error '${errTok}' at ${r.txId}`);
        }
      }
    }

    const prev = unitBalances[r.unitName] ?? 0;
    const next = prev + r.inc - r.exp;
    unitBalances[r.unitName] = next;
    if (next !== r.unitBal) {
      errors.push(
        `Balance mismatch at ${r.txId}: expected ${next}, got ${r.unitBal}`,
      );
    }
  }

  return { unitBalances, errors };
}

/**
 * Aggregates annual 3-tier COA (관·항·목) figures and year-over-year diffs.
 */
export function summarizeAnnualCoa(
  currentYearRecords: LedgerEntry[],
  prevYearRecords: LedgerEntry[],
  accounts: Account[],
  currentSummary?: PeriodSummary,
): AnnualCoaSummaryRow[] {
  const cs = currentSummary ?? summarizePeriod(currentYearRecords);
  const rows: AnnualCoaSummaryRow[] = [];

  for (const acc of accounts) {
    const { category, gwan, hang, mok } = acc;
    if (category === '기초이월' || category === '이월차액') continue;

    let currentAmount = 0;
    let prevAmount = 0;
    let count = 0;
    let pctText = '-';

    if (category === '내부이전') {
      for (const r of currentYearRecords) {
        if (r.gwan === gwan && r.hang === hang && r.mok === mok) {
          currentAmount += r.gubun.includes('전출') ? r.exp : r.inc;
          count += 1;
        }
      }
      for (const r of prevYearRecords) {
        if (r.gwan === gwan && r.hang === hang && r.mok === mok) {
          prevAmount += r.gubun.includes('전출') ? r.exp : r.inc;
        }
      }
    } else {
      const useInc = category === '수입';
      for (const r of currentYearRecords) {
        if (r.gubun === category && r.gwan === gwan && r.hang === hang && r.mok === mok) {
          currentAmount += useInc ? r.inc : r.exp;
          count += 1;
        }
      }
      for (const r of prevYearRecords) {
        if (r.gubun === category && r.gwan === gwan && r.hang === hang && r.mok === mok) {
          prevAmount += useInc ? r.inc : r.exp;
        }
      }
      const denom = useInc ? cs.inc || 1 : cs.exp || 1;
      pctText = `${((currentAmount / denom) * 100).toFixed(1)}%`;
    }

    if (currentAmount === 0 && prevAmount === 0) continue;

    rows.push({
      category,
      gwan,
      hang,
      mok,
      count,
      prevAmount,
      currentAmount,
      diffAmount: currentAmount - prevAmount,
      pctText,
    });
  }

  return rows;
}
