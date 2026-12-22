/**
 * Pure Decision Intelligence & Reasoning Engine:
 * - k-hop subgraph extraction
 * - Rebuttal matrix assembly
 * - Employment-group treatment timeline matrix (2021~2026)
 * - Labor-Management Council (노사협의회) tracker
 * - 3-clock alerts (unanswered outbound letters, 3y wage statute, 3m fair-rep deadline)
 * - Multi-mode decision brief renderer (negotiation, letter, hearing, op_committee)
 *   with optional PII redaction via existing person-normalizer / privacy helpers.
 * Zero external I/O dependencies (ADR-0001 / ADR-0004).
 */
import {
  DOC_ROLE_LABELS,
  NODE_KIND_LABELS,
  NORM_TIER_ORDER,
  type ActionClockKind,
  type ActionStatus,
  type BriefMode,
  type KgEdge,
  type KgNode,
  type KgNodeKind,
  type NormTier,
} from './decision-ontology.js';
import {
  collectPersonEmails,
  collectPersonNames,
  collectPersonPhones,
} from './person-normalizer.js';
import {
  GENERIC_FAMILY_EVENT_RE,
  PERSONAL_EMAIL_RE,
  PHONE_RE,
} from './privacy-patterns.js';
import type { DirectoryBundle } from './types.js';

export interface RebuttalRow {
  employerClaim: KgNode;
  unionRebuttal: KgNode;
  sourceRef: string;
  keyFigures: string[];
  linkedExhibits: KgNode[];
  sourceDocId: string;
}

export interface TreatmentCell {
  termCategory: string;
  year: string;
  employmentGroup: string;
  excerpt: string;
  figures: string[];
  clauseRef?: string | null;
  scopeNote?: string | null;
  docId: string;
  issuedOn: string | null;
}

export interface UnansweredLetterAlert {
  docId: string;
  title: string;
  caseId: string | null;
  issuedOn: string;
  elapsedDays: number;
  severity: 'watch' | 'warning' | 'overdue';
}

export interface ActionAlertItem {
  actionId: string;
  caseId: string | null;
  title: string;
  status: ActionStatus;
  clockKind: ActionClockKind;
  dueDate: string | null;
  baseDate: string | null;
  ownerRole: string;
  note: string;
  daysRemaining: number | null;
  severity: 'overdue' | 'due_soon' | 'active' | 'completed';
}

export interface DecisionAlerts {
  todayIso: string;
  unansweredLetters: UnansweredLetterAlert[];
  actions: ActionAlertItem[];
}

export interface OpCommitteeQuorumInfo {
  votingCount: number;
  observerCount: number;
  quorumRequired: number;
}

export interface BriefInputData {
  caseNode: KgNode;
  agendaNode?: KgNode | null;
  rebuttals: RebuttalRow[];
  precedents: Array<{ node: KgNode; polarity: string }>;
  norms: KgNode[];
  exhibits: KgNode[];
  councilItems: KgNode[];
  recentDocs: KgNode[];
  portalDocs: KgNode[];
  financeTxs: KgNode[];
  alerts: DecisionAlerts;
}

export interface RenderBriefOptions {
  mode: BriefMode;
  redactPii: boolean;
  directoryBundle?: Partial<DirectoryBundle> | null;
  opCommitteeQuorum?: OpCommitteeQuorumInfo | null;
  generatedOn: string;
}

export interface RenderedBrief {
  title: string;
  mode: BriefMode;
  redacted: boolean;
  markdown: string;
  html: string;
}

