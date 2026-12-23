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
  ACTION_STATUS_LABELS,
  BRIEF_MODE_LABELS,
  CASE_STATUS_LABELS,
  POLARITY_LABELS,
} from './decision-labels.js';
import {
  DOC_ROLE_LABELS,
  NODE_KIND_LABELS,
  NORM_TIER_ORDER,
  getVisibilityTier,
  type ActionClockKind,
  type ActionStatus,
  type BriefMode,
  type CaseDossierRecord,
  type EpistemicOrigin,
  type KgEdge,
  type KgNode,
  type KgNodeKind,
  type NormTier,
  type VaultDocRecord,
  type VisibilityTier,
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

export interface MonthOnlyPendingLetter {
  docId: string;
  title: string;
  caseId: string | null;
  issuedOn: string;
}

export interface DecisionAlerts {
  todayIso: string;
  unansweredLetters: UnansweredLetterAlert[];
  monthOnlyPendingLetters?: MonthOnlyPendingLetter[];
  actions: ActionAlertItem[];
}

export interface OpCommitteeQuorumInfo {
  votingCount: number;
  observerCount: number;
  quorumRequired: number;
}

export interface CaseBriefingMilestone {
  docId: string;
  title: string;
  issuedOn: string;
  datePrecision: string;
  docRole: string;
  keyTakeaway: string | null;
  replyToDocIds: string[];
  repliedByDocIds: string[];
  isUnanswered: boolean;
  elapsedDays: number | null;
}

export interface CaseBriefingNowBlock {
  kind: 'rebuttals' | 'compliance_gaps' | 'agendas_and_terms' | 'key_takeaways' | 'summary_fallback';
  title: string;
  items: Array<{ id: string; label: string; detail: string; badge?: string; edgeId?: string }>;
}

export interface CaseBriefingView {
  summary3Lines: {
    latestMilestone: string;
    currentStatusOrGap: string;
    nextDeadlineOrUnanswered: string;
  };
  pastMilestones: CaseBriefingMilestone[];
  nowSectionBlocks: CaseBriefingNowBlock[];
  nextItems: Array<{
    kind: 'action' | 'unanswered_letter' | 'compliance_gap' | 'council_reagenda';
    id: string;
    title: string;
    detail: string;
    statusLabel: string;
    severity: 'overdue' | 'due_soon' | 'warning' | 'active' | 'watch' | 'completed';
  }>;
  undatedDocs: KgNode[];
  archiveCounts: {
    exhibits: number;
    supersededTerms: number;
    keywordMentions: number;
    references: number;
  };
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
  letterChains?: KgEdge[];
  treatmentMatrix?: {
    categories: string[];
    years: string[];
    groups: string[];
    cells: TreatmentCell[];
  };
  complianceGaps?: Array<{ edge: KgEdge; src?: KgNode; dst?: KgNode }>;
  briefingView?: CaseBriefingView;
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

function formatInlineMdSafe(escaped: string): string {
  return escaped
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
}

export function renderMarkdownSafeToHtml(md: string): string {
  const lines = String(md ?? '').split(/\r?\n/);
  const out: string[] = [];
  let inList = false;
  const closeList = (): void => {
    if (inList) {
      out.push('</ul>');
      inList = false;
    }
  };

  let i = 0;
  while (i < lines.length) {
    const raw = lines[i]!;
    const trim = raw.trim();
    const pageM = trim.match(/^<!--\s*page:\s*(\d+)\s*-->$/);
    if (pageM) {
      closeList();
      out.push(`<div class="page-sep">${escapeHtml(pageM[1]!)}면</div>`);
      i += 1;
      continue;
    }
    if (!trim) {
      closeList();
      i += 1;
      continue;
    }
    if (
      trim.startsWith('|') &&
      i + 1 < lines.length &&
      lines[i + 1]!.trim().startsWith('|') &&
      lines[i + 1]!.includes('---')
    ) {
      closeList();
      const headerCells = trim.replace(/^\||\|$/g, '').split('|');
      const tbl: string[] = ['<div class="md-table-wrap"><table><thead><tr>'];
      for (const hc of headerCells) {
        tbl.push(`<th>${formatInlineMdSafe(escapeHtml(hc.trim()))}</th>`);
      }
      tbl.push('</tr></thead><tbody>');
      i += 2;
      while (i < lines.length && lines[i]!.trim().startsWith('|')) {
        const rCells = lines[i]!.trim().replace(/^\||\|$/g, '').split('|');
        tbl.push('<tr>');
        for (const rc of rCells) {
          const cellTxt = rc.trim().replace(/<br\s*\/?>/gi, '\n');
          tbl.push(`<td>${formatInlineMdSafe(escapeHtml(cellTxt)).replace(/\n/g, '<br>')}</td>`);
        }
        tbl.push('</tr>');
        i += 1;
      }
      tbl.push('</tbody></table></div>');
      out.push(tbl.join(''));
      continue;
    }
    if (/^###\s+/.test(trim)) {
      closeList();
      out.push(`<h3>${formatInlineMdSafe(escapeHtml(trim.replace(/^###\s+/, '')))}</h3>`);
      i += 1;
      continue;
    }
    if (/^##\s+/.test(trim)) {
      closeList();
      out.push(`<h2>${formatInlineMdSafe(escapeHtml(trim.replace(/^##\s+/, '')))}</h2>`);
      i += 1;
      continue;
    }
    if (/^#\s+/.test(trim)) {
      closeList();
      out.push(`<h1>${formatInlineMdSafe(escapeHtml(trim.replace(/^#\s+/, '')))}</h1>`);
      i += 1;
      continue;
    }
    if (/^>\s?/.test(trim)) {
      closeList();
      out.push(`<blockquote>${formatInlineMdSafe(escapeHtml(trim.replace(/^>\s?/, '')))}</blockquote>`);
      i += 1;
      continue;
    }
    if (/^[-*]\s+/.test(trim)) {
      if (!inList) {
        out.push('<ul>');
        inList = true;
      }
      out.push(`<li>${formatInlineMdSafe(escapeHtml(trim.replace(/^[-*]\s+/, '')))}</li>`);
      i += 1;
      continue;
    }
    closeList();
    out.push(`<p>${formatInlineMdSafe(escapeHtml(raw))}</p>`);
    i += 1;
  }
  closeList();
  return out.join('\n');
}

const EPISTEMIC_PRIORITY_WEIGHT: Record<EpistemicOrigin, number> = {
  curated: 5,
  frontmatter: 4,
  structured_table: 3,
  header_meta: 2,
  portal_acl: 2,
  regex_mention: 1,
};

const TIER_PRIORITY_BONUS: Record<VisibilityTier, number> = {
  core: 4,
  supporting: 1,
  archive: 0,
};

export function extractSubgraph(
  nodes: ReadonlyArray<KgNode>,
  edges: ReadonlyArray<KgEdge>,
  seedIds: ReadonlyArray<string>,
  maxHops = 2,
  options?: { kinds?: KgNodeKind[]; maxNodes?: number; tiers?: VisibilityTier[]; alertNodeIds?: ReadonlySet<string> },
): { nodes: KgNode[]; edges: KgEdge[] } {
  const nodeById = new Map(nodes.map((n) => [n.nodeId, n]));
  const tierSet = options?.tiers && options.tiers.length > 0 ? new Set(options.tiers) : null;
  const adj = new Map<string, KgEdge[]>();
  for (const e of edges) {
    if (tierSet && !tierSet.has(getVisibilityTier(e.props))) continue;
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

  const nodeScore = (n: KgNode): number =>
    (EPISTEMIC_PRIORITY_WEIGHT[n.origin] ?? 1) +
    (TIER_PRIORITY_BONUS[getVisibilityTier(n.props)] ?? 0) +
    (options?.alertNodeIds?.has(n.nodeId) ? 3 : 0);

  while (queue.length > 0 && visited.size < limit) {
    const cur = queue.shift()!;
    if (cur.depth >= maxHops) continue;
    const neighbors: KgNode[] = [];
    const seenNeighbor = new Set<string>();
    for (const e of adj.get(cur.id) ?? []) {
      const nextId = e.srcId === cur.id ? e.dstId : e.srcId;
      if (visited.has(nextId) || seenNeighbor.has(nextId)) continue;
      const nextNode = nodeById.get(nextId);
      if (!nextNode) continue;
      if (kindSet && !kindSet.has(nextNode.kind)) continue;
      if (tierSet && !tierSet.has(getVisibilityTier(nextNode.props))) continue;
      seenNeighbor.add(nextId);
      neighbors.push(nextNode);
    }
    neighbors.sort((a, b) => nodeScore(b) - nodeScore(a) || a.nodeId.localeCompare(b.nodeId, 'ko'));
    for (const nextNode of neighbors) {
      visited.add(nextNode.nodeId);
      queue.push({ id: nextNode.nodeId, depth: cur.depth + 1 });
      if (visited.size >= limit) break;
    }
  }

  const subNodes = [...visited]
    .map((id) => nodeById.get(id)!)
    .filter(Boolean);
  const subEdges = edges.filter(
    (e) =>
      visited.has(e.srcId) &&
      visited.has(e.dstId) &&
      (!tierSet || tierSet.has(getVisibilityTier(e.props))),
  );
  return { nodes: subNodes, edges: subEdges };
}

export function buildRebuttalMatrix(
  nodes: ReadonlyArray<KgNode>,
  edges: ReadonlyArray<KgEdge>,
  caseId?: string | null,
): RebuttalRow[] {
  const nodeById = new Map(nodes.map((n) => [n.nodeId, n]));
  const supportedByMap = new Map<string, string[]>();
  const contradictedByMap = new Map<string, string[]>();
  const rebutEdges: KgEdge[] = [];

  for (const e of edges) {
    if (e.predicate === 'REBUTS') {
      rebutEdges.push(e);
    } else if (e.predicate === 'SUPPORTED_BY') {
      const list = supportedByMap.get(e.srcId) ?? [];
      list.push(e.dstId);
      supportedByMap.set(e.srcId, list);
    } else if (e.predicate === 'CONTRADICTED_BY') {
      const list = contradictedByMap.get(e.srcId) ?? [];
      list.push(e.dstId);
      contradictedByMap.set(e.srcId, list);
    }
  }

  const rows: RebuttalRow[] = [];
  for (const e of rebutEdges) {
    const rebut = nodeById.get(e.srcId);
    const claim = nodeById.get(e.dstId);
    if (!rebut || !claim) continue;
    if (caseId && rebut.caseId !== caseId && claim.caseId !== caseId) continue;

    const exhibitIds = new Set<string>();
    for (const dstId of supportedByMap.get(rebut.nodeId) ?? []) {
      const target = nodeById.get(dstId);
      if (target?.kind === 'evidence') exhibitIds.add(target.nodeId);
    }
    for (const dstId of contradictedByMap.get(claim.nodeId) ?? []) {
      const target = nodeById.get(dstId);
      if (target?.kind === 'evidence') exhibitIds.add(target.nodeId);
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
  const closedCaseIds = new Set(
    nodes
      .filter((n) => n.kind === 'case' && n.props.status === 'closed')
      .map((n) => n.nodeId),
  );
  const latestResolutionByCase = new Map<string, string>();
  for (const n of nodes) {
    if (n.kind !== 'document' || !n.caseId) continue;
    const role = String(n.props.docRole ?? '');
    if (role !== 'ruling' && role !== 'mediation') continue;
    if (n.props.datePrecision !== 'exact_day') continue;
    const issuedOn = typeof n.props.issuedOn === 'string' ? n.props.issuedOn : null;
    if (!issuedOn) continue;
    const prev = latestResolutionByCase.get(n.caseId);
    if (!prev || issuedOn > prev) latestResolutionByCase.set(n.caseId, issuedOn);
  }

  const unansweredLetters: UnansweredLetterAlert[] = [];
  const monthOnlyPendingLetters: MonthOnlyPendingLetter[] = [];
  for (const n of nodes) {
    if (n.kind !== 'document') continue;
    if (n.props.docRole !== 'official_sent') continue;
    if (n.caseId && closedCaseIds.has(n.caseId)) continue;
    if (/최초\s*신고서/.test(`${n.label} ${n.nodeId}`)) continue;
    if (repliedToIds.has(n.nodeId)) continue;

    const issuedOn = typeof n.props.issuedOn === 'string' ? n.props.issuedOn : null;
    if (!issuedOn) continue;
    if (n.props.datePrecision === 'month_only') {
      monthOnlyPendingLetters.push({
        docId: n.nodeId,
        title: n.label,
        caseId: n.caseId,
        issuedOn,
      });
      continue;
    }
    if (n.props.datePrecision !== 'exact_day') continue;

    const resDate = n.caseId ? latestResolutionByCase.get(n.caseId) : undefined;
    if (resDate && resDate > issuedOn) continue;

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

  return { todayIso, unansweredLetters, monthOnlyPendingLetters, actions };
}

export function buildCaseBriefingView(input: {
  caseNode: KgNode;
  nodes: ReadonlyArray<KgNode>;
  edges: ReadonlyArray<KgEdge>;
  rebuttals: RebuttalRow[];
  alerts: DecisionAlerts;
}): CaseBriefingView {
  const { caseNode, nodes, edges, rebuttals, alerts } = input;
  const caseId = caseNode.nodeId;
  const nodeById = new Map(nodes.map((n) => [n.nodeId, n]));
  const unansweredById = new Map(alerts.unansweredLetters.map((u) => [u.docId, u]));

  const caseDocIds = new Set<string>();
  const repliesOut = new Map<string, string[]>();
  const repliesIn = new Map<string, string[]>();
  const conflictEdges: KgEdge[] = [];
  let keywordMentions = 0;

  for (const e of edges) {
    if (e.predicate === 'REPLIES_TO') {
      const out = repliesOut.get(e.srcId) ?? [];
      out.push(e.dstId);
      repliesOut.set(e.srcId, out);
      const inc = repliesIn.get(e.dstId) ?? [];
      inc.push(e.srcId);
      repliesIn.set(e.dstId, inc);
    }
    if (e.predicate === 'BELONGS_TO_CASE' && e.dstId === caseId) {
      const src = nodeById.get(e.srcId);
      if (src?.kind === 'document') caseDocIds.add(src.nodeId);
    }
    if (e.predicate === 'ADDRESSES_CASE' && e.dstId === caseId) {
      const src = nodeById.get(e.srcId);
      if (src?.kind === 'document') {
        if (getVisibilityTier(e.props) === 'archive' && e.origin === 'regex_mention') {
          keywordMentions += 1;
        } else {
          caseDocIds.add(src.nodeId);
        }
      }
    }
    if (
      e.predicate === 'CONFLICTS_WITH' &&
      (e.srcId === caseId ||
        e.dstId === caseId ||
        nodeById.get(e.srcId)?.caseId === caseId ||
        nodeById.get(e.dstId)?.caseId === caseId)
    ) {
      conflictEdges.push(e);
    }
  }

  const pastMilestones: CaseBriefingMilestone[] = [];
  const undatedDocs: KgNode[] = [];
  let exhibitCount = 0;
  let referenceCount = 0;

  for (const docId of caseDocIds) {
    const doc = nodeById.get(docId);
    if (!doc || doc.kind !== 'document' || doc.props.isPortalDoc === true) continue;
    const datePrec = String(doc.props.datePrecision ?? 'undated');
    const dateStatus = String(doc.props.dateStatus ?? 'inferred');
    const docRole = String(doc.props.docRole ?? '');
    const tier = getVisibilityTier(doc.props);

    if (docRole === 'exhibit') {
      exhibitCount += 1;
      continue;
    }
    if (datePrec === 'undated') {
      if (dateStatus !== 'confirmed_undated') undatedDocs.push(doc);
      else referenceCount += 1;
      continue;
    }
    if (tier === 'archive') {
      referenceCount += 1;
      continue;
    }
    const u = unansweredById.get(doc.nodeId);
    pastMilestones.push({
      docId: doc.nodeId,
      title: doc.label,
      issuedOn: String(doc.props.issuedOn ?? ''),
      datePrecision: datePrec,
      docRole,
      keyTakeaway: typeof doc.props.keyTakeaway === 'string' ? doc.props.keyTakeaway : null,
      replyToDocIds: repliesOut.get(doc.nodeId) ?? [],
      repliedByDocIds: repliesIn.get(doc.nodeId) ?? [],
      isUnanswered: Boolean(u),
      elapsedDays: u?.elapsedDays ?? null,
    });
  }
  pastMilestones.sort((a, b) => b.issuedOn.localeCompare(a.issuedOn) || a.docId.localeCompare(b.docId, 'ko'));

  const supersededTerms = nodes.filter(
    (n) => n.kind === 'norm' && n.props.isTreatmentTerm === true && getVisibilityTier(n.props) === 'archive',
  ).length;

  const nowSectionBlocks: CaseBriefingNowBlock[] = [];
  if (rebuttals.length > 0) {
    nowSectionBlocks.push({
      kind: 'rebuttals',
      title: '주장·반박 대조표',
      items: rebuttals.map((r) => ({
        id: r.unionRebuttal.nodeId,
        label: r.employerClaim.label,
        detail: r.unionRebuttal.summary,
        badge: r.keyFigures[0],
      })),
    });
  }
  if (conflictEdges.length > 0) {
    nowSectionBlocks.push({
      kind: 'compliance_gaps',
      title: '이행 공백 충돌',
      items: conflictEdges.map((ce) => ({
        id: ce.edgeId,
        edgeId: ce.edgeId,
        label: `${nodeById.get(ce.srcId)?.label ?? ce.srcId} ↔ ${nodeById.get(ce.dstId)?.label ?? ce.dstId}`,
        detail: ce.evidenceQuote || '확정 판정과 현행 협약 간 이행 공백',
        badge: '이행 공백 충돌',
      })),
    });
  }
  const caseAgendas = nodes.filter((n) => n.kind === 'agenda' && n.caseId === caseId);
  if (caseAgendas.length > 0) {
    nowSectionBlocks.push({
      kind: 'agendas_and_terms',
      title: '교섭 요구안 및 현행 처우',
      items: caseAgendas.slice(0, 10).map((ag) => ({
        id: ag.nodeId,
        label: ag.label,
        detail: ag.summary,
      })),
    });
  }
  const takeawayDocs = pastMilestones.filter((m) => Boolean(m.keyTakeaway));
  if (takeawayDocs.length > 0) {
    nowSectionBlocks.push({
      kind: 'key_takeaways',
      title: '주요 공문·판정 핵심 요지',
      items: takeawayDocs.slice(0, 6).map((m) => ({
        id: m.docId,
        label: `${m.issuedOn} · ${m.title}`,
        detail: m.keyTakeaway ?? '',
        badge: '자동 추출',
      })),
    });
  }
  if (nowSectionBlocks.length === 0) {
    nowSectionBlocks.push({
      kind: 'summary_fallback',
      title: '현재 기준 요약',
      items: [
        {
          id: caseNode.nodeId,
          label: caseNode.label,
          detail: caseNode.summary,
        },
      ],
    });
  }

  const nextItems: CaseBriefingView['nextItems'] = [];
  for (const a of alerts.actions.filter((x) => x.caseId === caseId)) {
    nextItems.push({
      kind: 'action',
      id: a.actionId,
      title: a.title,
      detail: a.note,
      statusLabel: ACTION_STATUS_LABELS[a.status] ?? a.status,
      severity: a.severity,
    });
  }
  for (const u of alerts.unansweredLetters.filter((x) => x.caseId === caseId)) {
    nextItems.push({
      kind: 'unanswered_letter',
      id: u.docId,
      title: u.title,
      detail: `${u.issuedOn} 발신 · ${u.elapsedDays}일 경과`,
      statusLabel: '미회신',
      severity: u.severity,
    });
  }
  for (const ce of conflictEdges) {
    nextItems.push({
      kind: 'compliance_gap',
      id: ce.edgeId,
      title: `이행 확인 필요: ${nodeById.get(ce.srcId)?.label ?? ce.srcId}`,
      detail: ce.evidenceQuote,
      statusLabel: '이행 공백 충돌',
      severity: 'warning',
    });
  }

  const latestM = pastMilestones[0];
  const caseStatusKr = CASE_STATUS_LABELS[caseNode.props.status as keyof typeof CASE_STATUS_LABELS] ?? '진행 중';
  const nextTop = nextItems[0];

  return {
    summary3Lines: {
      latestMilestone: latestM ? `${latestM.issuedOn} · ${latestM.title}` : '확정된 최근 마일스톤 없음',
      currentStatusOrGap:
        conflictEdges.length > 0
          ? `${caseStatusKr} · 이행 공백 충돌 ${conflictEdges.length}건`
          : caseStatusKr,
      nextDeadlineOrUnanswered: nextTop
        ? `${nextTop.statusLabel}: ${nextTop.title}`
        : '등록된 대기 조치 없음',
    },
    pastMilestones,
    nowSectionBlocks,
    nextItems,
    undatedDocs,
    archiveCounts: {
      exhibits: exhibitCount,
      supersededTerms,
      keywordMentions,
      references: referenceCount,
    },
  };
}

export function redactVaultDoc(
  doc: VaultDocRecord,
  bundle?: Partial<DirectoryBundle> | null,
): VaultDocRecord {
  const fm = doc.frontmatter;
  return {
    ...doc,
    frontmatter: {
      ...fm,
      title: redactDecisionText(fm.title, bundle),
      summary: redactDecisionText(fm.summary, bundle),
      sender: fm.sender ? redactDecisionText(fm.sender, bundle) : fm.sender,
      receiver: fm.receiver ? redactDecisionText(fm.receiver, bundle) : fm.receiver,
      ...(fm.dateCandidates
        ? {
            dateCandidates: fm.dateCandidates.map((c) => ({
              ...c,
              snippet: redactDecisionText(c.snippet, bundle),
            })),
          }
        : {}),
    },
    body: redactDecisionText(doc.body, bundle),
  };
}

export function redactKgNode(
  node: KgNode,
  bundle?: Partial<DirectoryBundle> | null,
): KgNode {
  const nextProps: Record<string, unknown> = { ...node.props };
  for (const key of ['keyTakeaway', 'sender', 'receiver', 'excerpt', 'note', 'ownerRole']) {
    if (typeof nextProps[key] === 'string') {
      nextProps[key] = redactDecisionText(nextProps[key] as string, bundle);
    }
  }
  if (Array.isArray(nextProps.dateCandidates)) {
    nextProps.dateCandidates = (nextProps.dateCandidates as Array<Record<string, unknown>>).map((c) => ({
      ...c,
      ...(typeof c.snippet === 'string'
        ? { snippet: redactDecisionText(c.snippet, bundle) }
        : {}),
    }));
  }
  if (nextProps.derivationTrace && typeof nextProps.derivationTrace === 'object') {
    const dt = nextProps.derivationTrace as Record<string, unknown>;
    nextProps.derivationTrace = {
      ...dt,
      ...(Array.isArray(dt.matchedSignals)
        ? {
            matchedSignals: dt.matchedSignals.map((s) =>
              redactDecisionText(String(s), bundle),
            ),
          }
        : {}),
    };
  }
  return {
    ...node,
    label: redactDecisionText(node.label, bundle),
    summary: redactDecisionText(node.summary, bundle),
    props: nextProps,
  };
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

export function renderDecisionBrief(
  data: BriefInputData,
  options: RenderBriefOptions,
): RenderedBrief {
  const scrub = (s: string): string =>
    options.redactPii ? redactDecisionText(s, options.directoryBundle) : s;

  const modeLabel = BRIEF_MODE_LABELS[options.mode];
  const caseStatusKr =
    CASE_STATUS_LABELS[data.caseNode.props.status as keyof typeof CASE_STATUS_LABELS] ?? '진행 중';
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
  lines.push(`- **진행 상태**: ${caseStatusKr}`);
  const caseNums = Array.isArray(data.caseNode.props.caseNumbers)
    ? (data.caseNode.props.caseNumbers as string[]).join(', ')
    : '';
  if (caseNums) lines.push(`- **관련 사건번호**: ${caseNums}`);
  lines.push('');

  const addSummarySection = (heading: string): void => {
    lines.push(heading);
    lines.push(scrub(data.caseNode.summary));
    if (data.agendaNode) {
      lines.push('');
      lines.push(`### 선택 안건: ${scrub(data.agendaNode.label)}`);
      lines.push(scrub(String(data.agendaNode.props.excerpt ?? data.agendaNode.summary)));
    }
    lines.push('');
  };

  const addRebuttalsSection = (heading: string): void => {
    if (data.rebuttals.length === 0) return;
    lines.push(heading);
    lines.push('| 상대방 주장 | 노조 반박 및 핵심 수치 | 근거 자료 |');
    lines.push('| :--- | :--- | :--- |');
    for (const r of data.rebuttals) {
      const fig = r.keyFigures.length > 0 ? ` [${r.keyFigures.join(', ')}]` : '';
      lines.push(
        `| ${scrub(r.employerClaim.summary.replace(/\n/g, ' '))} | ${scrub(r.unionRebuttal.summary.replace(/\n/g, ' '))}${fig} | ${scrub(r.sourceRef || r.linkedExhibits.map((ex) => String(ex.props.exhibitNo ?? ex.label)).join(', '))} |`,
      );
    }
    lines.push('');
  };

  const addPrecedentsSection = (heading: string): void => {
    if (data.precedents.length === 0) return;
    lines.push(heading);
    for (const p of data.precedents) {
      const polKr = POLARITY_LABELS[p.polarity as keyof typeof POLARITY_LABELS] ?? '참조';
      lines.push(`- **[${polKr}]** ${scrub(p.node.label)} — ${scrub(p.node.summary)}`);
    }
    lines.push('');
  };

  const addNormsSection = (heading: string): void => {
    if (data.norms.length === 0) return;
    const sortedNorms = [...data.norms].sort(
      (a, b) =>
        (NORM_TIER_ORDER[(a.props.tier as NormTier) ?? 'statute'] ?? 99) -
        (NORM_TIER_ORDER[(b.props.tier as NormTier) ?? 'statute'] ?? 99),
    );
    lines.push(heading);
    for (const n of sortedNorms.slice(0, 20)) {
      lines.push(`- ${scrub(n.label)}: ${scrub(n.summary.replace(/\n/g, ' ').slice(0, 140))}`);
    }
    lines.push('');
  };

  const addTreatmentSection = (heading: string): void => {
    const cells = data.treatmentMatrix?.cells ?? [];
    if (cells.length === 0) return;
    lines.push(heading);
    lines.push('| 연도 | 고용형태 | 항목 | 핵심 내용 |');
    lines.push('| :--- | :--- | :--- | :--- |');
    for (const c of cells.slice(0, 20)) {
      lines.push(
        `| ${c.year} | ${scrub(c.employmentGroup)} | ${scrub(c.termCategory)} | ${scrub(c.excerpt.replace(/\n/g, ' ').slice(0, 100))} |`,
      );
    }
    lines.push('');
  };

  const addConflictsSection = (heading: string): void => {
    const gaps = data.complianceGaps ?? [];
    if (gaps.length === 0) return;
    lines.push(heading);
    for (const g of gaps) {
      lines.push(
        `- **[이행 공백 충돌]** ${scrub(g.src?.label ?? g.edge.srcId)} ↔ ${scrub(g.dst?.label ?? g.edge.dstId)} — ${scrub(g.edge.evidenceQuote || '현행 협약 미개정')}`,
      );
    }
    lines.push('');
  };

  const addCouncilSection = (heading: string): void => {
    if (data.councilItems.length === 0) return;
    lines.push(heading);
    for (const ci of data.councilItems.slice(0, 15)) {
      lines.push(
        `- **${String(ci.props.meetingDate || '일자미상')} [${String(ci.props.resolutionStatus ?? '')}]** ${scrub(ci.label)} → ${scrub(ci.summary.replace(/\n/g, ' ').slice(0, 160))}`,
      );
    }
    lines.push('');
  };

  const addExhibitsSection = (heading: string): void => {
    if (data.exhibits.length === 0) return;
    lines.push(heading);
    for (const ex of data.exhibits.slice(0, 25)) {
      lines.push(`- ${scrub(ex.label)}`);
    }
    lines.push('');
  };

  const addAlertsSection = (heading: string): void => {
    const unansweredForCase = data.alerts.unansweredLetters.filter(
      (u) => !u.caseId || u.caseId === data.caseNode.nodeId,
    );
    const actionsForCase = data.alerts.actions.filter((x) => x.caseId === data.caseNode.nodeId);
    if (unansweredForCase.length === 0 && actionsForCase.length === 0) return;
    lines.push(heading);
    for (const u of unansweredForCase) {
      lines.push(`- **[미회신 · ${u.elapsedDays}일 경과]** ${scrub(u.title)} (${u.issuedOn} 발신)`);
    }
    for (const a of actionsForCase) {
      const statusKr = ACTION_STATUS_LABELS[a.status] ?? a.status;
      lines.push(
        `- **[${statusKr}${a.dueDate ? ` · 기한 ${a.dueDate}` : ''}]** ${scrub(a.title)} — ${scrub(a.note)}`,
      );
    }
    lines.push('');
  };

  const addRecentDocsSection = (heading: string): void => {
    if (data.recentDocs.length === 0) return;
    lines.push(heading);
    for (const d of data.recentDocs.slice(0, 15)) {
      const role = DOC_ROLE_LABELS[d.props.docRole as keyof typeof DOC_ROLE_LABELS] ?? '문서';
      const dateStr =
        d.props.datePrecision === 'month_only' && typeof d.props.issuedOn === 'string'
          ? `${d.props.issuedOn.slice(0, 4)}년 ${d.props.issuedOn.slice(5, 7)}월 (일자 미확인)`
          : String(d.props.issuedOn ?? '날짜미상');
      lines.push(`- ${dateStr} · [${role}] ${scrub(d.label)}`);
    }
    lines.push('');
  };

  const addFinanceAndPortalSection = (heading: string): void => {
    if (data.portalDocs.length === 0 && data.financeTxs.length === 0) return;
    lines.push(heading);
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
  };

  if (options.mode === 'negotiation') {
    addSummarySection('## 1. 핵심 쟁점·교섭 요구안');
    addTreatmentSection('## 2. 현행 고용형태별 처우 기준');
    addNormsSection('## 3. 근거 협약·개정 이력');
    addConflictsSection('## 4. 이행 공백 충돌 점검');
    addCouncilSection('## 5. 관련 노사협의회 이력');
    addRecentDocsSection('## 6. 주요 공문 경과');
    addAlertsSection('## 7. 미회신 및 후속 교섭 일정');
  } else if (options.mode === 'letter') {
    addAlertsSection('## 1. 발신·회신 체인 및 미회신 경과');
    addNormsSection('## 2. 인용 근거 조항');
    addPrecedentsSection('## 3. 원용 선행 판례·결정');
    addSummarySection('## 4. 핵심 요구·답변 요지 초안');
    addRecentDocsSection('## 5. 직전 송수신 문서 목록');
  } else if (options.mode === 'hearing') {
    addRebuttalsSection('## 1. 주장·반박 대조표');
    if (data.rebuttals.length === 0) {
      addSummarySection('## 1. 사안 핵심 요지 (주장·반박 대조표 미보유)');
    }
    addPrecedentsSection('## 2. 선행 판례·결정 (논증 극성별)');
    addExhibitsSection('## 3. 제출 서증(호증) 목록');
    addNormsSection('## 4. 근거 법령·협약 조문');
    addAlertsSection('## 5. 기일 및 후속조치');
  } else {
    if (data.briefingView) {
      lines.push('## 1. 경과 3줄 요약');
      lines.push(`- **최근 진행**: ${scrub(data.briefingView.summary3Lines.latestMilestone)}`);
      lines.push(`- **현재 기준**: ${scrub(data.briefingView.summary3Lines.currentStatusOrGap)}`);
      lines.push(`- **다음 할 일**: ${scrub(data.briefingView.summary3Lines.nextDeadlineOrUnanswered)}`);
      lines.push('');
    } else {
      addSummarySection('## 1. 경과 요약');
    }
    addConflictsSection('## 2. 현재 기준·이행 공백 충돌');
    if (options.opCommitteeQuorum) {
      const q = options.opCommitteeQuorum;
      lines.push('## 3. 운영위원회 의결 요건');
      lines.push(
        `- 재적 의결위원: **${q.votingCount}명** · 과반 의결정족수: **${q.quorumRequired}명 이상 찬성** · 배석(감사·외부감사, 정족수 불산입): **${q.observerCount}명**`,
      );
      lines.push('');
    } else {
      lines.push('## 3. 운영위원회 의결 요건');
      lines.push('- 의결 주문 확인 후 정족수 기준에 따라 심의·의결');
      lines.push('');
    }
    addFinanceAndPortalSection('## 4. 재정 집행 및 포털 정본 요약');
    addAlertsSection('## 5. 향후 일정 및 후속조치');
    addRecentDocsSection('## 6. 주요 문서 연표');
  }

  const markdown = lines.join('\n');
  const htmlBody = renderMarkdownSafeToHtml(markdown);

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
  .md-table-wrap { overflow-x: auto; margin: 10px 0; }
  table { width: 100%; border-collapse: collapse; font-size: 0.86rem; }
  th, td { border: 1px solid #C8C1B4; padding: 6px 8px; text-align: left; vertical-align: top; }
  th { background: #F0ECE3; font-weight: 700; }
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

export interface GraphSemanticAuditReport {
  danglingEdges: number;
  frontmatterDateMismatches: number;
  supersedesCycles: number;
  treatmentScopeViolations: number;
  undatedQueueCount: number;
  ambiguousSlots: string[];
  complianceGapsCount: number;
  staleSuppressedEdgeIds: string[];
  renamedOrphanMdFiles: string[];
  hasFatalViolations: boolean;
}

const NON_WAGE_SIDE_AGREEMENT_RE = /근로시간\s*면제|타임오프/;

export function evaluateGraphSemanticAudit(input: {
  nodes: ReadonlyArray<KgNode>;
  edges: ReadonlyArray<KgEdge>;
  docs: ReadonlyArray<VaultDocRecord>;
  cases: ReadonlyArray<CaseDossierRecord>;
  renamedOrphanMdFiles?: ReadonlyArray<string>;
  staleSuppressedEdgeIds?: ReadonlyArray<string>;
}): GraphSemanticAuditReport {
  const nodeById = new Map(input.nodes.map((n) => [n.nodeId, n]));
  const docById = new Map(input.docs.map((d) => [d.frontmatter.id, d]));

  let danglingEdges = 0;
  const supAdj = new Map<string, string[]>();
  let complianceGapsCount = 0;

  for (const e of input.edges) {
    if (!nodeById.has(e.srcId) || !nodeById.has(e.dstId)) {
      danglingEdges += 1;
    }
    if (e.predicate === 'SUPERSEDES') {
      const list = supAdj.get(e.srcId) ?? [];
      list.push(e.dstId);
      supAdj.set(e.srcId, list);
    }
    if (e.predicate === 'CONFLICTS_WITH') {
      complianceGapsCount += 1;
    }
  }

  let frontmatterDateMismatches = 0;
  let undatedQueueCount = 0;
  for (const d of input.docs) {
    const fm = d.frontmatter;
    if (fm.datePrecision === 'undated' && fm.dateStatus !== 'confirmed_undated') {
      undatedQueueCount += 1;
    }
    const node = nodeById.get(fm.id);
    if (!node) continue;
    const nodeIssued = (node.props.issuedOn ?? null) as string | null;
    const nodePrec = String(node.props.datePrecision ?? '');
    if (nodeIssued !== fm.issuedOn || nodePrec !== fm.datePrecision) {
      frontmatterDateMismatches += 1;
    }
  }

  let supersedesCycles = 0;
  const color = new Map<string, 0 | 1 | 2>();
  const dfs = (u: string): void => {
    color.set(u, 1);
    for (const v of supAdj.get(u) ?? []) {
      const c = color.get(v) ?? 0;
      if (c === 1) {
        supersedesCycles += 1;
      } else if (c === 0) {
        dfs(v);
      }
    }
    color.set(u, 2);
  };
  for (const id of supAdj.keys()) {
    if ((color.get(id) ?? 0) === 0) dfs(id);
  }

  let treatmentScopeViolations = 0;
  const ambiguousSlots = new Set<string>();
  for (const n of input.nodes) {
    if (n.kind !== 'norm' || n.props.isTreatmentTerm !== true) continue;
    if (n.props.derivationOverrideState === 'ambiguous') {
      ambiguousSlots.add(`${String(n.props.employmentGroup ?? '')}::${String(n.props.termCategory ?? '')}`);
    }
    const doc = docById.get(String(n.props.docId ?? ''));
    if (doc && doc.frontmatter.docRole === 'side_agreement' && NON_WAGE_SIDE_AGREEMENT_RE.test(doc.frontmatter.title)) {
      treatmentScopeViolations += 1;
    }
    if (
      String(n.props.termCategory ?? '') === '가족수당' &&
      String(n.props.scopeNote ?? '').includes('제외') &&
      String(n.props.employmentGroup ?? '') !== '정규직'
    ) {
      treatmentScopeViolations += 1;
    }
  }

  const hasFatalViolations =
    danglingEdges > 0 ||
    frontmatterDateMismatches > 0 ||
    supersedesCycles > 0 ||
    treatmentScopeViolations > 0;

  return {
    danglingEdges,
    frontmatterDateMismatches,
    supersedesCycles,
    treatmentScopeViolations,
    undatedQueueCount,
    ambiguousSlots: [...ambiguousSlots].sort((a, b) => a.localeCompare(b, 'ko')),
    complianceGapsCount,
    staleSuppressedEdgeIds: [...(input.staleSuppressedEdgeIds ?? [])],
    renamedOrphanMdFiles: [...(input.renamedOrphanMdFiles ?? [])],
    hasFatalViolations,
  };
}

export function nodeKindLabel(kind: KgNodeKind): string {
  return NODE_KIND_LABELS[kind] ?? kind;
}
