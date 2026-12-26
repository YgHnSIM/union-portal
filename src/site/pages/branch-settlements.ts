import {
  type BranchGrantReconciliation,
  type BranchSettlement,
  type BranchSettlementSummary,
  type CoaMappingConfidence,
  reconcileBranchGrantsWithHq,
  summarizeBranchSettlement,
} from '../../domain/branch-settlement.js';
import type { LedgerEntry, Unit } from '../../domain/types.js';
import {
  type AssetManifest,
  computePrefixForRoute,
  escapeAttr,
  escapeHtml,
  fmtSigned,
  fmtWon,
  renderAccountingSubnav,
  renderPageShell,
} from '../shell.js';
import { writeOutFile, yearTone } from '../site-context.js';
import {
  CHART_PALETTE_CSS,
  renderActivityBarsSvg,
  renderMonthlyFlowSvg,
} from '../svg-charts.js';

const CONFIDENCE_LABELS: Record<CoaMappingConfidence, string> = {
  exact: '정확',
  approximate: '근사',
  mixed: '혼재',
};

const RECON_STATUS_LABELS: Record<string, string> = {
  unverified: '확인 필요',
  explained: '참고 안내',
  resolved: '확인 완료',
};

const GWAN_ORDER = [
  '조합원복지·연대비',
  '조직·교육비',
  '운영비',
  '교섭·투쟁·권익비',
  '조정·환급',
];

const GWAN_COLOR_MAP = new Map<string, string>(
  GWAN_ORDER.map((g, i) => [g, CHART_PALETTE_CSS[i % CHART_PALETTE_CSS.length]!]),
);

export interface BranchSettlementGroupView {
  unit: Unit;
  route: string;
  isPublicListed: boolean;
  years: number[];
  settlements: BranchSettlement[];
  summaries: BranchSettlementSummary[];
  reconciliations: BranchGrantReconciliation[];
}

export function groupBranchSettlementsForSite(
  settlements: BranchSettlement[],
  entries: LedgerEntry[],
  units: Unit[],
): BranchSettlementGroupView[] {
  const unitByCode = new Map(units.map((u) => [u.code, u]));
  const byUnit = new Map<string, BranchSettlement[]>();

  for (const s of settlements) {
    if (s.visibility === 'internal_only') continue;
    const arr = byUnit.get(s.unitCode) ?? [];
    arr.push(s);
    byUnit.set(s.unitCode, arr);
  }

  const groups: BranchSettlementGroupView[] = [];
  for (const [unitCode, list] of byUnit.entries()) {
    const unit = unitByCode.get(unitCode);
    if (!unit) continue;
    const sorted = [...list].sort((a, b) => a.year - b.year);
    const isPublicListed = sorted.some((s) => s.visibility === 'public');
    const summaries = sorted.map((s) => summarizeBranchSettlement(s));
    const reconciliations = sorted.map((s) =>
      reconcileBranchGrantsWithHq(s, entries, unit),
    );
    groups.push({
      unit,
      route: `accounting/reports/branch/${unitCode}.html`,
      isPublicListed,
      years: sorted.map((s) => s.year),
      settlements: sorted,
      summaries,
      reconciliations,
    });
  }

  return groups.sort((a, b) => a.unit.code.localeCompare(b.unit.code));
}