function escapeHtml(text: string): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function diffDaysUtc(fromIso: string, toIso: string): number {
  const a = Date.parse(`${fromIso}T00:00:00Z`);
  const b = Date.parse(`${toIso}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / 86400000);
}

export function extractSubgraph(
  nodes: ReadonlyArray<KgNode>,
  edges: ReadonlyArray<KgEdge>,
  seedIds: ReadonlyArray<string>,
  maxHops = 2,
  options?: { kinds?: KgNodeKind[]; maxNodes?: number },
): { nodes: KgNode[]; edges: KgEdge[] } {
  const nodeById = new Map(nodes.map((n) => [n.nodeId, n]));
  const adj = new Map<string, KgEdge[]>();
  for (const e of edges) {
    const out = adj.get(e.srcId) ?? [];
    out.push(e);
    adj.set(e.srcId, out);
    const inc = adj.get(e.dstId) ?? [];
    inc.push(e);
    adj.set(e.dstId, inc);
  }

  const limit = Math.max(10, Math.min(options?.maxNodes ?? 80, 200));
  const kindSet = options?.kinds && options.kinds.length > 0 ? new Set(options.kinds) : null;
  const visited = new Set<string>();
  const queue: Array<{ id: string; depth: number }> = [];

  for (const seed of seedIds) {
    if (nodeById.has(seed) && !visited.has(seed)) {
      visited.add(seed);
      queue.push({ id: seed, depth: 0 });
    }
  }

  while (queue.length > 0 && visited.size < limit) {
    const cur = queue.shift()!;
    if (cur.depth >= maxHops) continue;
    for (const e of adj.get(cur.id) ?? []) {
      const nextId = e.srcId === cur.id ? e.dstId : e.srcId;
      if (visited.has(nextId)) continue;
      const nextNode = nodeById.get(nextId);
      if (!nextNode) continue;
      if (kindSet && !kindSet.has(nextNode.kind)) continue;
      visited.add(nextId);
      queue.push({ id: nextId, depth: cur.depth + 1 });
      if (visited.size >= limit) break;
    }
  }

  const subNodes = [...visited]
    .map((id) => nodeById.get(id)!)
    .filter(Boolean);
  const subEdges = edges.filter((e) => visited.has(e.srcId) && visited.has(e.dstId));
  return { nodes: subNodes, edges: subEdges };
}

export function buildRebuttalMatrix(
  nodes: ReadonlyArray<KgNode>,
  edges: ReadonlyArray<KgEdge>,
  caseId?: string | null,
): RebuttalRow[] {
  const nodeById = new Map(nodes.map((n) => [n.nodeId, n]));
  const rows: RebuttalRow[] = [];

  for (const e of edges) {
    if (e.predicate !== 'REBUTS') continue;
    const rebut = nodeById.get(e.srcId);
    const claim = nodeById.get(e.dstId);
    if (!rebut || !claim) continue;
    if (caseId && rebut.caseId !== caseId && claim.caseId !== caseId) continue;

    const exhibitIds = new Set<string>();
    for (const link of edges) {
      if (
        (link.srcId === rebut.nodeId && link.predicate === 'SUPPORTED_BY') ||
        (link.srcId === claim.nodeId && link.predicate === 'CONTRADICTED_BY')
      ) {
        const target = nodeById.get(link.dstId);
        if (target?.kind === 'evidence') exhibitIds.add(target.nodeId);
      }
    }

    rows.push({
      employerClaim: claim,
      unionRebuttal: rebut,
      sourceRef: String(rebut.props.sourceRef ?? claim.props.sourceRef ?? ''),
      keyFigures: Array.isArray(rebut.props.keyFigures)
        ? rebut.props.keyFigures.map(String)
        : [],
      linkedExhibits: [...exhibitIds].map((id) => nodeById.get(id)!).filter(Boolean),
      sourceDocId: String(rebut.props.docId ?? ''),
    });
  }

  return rows;
}

export function buildTreatmentComparisonMatrix(
  nodes: ReadonlyArray<KgNode>,
  termCategory?: string,
): {
  categories: string[];
  years: string[];
  groups: string[];
  cells: TreatmentCell[];
} {
  const termNodes = nodes.filter(
    (n) => n.kind === 'norm' && n.props.isTreatmentTerm === true,
  );
  const filtered = termCategory
    ? termNodes.filter((n) => String(n.props.termCategory ?? '') === termCategory)
    : termNodes;

  const categories = [...new Set(filtered.map((n) => String(n.props.termCategory ?? '')))].sort((a, b) =>
    a.localeCompare(b, 'ko'),
  );
  const years = [...new Set(filtered.map((n) => String(n.props.year ?? '')))].sort();
  const groups = [...new Set(filtered.map((n) => String(n.props.employmentGroup ?? '')))].sort((a, b) =>
    a.localeCompare(b, 'ko'),
  );

  const cells: TreatmentCell[] = filtered
    .map((n) => ({
      termCategory: String(n.props.termCategory ?? ''),
      year: String(n.props.year ?? ''),
      employmentGroup: String(n.props.employmentGroup ?? ''),
      excerpt: String(n.props.excerpt ?? n.summary),
      figures: Array.isArray(n.props.figures) ? n.props.figures.map(String) : [],
      clauseRef: typeof n.props.clauseRef === 'string' ? n.props.clauseRef : null,
      scopeNote: typeof n.props.scopeNote === 'string' ? n.props.scopeNote : null,
      docId: String(n.props.docId ?? ''),
      issuedOn: typeof n.props.issuedOn === 'string' ? n.props.issuedOn : null,
    }))
    .sort(
      (a, b) =>
        a.termCategory.localeCompare(b.termCategory, 'ko') ||
        a.year.localeCompare(b.year) ||
        a.employmentGroup.localeCompare(b.employmentGroup, 'ko'),
    );

  return { categories, years, groups, cells };
}

export function buildCouncilTracker(
  nodes: ReadonlyArray<KgNode>,
  edges: ReadonlyArray<KgEdge>,
  filter?: {
    query?: string;
    resolutionStatus?: string;
    principalOnly?: boolean;
    caseId?: string;
  },
): KgNode[] {
  const q = filter?.query?.trim().toLowerCase() ?? '';
  const principalSet = new Set(
    edges.filter((e) => e.predicate === 'REFERS_TO_PRINCIPAL').map((e) => e.srcId),
  );
  const caseMatches = filter?.caseId
    ? new Set(
        edges
          .filter(
            (e) =>
              (e.predicate === 'ADDRESSES_CASE' || e.predicate === 'BELONGS_TO_CASE') &&
              e.dstId === filter.caseId,
          )
          .map((e) => e.srcId),
      )
    : null;

  return nodes
    .filter((n) => n.kind === 'council_item')
    .filter((n) => {
      if (filter?.principalOnly && !principalSet.has(n.nodeId) && !n.props.refersToPrincipal) {
        return false;
      }
      if (filter?.resolutionStatus && String(n.props.resolutionStatus ?? '') !== filter.resolutionStatus) {
        return false;
      }
      if (caseMatches && !caseMatches.has(n.nodeId)) return false;
      if (q) {
        const hay = `${n.label} ${n.summary} ${String(n.props.agenda ?? '')} ${String(n.props.outcome ?? '')} ${String(n.props.department ?? '')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => String(b.props.meetingDate ?? '').localeCompare(String(a.props.meetingDate ?? '')));
}

export function detectActionAlerts(
  nodes: ReadonlyArray<KgNode>,
  edges: ReadonlyArray<KgEdge>,
  todayIso: string,
): DecisionAlerts {
  const repliedToIds = new Set(
    edges.filter((e) => e.predicate === 'REPLIES_TO').map((e) => e.dstId),
  );

  const unansweredLetters: UnansweredLetterAlert[] = [];
  for (const n of nodes) {
    if (n.kind !== 'document') continue;
    if (n.props.docRole !== 'official_sent') continue;
    const issuedOn = typeof n.props.issuedOn === 'string' ? n.props.issuedOn : null;
    if (!issuedOn || n.props.datePrecision !== 'exact_day') continue;
    if (repliedToIds.has(n.nodeId)) continue;

    const elapsedDays = diffDaysUtc(issuedOn, todayIso);
    if (elapsedDays < 0) continue;
    const severity: UnansweredLetterAlert['severity'] =
      elapsedDays >= 14 ? 'overdue' : elapsedDays >= 7 ? 'warning' : 'watch';
    unansweredLetters.push({
      docId: n.nodeId,
      title: n.label,
      caseId: n.caseId,
      issuedOn,
      elapsedDays,
      severity,
    });
  }
  unansweredLetters.sort((a, b) => b.elapsedDays - a.elapsedDays);

  const actions: ActionAlertItem[] = nodes
    .filter((n) => n.kind === 'action')
    .map((n) => {
      const status = (n.props.actionStatus as ActionStatus) ?? 'open';
      const dueDate = typeof n.props.dueDate === 'string' ? n.props.dueDate : null;
      const daysRemaining = dueDate ? diffDaysUtc(todayIso, dueDate) : null;
      let severity: ActionAlertItem['severity'] = 'active';
      if (status === 'completed') severity = 'completed';
      else if (status === 'overdue' || (daysRemaining !== null && daysRemaining < 0)) severity = 'overdue';
      else if (daysRemaining !== null && daysRemaining <= 14) severity = 'due_soon';

      return {
        actionId: n.nodeId,
        caseId: n.caseId,
        title: n.label,
        status,
        clockKind: (n.props.clockKind as ActionClockKind) ?? 'general',
        dueDate,
        baseDate: typeof n.props.baseDate === 'string' ? n.props.baseDate : null,
        ownerRole: String(n.props.ownerRole ?? ''),
        note: n.summary,
        daysRemaining,
        severity,
      };
    })
    .sort((a, b) => {
      const rank = { overdue: 0, due_soon: 1, active: 2, completed: 3 };
      return (
        rank[a.severity] - rank[b.severity] ||
        (a.daysRemaining ?? 9999) - (b.daysRemaining ?? 9999)
      );
    });

  return { todayIso, unansweredLetters, actions };
}

export function redactDecisionText(
  text: string,
  bundle?: Partial<DirectoryBundle> | null,
): string {
  if (!text) return text;
  let out = text;

  // Mask known phone numbers & emails from DirectoryBundle first
  if (bundle) {
    for (const ph of collectPersonPhones(bundle)) {
      if (ph.length >= 7) out = out.split(ph).join('[연락처 비식별]');
    }
    for (const em of collectPersonEmails(bundle)) {
      if (em.length >= 5) out = out.split(em).join('[이메일 비식별]');
    }
  }

  // Generic phone/email/family-event regexes
  out = out.replace(PHONE_RE, '[연락처 비식별]');
  out = out.replace(PERSONAL_EMAIL_RE, '[이메일 비식별]');
  out = out.replace(GENERIC_FAMILY_EVENT_RE, '[경조사 비식별]');

  // Known member/external names & forbidden aliases (longest first)
  if (bundle) {
    const names = collectPersonNames(bundle);
    const aliases = (bundle.aliases ?? [])
      .map((a) => String(a.alias ?? '').trim())
      .filter((a) => a.length >= 2);
    const tokens = [...new Set([...names, ...aliases])].sort((a, b) => b.length - a.length);
    for (const token of tokens) {
      if (token.length >= 2 && out.includes(token)) {
        out = out.split(token).join('[비식별]');
      }
    }
  }

  return out;
}

const BRIEF_MODE_LABELS: Record<BriefMode, string> = {
  negotiation: '교섭 대비 브리프',
  letter: '후속 촉구·발신 공문 기안 근거팩',
  hearing: '심문회의·법리 대응 브리프',
  op_committee: '운영위원회(OP_COMMITTEE) 상정 브리프',
};

export function renderDecisionBrief(
  data: BriefInputData,
  options: RenderBriefOptions,
): RenderedBrief {
  const scrub = (s: string): string =>
    options.redactPii ? redactDecisionText(s, options.directoryBundle) : s;

  const modeLabel = BRIEF_MODE_LABELS[options.mode];
  const title = data.agendaNode
    ? `${data.caseNode.label} — ${data.agendaNode.label} (${modeLabel})`
    : `${data.caseNode.label} — ${modeLabel}`;

  const lines: string[] = [];
  lines.push(`# ${scrub(title)}`);
  lines.push('');
  lines.push(`- **작성 기준일**: ${options.generatedOn}`);
  lines.push(`- **브리프 목적**: ${modeLabel}`);
  lines.push(`- **개인정보 보호 모드**: ${options.redactPii ? '외부 공유용 비식별 적용 (실명·연락처 마스킹)' : '내부 집행부 열람용 (원문)'}`);
  lines.push(`- **관할·포럼**: ${String(data.caseNode.props.forum ?? '-')}`);
  lines.push(`- **진행 상태**: ${String(data.caseNode.props.status ?? '-')}`);
  const caseNums = Array.isArray(data.caseNode.props.caseNumbers)
    ? (data.caseNode.props.caseNumbers as string[]).join(', ')
    : '';
  if (caseNums) lines.push(`- **관련 사건번호**: ${caseNums}`);
  lines.push('');

  if (options.mode === 'op_committee' && options.opCommitteeQuorum) {
    const q = options.opCommitteeQuorum;
    lines.push('## 운영위원회(OP_COMMITTEE) 의결 요건');
    lines.push(
      `- 재적 의결위원: **${q.votingCount}명** · 과반 의결정족수: **${q.quorumRequired}명 이상 찬성** · 배석(감사·외부감사, 정족수 불산입): **${q.observerCount}명**`,
    );
    lines.push('');
  }

  lines.push('## 1. 사안 요약');
  lines.push(scrub(data.caseNode.summary));
  lines.push('');

  if (data.agendaNode) {
    lines.push('## 선택 안건 상세');
    lines.push(`### ${scrub(data.agendaNode.label)}`);
    lines.push(scrub(String(data.agendaNode.props.excerpt ?? data.agendaNode.summary)));
    lines.push('');
  }

  if (data.rebuttals.length > 0) {
    lines.push('## 2. 주장·반박 대조표 (핵심 수치 포함)');
    lines.push('| 상대방 주장 | 노조 반박 및 핵심 수치 | 근거 자료 |');
    lines.push('| :--- | :--- | :--- |');
    for (const r of data.rebuttals) {
      const fig = r.keyFigures.length > 0 ? ` [${r.keyFigures.join(', ')}]` : '';
      lines.push(
        `| ${scrub(r.employerClaim.summary.replace(/\n/g, ' '))} | ${scrub(r.unionRebuttal.summary.replace(/\n/g, ' '))}${fig} | ${scrub(r.sourceRef || r.linkedExhibits.map((ex) => String(ex.props.exhibitNo ?? ex.label)).join(', '))} |`,
      );
    }
    lines.push('');
  }

  if (data.precedents.length > 0) {
    lines.push('## 3. 관련 판례·결정 (논증 극성별)');
    const polLabel: Record<string, string> = {
      binding_ruling: '당해/동종 확정(원용 무기)',
      supporting: '참조 원용',
      distinguishing: '구별·반박 대상',
      rebutting: '탄핵 근거',
      neutral: '참조',
    };
    for (const p of data.precedents) {
      lines.push(`- **[${polLabel[p.polarity] ?? p.polarity}]** ${scrub(p.node.label)} — ${scrub(p.node.summary)}`);
    }
    lines.push('');
  }

  if (data.norms.length > 0) {
    const sortedNorms = [...data.norms].sort(
      (a, b) =>
        (NORM_TIER_ORDER[(a.props.tier as NormTier) ?? 'statute'] ?? 99) -
        (NORM_TIER_ORDER[(b.props.tier as NormTier) ?? 'statute'] ?? 99),
    );
    lines.push('## 4. 근거 규범·협약 조문');
    for (const n of sortedNorms.slice(0, 20)) {
      lines.push(`- ${scrub(n.label)}: ${scrub(n.summary.replace(/\n/g, ' ').slice(0, 140))}`);
    }
    lines.push('');
  }

  if (data.councilItems.length > 0) {
    lines.push('## 5. 관련 노사협의회 이력 (원청·공생협의체 연계 포함)');
    for (const ci of data.councilItems.slice(0, 15)) {
      lines.push(
        `- **${String(ci.props.meetingDate || '일자미상')} [${String(ci.props.resolutionStatus ?? '')}]** ${scrub(ci.label)} → ${scrub(ci.summary.replace(/\n/g, ' ').slice(0, 160))}`,
      );
    }
    lines.push('');
  }

  if (data.exhibits.length > 0) {
    lines.push('## 6. 제출 서증(호증) 목록');
    for (const ex of data.exhibits.slice(0, 25)) {
      lines.push(`- ${scrub(ex.label)}`);
    }
    lines.push('');
  }

  const unansweredForCase = data.alerts.unansweredLetters.filter(
    (u) => !u.caseId || u.caseId === data.caseNode.nodeId,
  );
  if (unansweredForCase.length > 0 || data.alerts.actions.length > 0) {
    lines.push('## 7. 미회신 공문 및 후속조치·기한 점검');
    for (const u of unansweredForCase) {
      lines.push(`- **[미회신 · ${u.elapsedDays}일 경과]** ${scrub(u.title)} (${u.issuedOn} 발신)`);
    }
    for (const a of data.alerts.actions.filter((x) => x.caseId === data.caseNode.nodeId)) {
      lines.push(
        `- **[${a.status}${a.dueDate ? ` · 기한 ${a.dueDate}` : ''}]** ${scrub(a.title)} — ${scrub(a.note)}`,
      );
    }
    lines.push('');
  }

  if (data.recentDocs.length > 0) {
    lines.push('## 8. 주요 문서 연표');
    for (const d of data.recentDocs.slice(0, 15)) {
      const role = DOC_ROLE_LABELS[d.props.docRole as keyof typeof DOC_ROLE_LABELS] ?? '';
      lines.push(
        `- ${String(d.props.issuedOn ?? '날짜미상')} · [${role}] ${scrub(d.label)}`,
      );
    }
    lines.push('');
  }

  if (data.portalDocs.length > 0 || data.financeTxs.length > 0) {
    lines.push('## 9. 포털 정본 및 관련 재정 집행 요약');
    for (const pd of data.portalDocs.slice(0, 10)) {
      lines.push(`- [포털] ${scrub(pd.label)} (${String(pd.props.publishedOn ?? '')})`);
    }
    if (data.financeTxs.length > 0) {
      const total = data.financeTxs.reduce(
        (acc, tx) => acc + (Number(tx.props.expAmount) || 0),
        0,
      );
      lines.push(
        `- 관련 \`교섭·투쟁·권익비\` 집행: **${data.financeTxs.length}건 · 합계 ${total.toLocaleString('ko-KR')}원** (개인 비식별 집계)`,
      );
    }
    lines.push('');
  }

  const markdown = lines.join('\n');

  // Standalone printable HTML following DESIGN.md ("Broadsheet & Ledger", light print fixed)
  const htmlBody = markdown
    .split('\n')
    .map((line) => {
      if (line.startsWith('# ')) return `<h1>${escapeHtml(line.slice(2))}</h1>`;
      if (line.startsWith('## ')) return `<h2>${escapeHtml(line.slice(3))}</h2>`;
      if (line.startsWith('### ')) return `<h3>${escapeHtml(line.slice(4))}</h3>`;
      if (line.startsWith('- ')) {
        return `<li>${escapeHtml(line.slice(2)).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')}</li>`;
      }
      if (line.startsWith('|')) return `<p class="tbl-line">${escapeHtml(line)}</p>`;
      if (!line.trim()) return '';
      return `<p>${escapeHtml(line).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')}</p>`;
    })
    .join('\n');

  const html = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>${escapeHtml(scrub(title))}</title>
<style>
  :root { color-scheme: only light; }
  body { margin: 0; padding: 24px; background: #F6F3EC; color: #0B051A; font-family: "Pretendard Variable","Pretendard","Malgun Gothic",system-ui,sans-serif; line-height: 1.6; word-break: keep-all; font-variant-numeric: tabular-nums; }
  main { max-width: 960px; margin: 0 auto; background: #FFFFFF; border-top: 4px solid #0B051A; border-bottom: 1px solid #C8C1B4; padding: 28px 34px; }
  h1 { font-size: 1.45rem; margin: 0 0 12px; color: #0B051A; }
  h2 { font-size: 1.1rem; margin: 22px 0 8px; padding-top: 10px; border-top: 2px solid #0F3899; color: #0F3899; }
  h3 { font-size: 1rem; margin: 12px 0 6px; color: #0B051A; }
  p, li { font-size: 0.94rem; margin: 4px 0; }
  .tbl-line { font-size: 0.84rem; padding: 3px 6px; border-bottom: 1px solid #EDE8DE; margin: 0; }
  .meta-tag { display:inline-block; font-size:0.78rem; font-weight:700; padding:2px 8px; border:1px solid #0F3899; color:#0F3899; margin-bottom:10px; }
  @media print { body { background: #FFFFFF; padding: 0; } main { border: none; padding: 0; max-width: none; } }
</style>
</head>
<body>
<main>
  <span class="meta-tag">${escapeHtml(modeLabel)} · ${options.redactPii ? '비식별' : '내부용'}</span>
  ${htmlBody}
</main>
</body>
</html>\n`;

  return { title: scrub(title), mode: options.mode, redacted: options.redactPii, markdown, html };
}

export function nodeKindLabel(kind: KgNodeKind): string {
  return NODE_KIND_LABELS[kind] ?? kind;
}
