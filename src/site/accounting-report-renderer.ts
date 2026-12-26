import type {
  AnnualCoaSummaryRow,
  PeriodBalancePoint,
} from '../domain/accounting.js';
import type { PublicLinkEntry } from '../domain/public-projection.js';
import type { LedgerEntry } from '../domain/types.js';
import { escapeAttr, escapeHtml, fmtSigned, fmtWon } from './shell.js';

export type ReportAudience = 'public' | 'internal';

export const PUBLIC_GUBUN_LABELS: Record<string, string> = {
  '내부이전(전출)': '지부 교부·지원(전출)',
  '내부이전(전입)': '지부 회수·환수(전입)',
  '이월차액': '이월 잔액 조정',
};

export function formatGubunForAudience(
  gubun: string,
  audience: ReportAudience,
): string {
  if (audience === 'public') return PUBLIC_GUBUN_LABELS[gubun] ?? gubun;
  return gubun;
}

export interface ReportKpiItem {
  label: string;
  value: string;
  sub?: string;
  tone?: 'income' | 'expense' | 'grant' | 'balance';
}

export function renderReportKpiStrip(
  items: ReadonlyArray<ReportKpiItem>,
  opts: { variant: 'portal' | 'standalone'; ariaLabel?: string },
): string {
  const cls = opts.variant === 'portal' ? 'kpi-strip' : 'kpi-grid';
  const regionAttr = opts.ariaLabel
    ? ` role="region" aria-label="${escapeAttr(opts.ariaLabel)}"`
    : '';
  const cells = items
    .map((it) => {
      const toneAttr =
        opts.variant === 'portal' && it.tone
          ? ` data-tone="${escapeAttr(it.tone)}"`
          : '';
      const subHtml = it.sub
        ? `<div class="sub">${escapeHtml(it.sub)}</div>`
        : '';
      return `<div class="kpi"${toneAttr}><div class="label">${escapeHtml(it.label)}</div><div class="value">${escapeHtml(it.value)}</div>${subHtml}</div>`;
    })
    .join('\n    ');
  return `<div class="${cls}"${regionAttr}>\n    ${cells}\n  </div>`;
}

export function renderRecentMonthlyRows(
  series: ReadonlyArray<PeriodBalancePoint>,
  highlightYm: string,
  audience: ReportAudience,
): string {
  const isPublic = audience === 'public';
  const lblInc = isPublic ? '조합 수입' : '외부 순수입';
  const lblExp = isPublic ? '사업 지출' : '외부 순지출';
  const lblTr = isPublic ? '지부 교부·정산' : '내부이전(순)';
  const lblAdj = isPublic ? '이월 조정' : '이월차액';

  return series
    .map((pt) => {
      const ms = pt.summary;
      const cls = pt.key === highlightYm ? ' class="subtot"' : '';
      return `<tr${cls}><th scope="row">${escapeHtml(pt.key)}</th>
          <td class="num" data-label="기초잔액">${fmtWon(pt.openingBalance)}</td>
          <td class="num" data-label="${lblInc}">${fmtWon(ms.inc)}</td>
          <td class="num" data-label="${lblExp}">${fmtWon(ms.exp)}</td>
          <td class="num" data-label="${lblTr}">${fmtWon(ms.trNet)}</td>
          <td class="num" data-label="${lblAdj}">${fmtWon(ms.adj)}</td>
          <td class="num" data-label="기말잔액">${fmtWon(pt.closingBalance)}</td></tr>`;
    })
    .join('\n');
}