export function buildBranchSettlementPages(
  outDir: string,
  groups: BranchSettlementGroupView[],
  assets: AssetManifest,
  baseUrl: string,
): { pages: number; publicRoutes: string[] } {
  let pages = 0;
  const publicRoutes: string[] = [];

  for (const grp of groups) {
    const { unit, route, isPublicListed, settlements, summaries, reconciliations } = grp;
    const prefix = computePrefixForRoute(route);
    const minY = grp.years[0]!;
    const maxY = grp.years[grp.years.length - 1]!;
    const latestSum = summaries[summaries.length - 1]!;
    const totalCurrentInc = summaries.reduce((acc, s) => acc + s.currentIncome, 0);
    const totalGrants = summaries.reduce((acc, s) => acc + s.grantsTotal, 0);
    const totalExp = summaries.reduce((acc, s) => acc + s.expenditure, 0);
    const totalDoubleCountRisk = summaries.reduce(
      (acc, s) => acc + s.doubleCountRiskTotal,
      0,
    );

    // 1. Annual flow SVG chart (currentIncome vs expenditure + endingBalance)
    const flowPoints = summaries.map((s) => ({
      label: `${s.year}년`,
      inc: s.currentIncome,
      exp: s.expenditure,
      endBal: s.endingBalance,
    }));
    const svgFlow = renderMonthlyFlowSvg(
      flowPoints,
      `${unit.officialName} 연도별 당기순수입·사업지출 및 기말잔액 추이`,
      { hideTitle: true },
    );

    // 2. 5대 관 reference conversion matrix
    const allGwans = [
      ...GWAN_ORDER.filter((g) =>
        summaries.some((s) => s.gwanBreakdown.some((b) => b.gwan === g)),
      ),
      ...new Set(
        summaries
          .flatMap((s) => s.gwanBreakdown.map((b) => b.gwan))
          .filter((g) => !GWAN_ORDER.includes(g)),
      ),
    ];

    const gwanTotals = allGwans.map((gwan) => {
      const perYear = summaries.map((s) => {
        const hit = s.gwanBreakdown.find((b) => b.gwan === gwan);
        return hit?.amount ?? 0;
      });
      const total = perYear.reduce((a, b) => a + b, 0);
      const hasRisk = summaries.some((s) =>
        s.gwanBreakdown.some((b) => b.gwan === gwan && b.hasDoubleCountRisk),
      );
      return {
        gwan,
        perYear,
        total,
        pct: totalExp ? (total / totalExp) * 100 : 0,
        hasRisk,
        color: GWAN_COLOR_MAP.get(gwan) ?? CHART_PALETTE_CSS[0],
      };
    });
    const gwanTotalsSorted = [...gwanTotals].sort((a, b) => b.total - a.total);
    const svgGwan = renderActivityBarsSvg(
      gwanTotalsSorted.map((g) => ({
        label: g.gwan,
        value: g.total,
        pct: g.pct,
        color: g.color,
      })),
      `${unit.officialName} ${minY}~${maxY}년 현행 5대 관 환산 지출 합계`,
      { hideTitle: true },
    );

    // Summary table across years
    const yearSummaryRowsHtml = summaries
      .map((s) => {
        return `<tr>
          <th scope="row"><a href="#year-${s.year}">${s.year}년</a></th>
          <td class="num" data-label="기초이월">${fmtWon(s.carryOver)}</td>
          <td class="num" data-label="교부금">${fmtWon(s.grantsTotal)}</td>
          <td class="num" data-label="기부·찬조">${fmtWon(s.donations)}</td>
          <td class="num" data-label="이자·기타">${fmtWon(s.interestAndOther)}</td>
          <td class="num" data-label="원문 세입합계">${fmtWon(s.reportedRevenue)}</td>
          <td class="num num-inc" data-label="당기순수입(이월제외)"><b>${fmtWon(s.currentIncome)}</b></td>
          <td class="num num-exp" data-label="사업지출"><b>${fmtWon(s.expenditure)}</b></td>
          <td class="num" data-label="기말잔액"><b>${fmtWon(s.endingBalance)}</b></td>
        </tr>`;
      })
      .join('\n');

    const gwanMatrixHeadCols = summaries
      .map((s) => `<th scope="col">${s.year}년</th>`)
      .join('');
    const gwanMatrixRowsHtml = gwanTotalsSorted
      .map((g) => {
        const yearCells = g.perYear
          .map(
            (amt, idx) =>
              `<td class="num${amt === 0 ? ' empty-cell' : ''}" data-label="${summaries[idx]!.year}년">${amt ? fmtWon(amt) : '-'}</td>`,
          )
          .join('');
        const riskBadge = g.hasRisk
          ? ' <span class="branch-badge" data-tone="warn">이중계산 주의</span>'
          : '';
        return `<tr>
          <th scope="row">${escapeHtml(g.gwan)}${riskBadge}</th>
          ${yearCells}
          <td class="num" data-label="누적 합계"><b>${fmtWon(g.total)}</b></td>
          <td class="num" data-label="비중">${g.pct.toFixed(1)}%</td>
        </tr>`;
      })
      .join('\n');
    const gwanTotalCells = summaries
      .map((s) => `<td class="num" data-label="${s.year}년">${fmtWon(s.expenditure)}</td>`)
      .join('');

    // 3. Reconciliation tables with HQ ledger
    const reconWithHq = reconciliations.filter((r) => r.hasHqData);
    const reconWithoutHq = reconciliations.filter((r) => !r.hasHqData);
    const reconBlocksHtml = reconWithHq
      .slice()
      .reverse()
      .map((rec) => {
        const rowsHtml = rec.months
          .map((m) => {
            const cls = m.matched ? '' : ' class="branch-diff-row"';
            const diffText =
              m.diffAmount === 0
                ? '<span class="branch-badge" data-tone="ok">일치</span>'
                : `<span class="branch-badge" data-tone="diff">${fmtSigned(m.diffAmount)}원</span>`;
            const noteParts = [
              ...m.hqNotes.map((n) => `본조: ${n}`),
              ...m.branchNotes.map((n) => `지부: ${n}`),
            ];
            return `<tr${cls}>
              <th scope="row">${m.month}월 (${escapeHtml(m.ym)})</th>
              <td class="num" data-label="본조 전출액">${fmtWon(m.hqAmount)}</td>
              <td class="num" data-label="지부 기재액">${fmtWon(m.branchAmount)}</td>
              <td class="ctr" data-label="차액(지부-본조)">${diffText}</td>
              <td data-label="비교 메모"${noteParts.length === 0 ? ' class="empty-cell"' : ''}>${escapeHtml(noteParts.join(' / '))}</td>
            </tr>`;
          })
          .join('\n');

        const notesHtml =
          rec.notes.length > 0
            ? `<div class="branch-note-list">
                <ul>
                  ${rec.notes
                    .map(
                      (n) =>
                        `<li><span class="branch-badge" data-tone="${n.status === 'unverified' ? 'diff' : 'info'}">${escapeHtml(RECON_STATUS_LABELS[n.status] ?? n.status)}</span> ${escapeHtml(n.summary)}</li>`,
                    )
                    .join('\n                  ')}
                </ul>
              </div>`
            : '';

        const annualLink = `../annual/${rec.year}.html`;
        const summaryBadge =
          rec.diffTotal === 0
            ? `<span class="branch-badge" data-tone="ok">12개월 전액 일치</span>`
            : `<span class="branch-badge" data-tone="diff">${rec.matchedMonths}/12개월 일치 · 연간 차액 ${fmtSigned(rec.diffTotal)}원</span>`;

        return `<article class="branch-recon-block" data-year-tone="${yearTone(rec.year)}">
          <div class="branch-block-head">
            <div>
              <h3>${rec.year}년 월별 교부금 대조 (${escapeHtml(unit.officialName)} ↔ 본조)</h3>
              <p class="branch-block-sub">본조 원장 보고월(<code>ym</code>) 기준 <code>지부 교부금</code> 전출액과 지부 결산서 월별 교부금 비교 · <a href="${escapeAttr(annualLink)}">본조 ${rec.year}년 결산 보기 →</a></p>
            </div>
            <div>${summaryBadge}</div>
          </div>
          <div tabindex="0" role="region" aria-label="${rec.year}년 본조-지부 월별 교부금 대조표" class="table-wrapper">
            <table>
              <caption class="visually-hidden">${rec.year}년 본조 교부금 전출액과 ${escapeHtml(unit.officialName)} 결산서 월별 대조</caption>
              <thead>
                <tr>
                  <th scope="col">보고월</th>
                  <th scope="col">본조 전출액(원)</th>
                  <th scope="col">지부 기재액(원)</th>
                  <th scope="col">차액(지부-본조)</th>
                  <th scope="col">본조·지부 원문 비고</th>
                </tr>
              </thead>
              <tbody>
                ${rowsHtml}
                <tr class="subtot">
                  <th scope="row">${rec.year}년 합계</th>
                  <td class="num" data-label="본조 전출액">${fmtWon(rec.hqTotal)}</td>
                  <td class="num" data-label="지부 기재액">${fmtWon(rec.branchTotal)}</td>
                  <td class="ctr" data-label="차액(지부-본조)"><b>${rec.diffTotal === 0 ? '0원 (일치)' : `${fmtSigned(rec.diffTotal)}원`}</b></td>
                  <td data-label="비교 메모">일치 ${rec.matchedMonths}개월 / 차이 ${rec.mismatchedMonths}개월</td>
                </tr>
              </tbody>
            </table>
          </div>
          ${notesHtml}
        </article>`;
      })
      .join('\n');

    const reconSkippedNotice =
      reconWithoutHq.length > 0
        ? `<p class="branch-muted-note">※ ${reconWithoutHq
            .map((r) => `${r.year}년`)
            .join(', ')}은 본조 거래 단위 통합원장 개시(2023-01) 이전 기간이므로 월별 교차대조 대상에서 제외됩니다.</p>`
        : '';

    // 4. Year-by-year original settlements (newest first)
    const descSettlements = [...settlements].reverse();
    const summaryById = new Map(summaries.map((s) => [s.id, s]));

    const yearChipsHtml = [
      `<button type="button" class="year-chip" data-branch-year="all" aria-pressed="true"><span class="year-chip-main">전체 ${descSettlements.length}개년</span></button>`,
      ...descSettlements.map(
        (s) =>
          `<button type="button" class="year-chip" data-branch-year="${s.year}" data-year-tone="${yearTone(s.year)}" aria-pressed="false"><span class="year-chip-main"><span class="year-chip-swatch" aria-hidden="true"></span><span>${s.year}년</span></span><span class="year-chip-meta">${s.expenses.length}항목</span></button>`,
      ),
    ].join('\n      ');

    const yearDetailSectionsHtml = descSettlements
      .map((s) => {
        const sum = summaryById.get(s.id)!;
        const grantRowsHtml = s.income.grantsMonthly
          .map((g) => {
            const mLabel = `${g.month}월${g.attrYm ? ` (귀속 ${g.attrYm})` : ''}`;
            return `<tr>
              <th scope="row">${escapeHtml(mLabel)}</th>
              <td class="num" data-label="교부금액">${fmtWon(g.amount)}</td>
              <td data-label="원문 비고"${g.note ? '' : ' class="empty-cell"'}>${escapeHtml(g.note ?? '')}</td>
            </tr>`;
          })
          .join('\n');

        const expenseRowsHtml = s.expenses
          .map((e) => {
            const confLabel = CONFIDENCE_LABELS[e.mappedCoa.confidence];
            const riskTag = e.doubleCountRisk
              ? ' <span class="branch-badge" data-tone="warn">이중계산 주의</span>'
              : '';
            const mapTitle = e.mappedCoa.mappingNote
              ? ` title="${escapeAttr(e.mappedCoa.mappingNote)}"`
              : '';
            return `<tr>
              <td class="ctr" data-label="원문 구분">${escapeHtml(e.legacyGroup)}</td>
              <th scope="row">${escapeHtml(e.legacyItem)}</th>
              <td class="num num-exp" data-label="집행금액">${fmtWon(e.amount)}</td>
              <td data-label="원문 비고"${e.note ? '' : ' class="empty-cell"'}>${escapeHtml(e.note)}</td>
              <td class="coa-cell" data-label="현행 참고 매핑"${mapTitle}>
                <span class="coa-path"><span class="coa-gwan">${escapeHtml(e.mappedCoa.gwan)} <span class="coa-sep">&gt;</span></span> <b class="coa-mok">${escapeHtml(e.mappedCoa.mok)}</b></span>
                <span class="branch-badge" data-confidence="${escapeAttr(e.mappedCoa.confidence)}">${escapeHtml(confLabel)}</span>${riskTag}
              </td>
            </tr>`;
          })
          .join('\n');

        const carryNoteHtml = s.income.carryOver.note
          ? `<div class="branch-cell-note">${escapeHtml(s.income.carryOver.note)}</div>`
          : '';

        const extraNotesHtml =
          s.reconciliationNotes.length > 0
            ? `<div class="branch-note-list">
                <ul>
                  ${s.reconciliationNotes
                    .map(
                      (n) =>
                        `<li><span class="branch-badge" data-tone="${n.status === 'unverified' ? 'diff' : 'info'}">${escapeHtml(RECON_STATUS_LABELS[n.status] ?? n.status)}</span> ${escapeHtml(n.summary)}</li>`,
                    )
                    .join('\n                  ')}
                </ul>
              </div>`
            : '';

        return `<article id="year-${s.year}" class="branch-year-section" data-branch-section="${s.year}" data-year-tone="${yearTone(s.year)}">
          <div class="branch-block-head">
            <div>
              <h3>${escapeHtml(s.title)}</h3>
              <p class="branch-block-sub">대상 기간: ${escapeHtml(s.period.from)} ~ ${escapeHtml(s.period.to)} · ${escapeHtml(s.sourceNote)}</p>
            </div>
            <div class="branch-year-figures">
              <span>원문 세입 <b>${fmtWon(sum.reportedRevenue)}원</b></span>
              <span>세출 <b>${fmtWon(sum.expenditure)}원</b></span>
              <span>기말잔액 <b>${fmtWon(sum.endingBalance)}원</b></span>
            </div>
          </div>

          <h4 class="branch-subhead">가. 수입 원문 내역</h4>
          <div class="branch-income-grid">
            <div tabindex="0" role="region" aria-label="${s.year}년 월별 교부금 내역" class="table-wrapper">
              <table>
                <caption class="visually-hidden">${s.year}년 월별 교부금 원문 내역</caption>
                <thead><tr><th scope="col">월</th><th scope="col">교부금액(원)</th><th scope="col">원문 비고</th></tr></thead>
                <tbody>
                  ${grantRowsHtml}
                  <tr class="subtot"><th scope="row">교부금 합계</th><td class="num" data-label="교부금액">${fmtWon(sum.grantsTotal)}</td><td data-label="원문 비고">${sum.grantsMonthCount}개월 수령 (월평균 ${fmtWon(sum.avgMonthlyGrant)}원)</td></tr>
                </tbody>
              </table>
            </div>

            <div tabindex="0" role="region" aria-label="${s.year}년 수입 총괄" class="table-wrapper">
              <table>
                <caption class="visually-hidden">${s.year}년 수입 항목별 총괄</caption>
                <thead><tr><th scope="col">원문 수입 항목</th><th scope="col">금액(원)</th><th scope="col">현행 기준 구분</th></tr></thead>
                <tbody>
                  <tr><th scope="row">가. 교부금 합계</th><td class="num" data-label="금액">${fmtWon(sum.grantsTotal)}</td><td data-label="현행 구분">내부이전(전입)</td></tr>
                  <tr><th scope="row">나. 기부금 &amp; 찬조금</th><td class="num" data-label="금액">${fmtWon(sum.donations)}</td><td data-label="현행 구분">기부·찬조수입</td></tr>
                  <tr><th scope="row">라. 결산이자 및 기타</th><td class="num" data-label="금액">${fmtWon(sum.interestAndOther)}</td><td data-label="현행 구분">기타수입</td></tr>
                  <tr class="subtot"><th scope="row">현행 기준 당기순수입 (이월 제외)</th><td class="num num-inc" data-label="금액">${fmtWon(sum.currentIncome)}</td><td data-label="현행 구분">가+나+라 합계</td></tr>
                  <tr><th scope="row">다. ${escapeHtml(s.income.carryOver.reportedLabel)}${carryNoteHtml}</th><td class="num" data-label="금액">${fmtWon(sum.carryOver)}</td><td data-label="현행 구분">기초이월 (기초잔액)</td></tr>
                  <tr class="subtot"><th scope="row">원문 세입 합계 (이월 포함)</th><td class="num" data-label="금액">${fmtWon(sum.reportedRevenue)}</td><td data-label="현행 구분">기초잔액 + 당기순수입</td></tr>
                </tbody>
              </table>
            </div>
          </div>

          <h4 class="branch-subhead">나. 항목별 지출 원문 내역 및 현행 계정 참고 매핑</h4>
          <div tabindex="0" role="region" aria-label="${s.year}년 항목별 지출 원문 내역" class="table-wrapper">
            <table>
              <caption class="visually-hidden">${s.year}년 항목별 지출 원문 내역</caption>
              <thead>
                <tr>
                  <th scope="col">원문 구분</th>
                  <th scope="col">원문 항목</th>
                  <th scope="col">집행금액(원)</th>
                  <th scope="col">원문 비고</th>
                  <th scope="col">현행 3단계 참고 매핑</th>
                </tr>
              </thead>
              <tbody>
                ${expenseRowsHtml}
                <tr class="subtot">
                  <td class="empty-cell"></td>
                  <th scope="row">세출 합계</th>
                  <td class="num num-exp" data-label="집행금액">${fmtWon(sum.expenditure)}</td>
                  <td data-label="원문 비고">기말잔액 ${fmtWon(sum.endingBalance)}원</td>
                  <td data-label="현행 참고 매핑">원문 1원 단위 검산 일치</td>
                </tr>
              </tbody>
            </table>
          </div>
          ${extraNotesHtml}
        </article>`;
      })
      .join('\n');

    const navBar = `<nav class="report-nav-bar" aria-label="지부 결산서 이동">
      <a class="btn secondary small" href="../index.html">← 전체 보고서 목록</a>
      <a class="btn secondary small" href="../../coa.html">회계기준·단위 안내 →</a>
    </nav>`;

    const title = `${unit.officialName} 과거 연차 결산서 (${minY}~${maxY}년)`;
    const bodyHtml = `
  <header class="page-masthead">
    <div>
      <h1>${escapeHtml(title)}</h1>
      <p class="lead">${escapeHtml(unit.fullName)}의 거래 단위 원장 도입 이전 연간 요약 결산서 원문, 현행 5대 관 참고 환산 및 본조 교부금 교차대조 기록입니다.</p>
    </div>
    <div class="masthead-meta">
      <span class="data-stamp">연간 요약본 · ${grp.years.length}개년 (${minY}~${maxY})</span>
    </div>
  </header>

  ${navBar}

  <div class="privacy-notice-banner">
    <strong>분리 집계 안내</strong>: 이 자료는 거래 단위 통합원장 도입 이전에 지부가 연 단위로 작성·보고한 <b>요약 결산서</b>입니다. 일자별 거래 건수와 잔액 흐름이 없는 연간 합계 자료이므로, 본조 대시보드 및 공개 거래 탐색기 합계와는 <b>분리 집계</b>하며 원문 수치와 항목을 그대로 보존합니다.
  </div>

  <div class="kpi-strip" role="region" aria-label="${escapeAttr(unit.officialName)} ${minY}~${maxY}년 결산 요약">
    <div class="kpi"><div class="label">대상 기간</div><div class="value">${minY}~${maxY}년</div><div class="sub">${grp.years.length}개년 연속 이월 검산 일치</div></div>
    <div class="kpi" data-tone="income"><div class="label">누적 당기순수입</div><div class="value">${fmtWon(totalCurrentInc)}원</div><div class="sub">이월 제외 · 교부금 ${fmtWon(totalGrants)}원</div></div>
    <div class="kpi" data-tone="expense"><div class="label">누적 사업지출</div><div class="value">${fmtWon(totalExp)}원</div><div class="sub">활동비·행사비 원문 합계</div></div>
    <div class="kpi" data-tone="balance"><div class="label">${maxY}년 말 기말잔액</div><div class="value">${fmtWon(latestSum.endingBalance)}원</div><div class="sub">${maxY + 1}년 기초이월 기준선</div></div>
  </div>

  <section class="section-band" aria-labelledby="sec-branch-trend">
    <div class="section-head">
      <h2 id="sec-branch-trend">1. 연도별 수지 추이 요약 (${minY}~${maxY}년)</h2>
      <span class="section-sub">원문 세입(통장이월 포함)과 현행 기준 당기순수입(이월 제외) 병기</span>
    </div>
    <div class="chart-grid">
      <section class="chart-card full">
        <div class="chart-head">
          <h3>연도별 당기순수입·사업지출 및 기말잔액 추이</h3>
          <span class="chart-hint">단위: 만원 · 통장이월 제외 순수입 기준</span>
        </div>
        <div class="svg-chart-body">${svgFlow}</div>
      </section>
    </div>
    <div tabindex="0" role="region" aria-labelledby="sec-branch-trend" class="table-wrapper">
      <table>
        <caption class="visually-hidden">${escapeHtml(unit.officialName)} 연도별 수지 요약표</caption>
        <thead>
          <tr>
            <th scope="col">연도</th>
            <th scope="col">기초이월</th>
            <th scope="col">교부금</th>
            <th scope="col">기부·찬조</th>
            <th scope="col">이자·기타</th>
            <th scope="col">원문 세입합계</th>
            <th scope="col">당기순수입(이월제외)</th>
            <th scope="col">사업지출</th>
            <th scope="col">기말잔액</th>
          </tr>
        </thead>
        <tbody>
          ${yearSummaryRowsHtml}
        </tbody>
      </table>
    </div>
  </section>

  <section class="section-band" aria-labelledby="sec-branch-gwan">
    <div class="section-head">
      <h2 id="sec-branch-gwan">2. 현행 5대 관(대분류) 참고 환산 비교</h2>
      <span class="section-sub">관행적 항목(활동비·행사비)을 현행 3단계 회계기준으로 참고 대응</span>
    </div>
    <div class="chart-grid">
      <section class="chart-card full">
        <div class="chart-head">
          <h3>${minY}~${maxY}년 누적 지출의 현행 5대 관 참고 비중</h3>
          <span class="chart-hint">원문 항목 비고 기준 참고 분류 · 본조 합계 미합산</span>
        </div>
        <div class="svg-chart-body">${svgGwan}</div>
      </section>
    </div>
    <div tabindex="0" role="region" aria-labelledby="sec-branch-gwan" class="table-wrapper">
      <table>
        <caption class="visually-hidden">${escapeHtml(unit.officialName)} 현행 5대 관 참고 환산 비교표</caption>
        <thead>
          <tr>
            <th scope="col">현행 대분류(관)</th>
            ${gwanMatrixHeadCols}
            <th scope="col">누적 합계</th>
            <th scope="col">비중</th>
          </tr>
        </thead>
        <tbody>
          ${gwanMatrixRowsHtml}
          <tr class="subtot">
            <th scope="row">사업지출 합계</th>
            ${gwanTotalCells}
            <td class="num" data-label="누적 합계"><b>${fmtWon(totalExp)}</b></td>
            <td class="num" data-label="비중">100.0%</td>
          </tr>
        </tbody>
      </table>
    </div>
    <p class="branch-muted-note">※ 참고 매핑 등급: <b>정확</b>(현행 세목과 1:1 대응), <b>근사</b>(포괄 항목을 주 목적 기준으로 대응), <b>혼재</b>(복수 성격이 섞여 해석 주의). 특히 <code>대외기부 및 찬조금</code> 누적 ${fmtWon(totalDoubleCountRisk)}원은 본조로 전달된 내부 <code>지부 찬조</code>가 포함되어 있을 가능성이 있어 본조·지부 단순 합산 대상에서 제외합니다.</p>
  </section>

  <section class="section-band" aria-labelledby="sec-branch-recon">
    <div class="section-head">
      <h2 id="sec-branch-recon">3. 본조 원장 교부금 교차대조</h2>
      <span class="section-sub">본조 공개 원장(내부이전·지부 교부금)과 지부 결산서 월별 기재액 대조</span>
    </div>
    ${reconBlocksHtml || '<p class="branch-muted-note">교차대조할 본조 원장 기간 데이터가 없습니다.</p>'}
    ${reconSkippedNotice}
  </section>

  <section class="section-band" aria-labelledby="sec-branch-raw">
    <div class="section-head">
      <h2 id="sec-branch-raw">4. 연도별 원문 결산서 (${minY}~${maxY}년)</h2>
      <span class="section-sub">원문 항목·비고 100% 보존 및 현행 참고 매핑 병기</span>
    </div>
    <div class="year-filter-bar" role="group" aria-label="결산 연도 필터">
      ${yearChipsHtml}
    </div>
    ${yearDetailSectionsHtml}
  </section>

  <nav class="report-nav-bar bottom" aria-label="하단 지부 결산서 이동">
    <a class="btn secondary small" href="../index.html">← 전체 보고서 목록</a>
    <a class="btn secondary small" href="../../coa.html">회계기준·단위 안내 →</a>
  </nav>`;

    const filterScript = `<script>
(function(){
  var chips=document.querySelectorAll('.year-chip[data-branch-year]');
  var secs=document.querySelectorAll('.branch-year-section[data-branch-section]');
  chips.forEach(function(btn){
    btn.addEventListener('click',function(){
      var target=btn.getAttribute('data-branch-year');
      chips.forEach(function(c){c.setAttribute('aria-pressed',String(c===btn));});
      secs.forEach(function(s){
        s.hidden=(target!=='all'&&s.getAttribute('data-branch-section')!==target);
      });
    });
  });
})();
</script>`;

    writeOutFile(
      outDir,
      route,
      renderPageShell({
        title,
        description: `${unit.fullName} ${minY}~${maxY}년 과거 연차 결산서(요약본) 및 본조 교부금 교차대조`,
        activeNav: 'accounting',
        route,
        prefix,
        baseUrl,
        assets,
        styles: ['accounting-charts', 'branch-settlements'],
        subnavHtml: renderAccountingSubnav('../../', 'reports'),
        bodyHtml,
        extraScriptsHtml: filterScript,
        robots: isPublicListed ? undefined : 'noindex, nofollow',
      }),
    );

    pages += 1;
    if (isPublicListed) {
      publicRoutes.push(route);
    }
  }

  return { pages, publicRoutes };
}