export function renderMonthlyTransactionRows(
  records: ReadonlyArray<LedgerEntry>,
  opts: {
    audience: ReportAudience;
    linksByTx?: Map<string, PublicLinkEntry[]>;
    prefix?: string;
  },
): string {
  const isPublic = opts.audience === 'public';
  const prefix = opts.prefix ?? '';

  return records
    .map((r) => {
      const cls = r.gubun === '이월차액' ? ' class="muted"' : '';
      if (isPublic) {
        const etCls = r.expType ? 'ctr' : 'ctr empty-cell';
        const ivCls = r.inc ? 'num num-inc' : 'num empty-cell';
        const evCls = r.exp ? 'num num-exp' : 'num empty-cell';
        const noteCls = r.note ? '' : 'empty-cell';
        const txLinks = opts.linksByTx?.get(r.txId) ?? [];
        const badges =
          txLinks.length > 0
            ? `<div class="tx-doc-badges">${txLinks
                .map(
                  (lk) =>
                    `<a class="tx-doc-badge" href="${escapeAttr(`${prefix}${lk.route}`)}">${escapeHtml(lk.docTitle)}</a>`,
                )
                .join('')}</div>`
            : '';
        return `<tr${cls}><th scope="row">${escapeHtml(r.date)} · ${escapeHtml(r.mok)}</th>
          <td class="ctr" data-label="거래번호"><a href="${escapeAttr(`../../ledger.html?tx=${encodeURIComponent(r.txId)}`)}">${escapeHtml(r.txId)}</a></td>
          <td class="ctr" data-label="단위">${escapeHtml(r.unitName)}</td>
          <td class="ctr" data-label="구분">${escapeHtml(formatGubunForAudience(r.gubun, 'public'))}</td>
          <td class="coa-cell" data-label="분류(대·중·세부)"><span class="coa-path"><span class="coa-gwan">${escapeHtml(r.gwan)} <span class="coa-sep">&gt;</span></span> <span class="coa-hang">${escapeHtml(r.hang)} <span class="coa-sep">&gt;</span></span> <b class="coa-mok">${escapeHtml(r.mok)}</b></span></td>
          <td class="${etCls}" data-label="지출방식">${escapeHtml(r.expType)}</td>
          <td class="${ivCls}" data-label="수입">${r.inc ? `+${fmtWon(r.inc)}` : ''}</td>
          <td class="${evCls}" data-label="지출">${r.exp ? `-${fmtWon(r.exp)}` : ''}</td>
          <td class="num" data-label="단위잔액">${fmtWon(r.unitBal)}</td>
          <td class="${noteCls}" data-label="내용">${escapeHtml(r.note)}${badges}</td></tr>`;
      }

      const attrTxt = `${r.target}${r.attrYm ? ` (${r.attrYm})` : ''}`;
      return `<tr${cls}><th scope="row">${escapeHtml(r.date)} · ${escapeHtml(r.mok)}</th>
          <td class="ctr" data-label="회계단위">${escapeHtml(r.unitName)}</td>
          <td class="ctr" data-label="구분">${escapeHtml(formatGubunForAudience(r.gubun, 'internal'))}</td>
          <td data-label="계정(관·항·목)"><span class="coa-path"><span class="coa-gwan">${escapeHtml(r.gwan)} &gt;</span> <span class="coa-hang">${escapeHtml(r.hang)} &gt;</span> <b class="coa-mok">${escapeHtml(r.mok)}</b></span></td>
          <td class="${r.expType ? 'ctr' : 'ctr empty-cell'}" data-label="지출형태">${escapeHtml(r.expType)}</td>
          <td class="ctr" data-label="대상·귀속">${escapeHtml(attrTxt)}</td>
          <td class="${r.inc ? 'num' : 'num empty-cell'}" data-label="수입">${r.inc ? fmtWon(r.inc) : ''}</td>
          <td class="${r.exp ? 'num' : 'num empty-cell'}" data-label="지출">${r.exp ? fmtWon(r.exp) : ''}</td>
          <td class="num" data-label="단위잔액">${fmtWon(r.unitBal)}</td>
          <td class="${r.note ? '' : 'empty-cell'}" data-label="적요(비고)">${escapeHtml(r.note)}</td></tr>`;
    })
    .join('\n');
}

export function renderAnnualCoaRows(
  rows: ReadonlyArray<AnnualCoaSummaryRow>,
  prevYear: number,
  targetYear: number,
  hasPrev: boolean,
  audience: ReportAudience,
): string {
  const isPublic = audience === 'public';
  const lblGwan = isPublic ? '대분류' : '관(대분류)';
  const lblHang = isPublic ? '중분류' : '항(중분류)';
  const lblDiff = isPublic ? '증감' : '전년 대비 증감';

  return rows
    .map((row) => {
      const catDisp =
        isPublic && row.category === '내부이전' ? '지부 교부·정산' : row.category;
      return `<tr><th scope="row">${escapeHtml(row.mok)}</th>
        <td class="ctr" data-label="구분">${escapeHtml(catDisp)}</td>
        <td data-label="${lblGwan}">${escapeHtml(row.gwan)}</td>
        <td data-label="${lblHang}">${escapeHtml(row.hang)}</td>
        <td class="ctr" data-label="건수">${row.count}</td>
        <td class="num" data-label="${prevYear}년">${hasPrev ? fmtWon(row.prevAmount) : '-'}</td>
        <td class="num" data-label="${targetYear}년"><b>${fmtWon(row.currentAmount)}</b></td>
        <td class="num" data-label="${lblDiff}">${hasPrev ? fmtSigned(row.diffAmount) : '-'}</td>
        <td class="num" data-label="비중">${row.pctText}</td></tr>`;
    })
    .join('\n');
}
