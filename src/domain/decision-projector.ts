/**
 * CQRS Read-side domain module: work-md metadata vault -> decision.db Knowledge Graph.
 * Reuses parseBylawsMarkdown from bylaws.ts for union bylaws articles.
 * Zero external I/O dependencies (ADR-0001 / ADR-0004).
 */
import { parseBylawsMarkdown, type BylawArticle } from './bylaws.js';
import type { ContentGraph } from './content-graph.js';
import {
  EXHIBIT_RE,
  IMAGE_EXTS,
  PRINCIPAL_REF_RE,
  classifyPrecedentPolarity,
  extractCaseNumbers,
  extractCbaAmendments,
  extractCoreKeyTakeaway,
  extractKeyFigures,
  extractNormCitations,
  extractTreatmentTermsFromAgreement,
  inferCaseIdsFromText,
  inferLetterReplyLinks,
  isMarkdownSeparatorRow,
  parseMarkdownTableCells,
  resolvePrimaryCaseId,
  stableSlug,
  stripHtmlBr,
} from './decision-extractors.js';
import {
  EPISTEMIC_CONFIDENCE,
  NORM_TIER_ORDER,
  buildActionNodeProps,
  canonicalPrecedentId,
  inferNormTierFromName,
  resolveAllCaseSpecs,
  type ArgumentPolarity,
  type CaseDossierRecord,
  type DerivationTrace,
  type DocRole,
  type EpistemicOrigin,
  type KgChunk,
  type KgEdge,
  type KgEdgeKind,
  type KgNode,
  type NormTier,
  type ResolvedCaseSpec,
  type SuppressedEdgeAuditEntry,
  type VaultDocRecord,
  type VisibilityTier,
} from './decision-ontology.js';
import {
  DEFAULT_STATUTORY_ORGANS,
  isActiveOrganMembership,
  summarizeOrganQuorum,
} from './organ-governance.js';
import type { DocumentLedgerLink, LedgerEntry, Organ, OrganMembership, Unit } from './types.js';

function formatBylawArticleText(art: BylawArticle): string {
  const out: string[] = [`${art.label}(${art.title})`];
  for (const p of art.paragraphs) {
    const head = [p.marker, p.leadBold, p.text].filter(Boolean).join(' ').trim();
    if (head) out.push(head);
    for (const it of p.items) {
      const itText = [it.num, it.leadBold, it.text].filter(Boolean).join(' ').trim();
      if (itText) out.push(itText);
      for (const sub of it.subItems) {
        out.push(`* ${sub.marker} ${sub.text}`);
      }
    }
  }
  return out.join('\n').trim();
}

export interface PortalDocLite {
  id: string;
  category: string;
  title: string;
  summary: string;
  publishedOn: string;
  visibility: string;
  topicIds: string[];
  route: string;
}

export interface UnionReadOnlySnapshot {
  units: Unit[];
  organs: Organ[];
  organMemberships: OrganMembership[];
  ledgerEntries: LedgerEntry[];
  documentLinks: DocumentLedgerLink[];
}

export interface GraphAuditSummary {
  undatedDocsCount: number;
  archiveEdgesCount: number;
  conflictsCount: number;
  danglingEdgesDropped: number;
  staleSuppressedEdgeIds: string[];
  ambiguousSlots: string[];
}

export interface GraphExtractionOutput {
  nodes: KgNode[];
  edges: KgEdge[];
  chunks: KgChunk[];
  suppressedAudit: SuppressedEdgeAuditEntry[];
  auditSummary: GraphAuditSummary;
}


function makeEdgeId(src: string, pred: KgEdgeKind, dst: string): string {
  return `e:${src}|${pred}|${dst}`;
}


function chunkMarkdownBody(doc: VaultDocRecord): KgChunk[] {
  const chunks: KgChunk[] = [];
  const lines = doc.body.split(/\r?\n/);
  let currentPage: number | null = null;
  let headingPath = doc.frontmatter.title;
  let buffer: string[] = [];
  let seq = 0;

  const flush = (): void => {
    const content = buffer.join('\n').trim();
    buffer = [];
    if (content.length < 15) return;
    // Split oversized chunks (~1500 chars)
    const maxLen = 1400;
    for (let i = 0; i < content.length; i += maxLen) {
      seq += 1;
      chunks.push({
        chunkId: `${doc.frontmatter.id}#c${seq}`,
        docNodeId: doc.frontmatter.id,
        relPath: doc.relPath,
        pageNo: currentPage,
        headingPath,
        content: content.slice(i, i + maxLen),
      });
    }
  };

  for (const rawLine of lines) {
    const pageMatch = rawLine.match(/<!--\s*page:\s*(\d+)\s*-->/);
    if (pageMatch) {
      flush();
      currentPage = Number(pageMatch[1]);
      continue;
    }
    const headingMatch = rawLine.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      flush();
      headingPath = `${doc.frontmatter.title} > ${headingMatch[2]!.trim()}`;
      buffer.push(rawLine);
      continue;
    }
    buffer.push(rawLine);
    if (buffer.join('\n').length >= 1200 && rawLine.trim() === '') {
      flush();
    }
  }
  flush();

  if (chunks.length === 0) {
    chunks.push({
      chunkId: `${doc.frontmatter.id}#c1`,
      docNodeId: doc.frontmatter.id,
      relPath: doc.relPath,
      pageNo: currentPage,
      headingPath: doc.frontmatter.title,
      content: `${doc.frontmatter.title}\n${doc.frontmatter.summary}`.trim(),
    });
  }
  return chunks;
}

function classifyCouncilStatus(outcome: string): string {
  const s = outcome.replace(/\s+/g, ' ').trim();
  if (s.includes('미시행') || s.includes('진행상황')) return '미시행 재상정';
  if (PRINCIPAL_REF_RE.test(s)) return '유관기관·우본 협의';
  if (s.includes('합의') || s.includes('지급') || s.includes('완료')) return '합의';
  if (s.includes('현행유지') || s.includes('어려움') || s.includes('불가')) return '현행유지';
  if (s.includes('추후') || s.includes('검토') || s.includes('실태')) return '추후 검토·협의';
  return '기타';
}

function parseCbaArticlesFromMarkdown(
  body: string,
  normPrefix: '단체협약' | '조합규약',
  tier: NormTier,
): Array<{ nodeId: string; articleNo: string; title: string; text: string }> {
  const results: Array<{ nodeId: string; articleNo: string; title: string; text: string }> = [];
  const lines = body.split(/\r?\n/);
  let cur: { artNo: string; title: string; lines: string[] } | null = null;

  const commit = (): void => {
    if (!cur) return;
    const text = cur.lines.join('\n').trim();
    if (text.length < 20) {
      cur = null;
      return;
    }
    const id = `norm:${normPrefix}:${cur.artNo}`;
    // Keep the fullest body if TOC & body both appeared
    const existingIdx = results.findIndex((r) => r.nodeId === id);
    if (existingIdx >= 0) {
      if (text.length > results[existingIdx]!.text.length) {
        results[existingIdx] = { nodeId: id, articleNo: cur.artNo, title: cur.title, text };
      }
    } else {
      results.push({ nodeId: id, articleNo: cur.artNo, title: cur.title, text });
    }
    cur = null;
  };

  for (const line of lines) {
    // Match headings or bold starts like: **제38조【휴게시간】** or ### 제38조(휴게시간)
    const artMatch = line.match(
      /^(?:#{1,4}\s+)?\*{0,2}(제\d+조(?:의\d+)?)\s*(?:【([^】]+)】|\(([^)]+)\)|\[([^\]]+)\])\*{0,2}/,
    );
    if (artMatch && !line.trim().startsWith('-') && !line.trim().startsWith('|')) {
      commit();
      cur = {
        artNo: artMatch[1]!,
        title: (artMatch[2] || artMatch[3] || artMatch[4] || '').trim(),
        lines: [line],
      };
      continue;
    }
    if (cur) {
      if (/^#{1,2}\s+제\s*\d+\s*장/.test(line) || /^---\s*$/.test(line)) {
        commit();
      } else {
        cur.lines.push(line);
      }
    }
  }
  commit();
  void tier;
  return results;
}

export function extractGraphFromVaultDocs(params: {
  cases: CaseDossierRecord[];
  docs: VaultDocRecord[];
  contentGraph?: ContentGraph;
  portalDocs?: PortalDocLite[];
  bylawsMarkdown?: string;
  unionSnapshot?: UnionReadOnlySnapshot;
  nowIso?: string;
}): GraphExtractionOutput {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const caseSpecs = resolveAllCaseSpecs(params.cases);
  const caseSlugs = new Set(caseSpecs.map((s) => s.slug));
  const principalCaseSpec =
    caseSpecs.find((s) => s.slug === '원청교섭') ??
    caseSpecs.find((s) => s.keywords.includes('원청')) ??
    caseSpecs[0] ??
    null;
  const principalCaseId = principalCaseSpec?.id ?? null;
  const defaultAgendaYear =
    caseSpecs.find((s) => s.slug === '임금교섭')?.defaultAgendaYear ??
    caseSpecs[0]?.defaultAgendaYear ??
    '2027';

  const nodeMap = new Map<string, KgNode>();
  const edgeMap = new Map<string, KgEdge>();
  const allChunks: KgChunk[] = [];
  const docById = new Map(params.docs.map((d) => [d.frontmatter.id, d]));

  const upsertNode = (node: KgNode): void => {
    const existing = nodeMap.get(node.nodeId);
    if (!existing) {
      nodeMap.set(node.nodeId, node);
      return;
    }
    if (EPISTEMIC_CONFIDENCE[node.origin] >= EPISTEMIC_CONFIDENCE[existing.origin]) {
      nodeMap.set(node.nodeId, {
        ...existing,
        ...node,
        summary: node.summary.length >= existing.summary.length ? node.summary : existing.summary,
        props: { ...existing.props, ...node.props },
      });
    }
  };

  const addEdge = (paramsEdge: {
    srcId: string;
    predicate: KgEdgeKind;
    dstId: string;
    polarity?: ArgumentPolarity;
    origin: EpistemicOrigin;
    chunkId?: string | null;
    evidenceQuote?: string;
    props?: Record<string, unknown>;
  }): void => {
    const edgeId = makeEdgeId(paramsEdge.srcId, paramsEdge.predicate, paramsEdge.dstId);
    const weight = EPISTEMIC_CONFIDENCE[paramsEdge.origin];
    const existing = edgeMap.get(edgeId);
    if (existing && existing.weight > weight) return;
    edgeMap.set(edgeId, {
      edgeId,
      srcId: paramsEdge.srcId,
      predicate: paramsEdge.predicate,
      dstId: paramsEdge.dstId,
      polarity: paramsEdge.polarity ?? 'neutral',
      weight,
      origin: paramsEdge.origin,
      chunkId: paramsEdge.chunkId ?? null,
      evidenceQuote: (paramsEdge.evidenceQuote ?? '').slice(0, 260),
      props: paramsEdge.props ?? {},
    });
  };

  // Seed core actors (distinguishing union units, workplaces, statutory organs, principal employer)
  const coreActors: Array<{ id: string; label: string; kind: string }> = [
    { id: 'actor:unit:HQ', label: '본조 (본부)', kind: 'union_unit' },
    { id: 'actor:unit:AY', label: '안양지부 (안물)', kind: 'union_unit' },
    { id: 'actor:unit:BP', label: '부평지부 (부평물)', kind: 'union_unit' },
    { id: 'actor:unit:SS', label: '서서울지부 (서물 · 폐지)', kind: 'union_unit' },
    ...DEFAULT_STATUTORY_ORGANS.map((o) => ({
      id: `actor:organ:${o.code}`,
      label: `${o.name} (${o.code})`,
      kind: 'union_organ',
    })),
    { id: 'actor:employer:지원단', label: '(재)우체국물류지원단 (사용자)', kind: 'employer' },
    { id: 'actor:principal:우정사업본부', label: '우정사업본부 (원청)', kind: 'principal_employer' },
    { id: 'actor:rep_union:교대노조', label: '우체국물류지원단노동조합 (교섭대표노조)', kind: 'rep_union' },
    { id: 'actor:commission:노동위원회', label: '노동위원회 (서울지노위·중노위)', kind: 'commission_court' },
    { id: 'actor:court:법원', label: '법원 (대법원·하급심)', kind: 'commission_court' },
    { id: 'actor:workplace:안양사업소', label: '안양사업소 (안양우편물류센터)', kind: 'employer_workplace' },
    { id: 'actor:workplace:부평사업소', label: '부평사업소 (부평물류센터)', kind: 'employer_workplace' },
  ];
  for (const a of coreActors) {
    upsertNode({
      nodeId: a.id,
      kind: 'actor',
      label: a.label,
      caseId: null,
      summary: a.kind,
      props: { actorKind: a.kind },
      origin: 'portal_acl',
      updatedAt: nowIso,
    });
  }

  // Enrich unit/organ labels from live unionSnapshot if present
  if (params.unionSnapshot) {
    for (const u of params.unionSnapshot.units) {
      upsertNode({
        nodeId: `actor:unit:${u.code}`,
        kind: 'actor',
        label: `${u.officialName} (${u.shortName})`,
        caseId: null,
        summary: u.note,
        props: { actorKind: 'union_unit', unitCode: u.code, status: u.status },
        origin: 'portal_acl',
        updatedAt: nowIso,
      });
    }
    for (const o of params.unionSnapshot.organs) {
      const seats = params.unionSnapshot.organMemberships.filter(
        (m) => m.organCode === o.code && isActiveOrganMembership(m),
      );
      const { votingCount, observerCount, quorumRequired } =
        summarizeOrganQuorum(seats);
      upsertNode({
        nodeId: `actor:organ:${o.code}`,
        kind: 'actor',
        label: `${o.name} (${o.code})`,
        caseId: null,
        summary: `규약 ${o.bylawsRef} · 의결위원 ${votingCount}명 · 배석 ${observerCount}명`,
        props: {
          actorKind: 'union_organ',
          organCode: o.code,
          bylawsRef: o.bylawsRef,
          votingCount,
          observerCount,
          quorumRequired,
        },
        origin: 'portal_acl',
        updatedAt: nowIso,
      });
    }
  }

  // 1. Seed Case nodes and curated actions
  const suppressedCaseByEdgeId = new Map<string, string>();
  for (const c of params.cases) {
    const fm = c.frontmatter;
    upsertNode({
      nodeId: fm.id,
      kind: 'case',
      label: fm.title,
      caseId: fm.id,
      summary: fm.summary,
      props: {
        status: fm.status,
        forum: fm.forum,
        caseNumbers: fm.caseNumbers,
        topicIds: fm.topicIds,
        openedOn: fm.openedOn,
        updatedOn: fm.updatedOn,
        relPath: c.relPath,
      },
      origin: 'curated',
      updatedAt: nowIso,
    });
    for (const sup of fm.suppressedEdgeIds) {
      if (!suppressedCaseByEdgeId.has(sup)) {
        suppressedCaseByEdgeId.set(sup, fm.id);
      }
    }
    for (const act of fm.actions) {
      upsertNode({
        nodeId: act.actionId,
        kind: 'action',
        label: act.title,
        caseId: fm.id,
        summary: act.note,
        props: buildActionNodeProps(act),
        origin: 'curated',
        updatedAt: nowIso,
      });
      addEdge({
        srcId: fm.id,
        predicate: 'TRIGGERS_ACTION',
        dstId: act.actionId,
        origin: 'curated',
      });
    }
  }

  // 2. Parse union bylaws (_source/union/bylaws.md) via shared domain parser
  if (params.bylawsMarkdown) {
    const bylawsDoc = parseBylawsMarkdown(params.bylawsMarkdown);
    for (const art of bylawsDoc.allArticles) {
      const isAddendum = art.chapterNumber === 99;
      const suffix = art.id.startsWith(`art-${art.num}-`) ? `-${art.id.split('-').pop()}` : '';
      const nodeId = isAddendum
        ? `norm:조합규약:부칙-${art.label}`
        : `norm:조합규약:${art.label}${suffix}`;
      const label = isAddendum
        ? `조합규약 부칙 ${art.label}${art.title ? `【${art.title}】` : ''}`
        : `조합규약 ${art.label}${art.title ? `【${art.title}】` : ''}`;
      const text = formatBylawArticleText(art);
      upsertNode({
        nodeId,
        kind: 'norm',
        label,
        caseId: null,
        summary: text.slice(0, 260),
        props: {
          tier: 'union_bylaws',
          lawName: '조합규약',
          articleNo: art.label,
          articleTitle: art.title,
          articleText: text.slice(0, 4000),
        },
        origin: 'portal_acl',
        updatedAt: nowIso,
      });
    }
  }

  // 3. Process all vault documents
  for (const doc of params.docs) {
    const fm = doc.frontmatter;
    if (
      fm.sourceFolder === 'Asset' &&
      fm.extractMethod === 'stub_needs_summary' &&
      fm.rawArtifacts.length > 0 &&
      fm.rawArtifacts.every((a) => IMAGE_EXTS.has(a.ext.toLowerCase()))
    ) {
      continue;
    }
    const primaryCaseId = resolvePrimaryCaseId(fm, caseSlugs);
    const keyTakeaway = extractCoreKeyTakeaway(fm.docRole, doc.body);

    upsertNode({
      nodeId: fm.id,
      kind: 'document',
      label: fm.title,
      caseId: primaryCaseId,
      summary: fm.summary,
      props: {
        relPath: doc.relPath,
        vaultAxis: fm.vaultAxis,
        sourceFolder: fm.sourceFolder,
        docRole: fm.docRole,
        normTier: fm.normTier ?? null,
        exhibitNo: fm.exhibitNo ?? null,
        submittedBy: fm.submittedBy ?? null,
        sender: fm.sender ?? null,
        receiver: fm.receiver ?? null,
        issuedOn: fm.issuedOn,
        datePrecision: fm.datePrecision,
        dateStatus: fm.dateStatus ?? 'inferred',
        dateCandidates: fm.dateCandidates ?? [],
        ...(keyTakeaway ? { keyTakeaway } : {}),
        caseIds: fm.caseIds,
        topicIds: fm.topicIds,
        extractMethod: fm.extractMethod,
        reviewStatus: fm.reviewStatus,
        rawArtifactCount: fm.rawArtifacts.length,
        rawArtifacts: fm.rawArtifacts.map((a) => ({
          path: a.path,
          ext: a.ext,
          pages: a.pages ?? null,
          role: a.role,
        })),
      },
      origin: fm.reviewStatus === 'curated' ? 'curated' : 'frontmatter',
      updatedAt: nowIso,
    });

    // FTS5 chunks
    const docChunks = chunkMarkdownBody(doc);
    allChunks.push(...docChunks);

    // Case links
    for (const cid of fm.caseIds) {
      if (!nodeMap.has(cid)) continue;
      const predicate: KgEdgeKind =
        fm.vaultAxis === '사안' ? 'BELONGS_TO_CASE' : 'ADDRESSES_CASE';
      addEdge({
        srcId: fm.id,
        predicate,
        dstId: cid,
        origin: fm.reviewStatus === 'curated' ? 'curated' : 'frontmatter',
      });
    }

    // Explicit repliesTo frontmatter
    for (const targetDocId of fm.repliesTo) {
      addEdge({
        srcId: fm.id,
        predicate: 'REPLIES_TO',
        dstId: targetDocId,
        origin: fm.reviewStatus === 'curated' ? 'curated' : 'frontmatter',
      });
    }

    // Actors involved
    if (fm.submittedBy === 'union') {
      addEdge({ srcId: fm.id, predicate: 'INVOLVES_ACTOR', dstId: 'actor:unit:HQ', origin: 'header_meta' });
    } else if (fm.submittedBy === 'employer') {
      addEdge({ srcId: fm.id, predicate: 'INVOLVES_ACTOR', dstId: 'actor:employer:지원단', origin: 'header_meta' });
    } else if (fm.submittedBy === 'commission') {
      addEdge({ srcId: fm.id, predicate: 'INVOLVES_ACTOR', dstId: 'actor:commission:노동위원회', origin: 'header_meta' });
    } else if (fm.submittedBy === 'court') {
      addEdge({ srcId: fm.id, predicate: 'INVOLVES_ACTOR', dstId: 'actor:court:법원', origin: 'header_meta' });
    }
    if (doc.body.includes('우정사업본부') || doc.body.includes('우본')) {
      addEdge({ srcId: fm.id, predicate: 'INVOLVES_ACTOR', dstId: 'actor:principal:우정사업본부', origin: 'regex_mention' });
    }
    if (doc.body.includes('교섭대표노조') || doc.body.includes('교대노조')) {
      addEdge({ srcId: fm.id, predicate: 'INVOLVES_ACTOR', dstId: 'actor:rep_union:교대노조', origin: 'regex_mention' });
    }

    // Exhibit node (unused timeline `event` nodes removed in Phase 1)
    if (fm.exhibitNo) {
      const evId = `ev:${fm.sourceFolder}:${fm.exhibitNo.replace(/\s+/g, '-')}`;
      upsertNode({
        nodeId: evId,
        kind: 'evidence',
        label: `${fm.exhibitNo} · ${fm.title}`,
        caseId: primaryCaseId,
        summary: fm.summary,
        props: {
          exhibitNo: fm.exhibitNo,
          submittedBy: fm.submittedBy ?? (fm.exhibitNo.startsWith('노 ') ? 'union' : 'employer'),
          docId: fm.id,
        },
        origin: 'header_meta',
        updatedAt: nowIso,
      });
      addEdge({
        srcId: fm.id,
        predicate: 'SUBMITTED_AS_EXHIBIT',
        dstId: evId,
        origin: 'header_meta',
      });
      if (primaryCaseId) {
        addEdge({ srcId: evId, predicate: 'BELONGS_TO_CASE', dstId: primaryCaseId, origin: 'header_meta' });
      }
    }

    // Norm citations
    for (const normId of fm.citesNorms) {
      const parts = normId.split(':');
      const lawName = parts[1] ?? '';
      const artNo = parts[2] ?? '';
      upsertNode({
        nodeId: normId,
        kind: 'norm',
        label: artNo ? `${lawName} ${artNo}` : lawName,
        caseId: null,
        summary: `${lawName}${artNo ? ` ${artNo}` : ''}`,
        props: {
          tier: inferNormTierFromName(lawName),
          lawName,
          articleNo: artNo,
        },
        origin: 'regex_mention',
        updatedAt: nowIso,
      });
      addEdge({
        srcId: fm.id,
        predicate: 'CITES_NORM',
        dstId: normId,
        origin: 'regex_mention',
      });
    }

    // Precedent citations with Dialectical Polarity
    for (const precId of fm.citesPrecedents) {
      const caseNo = precId.replace(/^prec:/, '');
      const polarity = classifyPrecedentPolarity(caseNo, caseSpecs);
      const forum = caseNo.startsWith('중앙')
        ? '중앙노동위원회'
        : caseNo.startsWith('서울')
          ? '서울지방노동위원회'
          : caseNo.startsWith('충남')
            ? '충남지방노동위원회'
            : caseNo.includes('다')
              ? '대법원'
              : '법원';
      upsertNode({
        nodeId: precId,
        kind: 'precedent',
        label: `${forum} ${caseNo}`,
        caseId: primaryCaseId,
        summary:
          polarity === 'binding_ruling'
            ? '당해/동종 확정 판정·판결 (이행·원용 무기)'
            : polarity === 'distinguishing'
              ? '상대방 원용 또는 절차 구별 대상 결정례'
              : '참조 선행 결정·판례',
        props: { caseNo, forum, polarity },
        origin: 'header_meta',
        updatedAt: nowIso,
      });
      addEdge({
        srcId: fm.id,
        predicate: 'CITES_PRECEDENT',
        dstId: precId,
        polarity,
        origin: 'regex_mention',
      });
    }

    // Special structural extractors by docRole
    if (fm.docRole === 'cba') {
      const arts = parseCbaArticlesFromMarkdown(doc.body, '단체협약', 'cba');
      for (const art of arts) {
        upsertNode({
          nodeId: art.nodeId,
          kind: 'norm',
          label: `단체협약 ${art.articleNo}${art.title ? `【${art.title}】` : ''}`,
          caseId: null,
          summary: art.text.slice(0, 260),
          props: {
            tier: 'cba',
            lawName: '단체협약',
            articleNo: art.articleNo,
            articleTitle: art.title,
            articleText: art.text.slice(0, 4000),
            definedInDocId: fm.id,
          },
          origin: 'structured_table',
          updatedAt: nowIso,
        });
        addEdge({
          srcId: art.nodeId,
          predicate: 'DEFINED_IN_DOC',
          dstId: fm.id,
          origin: 'structured_table',
        });
      }
    }

    if (fm.docRole === 'side_agreement') {
      const amendedIds =
        fm.reviewStatus === 'curated'
          ? (fm.amendsNorms ?? [])
          : extractCbaAmendments(`${fm.id} ${fm.title}`, doc.body);
      for (const normId of amendedIds) {
        const artNo = normId.split(':')[2] ?? '';
        upsertNode({
          nodeId: normId,
          kind: 'norm',
          label: `단체협약 ${artNo}`,
          caseId: null,
          summary: `별도합의·보충협약 개정·보충 대상`,
          props: { tier: 'cba', lawName: '단체협약', articleNo: artNo },
          origin: 'structured_table',
          updatedAt: nowIso,
        });
        addEdge({
          srcId: fm.id,
          predicate: 'AMENDS_NORM',
          dstId: normId,
          polarity: 'supporting',
          origin: 'structured_table',
          evidenceQuote: fm.title,
        });
      }
    }

    if (fm.docRole === 'wage_agreement' || fm.docRole === 'side_agreement') {
      const terms = extractTreatmentTermsFromAgreement(doc);
      for (const t of terms) {
        upsertNode({
          nodeId: t.termId,
          kind: 'norm',
          label: `${t.year} ${t.employmentGroup} · ${t.termCategory}`,
          caseId: null,
          summary: t.excerpt.slice(0, 220),
          props: {
            tier: t.tier,
            lawName: fm.title,
            isTreatmentTerm: true,
            year: t.year,
            employmentGroup: t.employmentGroup,
            termCategory: t.termCategory,
            excerpt: t.excerpt,
            figures: t.figures,
            clauseRef: t.clauseRef,
            scopeNote: t.scopeNote,
            docId: t.docId,
            issuedOn: t.issuedOn,
            effectiveOn: t.effectiveOn,
          },
          origin: 'structured_table',
          updatedAt: nowIso,
        });
        addEdge({
          srcId: fm.id,
          predicate: 'ESTABLISHES_TERM',
          dstId: t.termId,
          origin: 'structured_table',
          evidenceQuote: t.excerpt,
        });
      }
    }

    if (fm.docRole === 'council_minutes') {
      parseCouncilMinutesTable(doc, caseSpecs, principalCaseId, upsertNode, addEdge, nowIso);
    }

    if (fm.docRole === 'guideline') {
      const guidelineNormId = `norm:지침:${fm.title.replace(/\s+/g, '').slice(0, 30)}`;
      upsertNode({
        nodeId: guidelineNormId,
        kind: 'norm',
        label: fm.title,
        caseId: null,
        summary: fm.summary,
        props: {
          tier: 'admin_guideline',
          lawName: '고용노동부 지침·매뉴얼',
          definedInDocId: fm.id,
          issuedOn: fm.issuedOn,
        },
        origin: 'header_meta',
        updatedAt: nowIso,
      });
      addEdge({
        srcId: guidelineNormId,
        predicate: 'DEFINED_IN_DOC',
        dstId: fm.id,
        origin: 'header_meta',
      });
    }

    // Rebuttal tables (e.g., 피신청인 제출 자료 | 주장 요지 | 핵심 반박)
    parseRebuttalTables(doc, primaryCaseId, upsertNode, addEdge, nowIso);

    // Demand agendas (e.g., #### [안건 1-1] ...)
    if (fm.docRole === 'demand_agenda') {
      parseDemandAgendas(doc, primaryCaseId, caseSpecs, defaultAgendaYear, upsertNode, addEdge, nowIso);
    }
  }

  // 4. Infer official letter REPLIES_TO chains (counterparty-aware + cross-folder + follow-up chain)
  for (const link of inferLetterReplyLinks(params.docs, caseSlugs)) {
    const edgeId = makeEdgeId(link.recvDocId, 'REPLIES_TO', link.sentDocId);
    const trace: DerivationTrace = {
      ruleId: 'letter:reply_chain',
      origin: 'header_meta',
      matchedSignals: link.matchedSignals ?? [],
      inputIds: [link.sentDocId, link.recvDocId],
      edgeId,
      overrideState: 'auto',
    };
    addEdge({
      srcId: link.recvDocId,
      predicate: 'REPLIES_TO',
      dstId: link.sentDocId,
      origin: 'header_meta',
      evidenceQuote: link.evidenceQuote,
      props: { derivationTrace: trace },
    });
  }

  // 5. Read-Only ACL: Link Portal ContentGraph docs (_source/)
  const portalDocs: PortalDocLite[] =
    params.portalDocs ??
    (params.contentGraph?.documents.map((d) => ({
      id: d.id,
      category: d.category,
      title: d.title,
      summary: d.summary,
      publishedOn: d.dates.publishedOn,
      visibility: d.workflow.visibility,
      topicIds: d.topicIds,
      route: d.route,
    })) ?? []);

  for (const pd of portalDocs) {
    const portalNodeId = `doc:portal:${pd.id}`;
    const caseIdsMatched = inferCaseIdsFromText('', pd.title, pd.summary, caseSpecs);
    upsertNode({
      nodeId: portalNodeId,
      kind: 'document',
      label: `[포털 ${pd.category}] ${pd.title}`,
      caseId: caseIdsMatched[0] ?? null,
      summary: pd.summary,
      props: {
        isPortalDoc: true,
        portalDocId: pd.id,
        category: pd.category,
        publishedOn: pd.publishedOn,
        visibility: pd.visibility,
        route: pd.route,
        topicIds: pd.topicIds,
      },
      origin: 'portal_acl',
      updatedAt: nowIso,
    });
    for (const cid of caseIdsMatched) {
      addEdge({
        srcId: portalNodeId,
        predicate: 'LINKED_PORTAL_DOC',
        dstId: cid,
        origin: 'portal_acl',
      });
    }
    // Match portal mom:YYYYMM with vault op_minutes for same YYYY-MM
    const momYm = pd.id.match(/^mom:(\d{4})(\d{2})/)?.[1]
      ? `${pd.id.match(/^mom:(\d{4})(\d{2})/)![1]}-${pd.id.match(/^mom:(\d{4})(\d{2})/)![2]}`
      : null;
    if (momYm) {
      for (const vd of params.docs) {
        if (
          vd.frontmatter.docRole === 'op_minutes' &&
          vd.frontmatter.issuedOn?.slice(0, 7) === momYm
        ) {
          addEdge({
            srcId: vd.frontmatter.id,
            predicate: 'LINKED_PORTAL_DOC',
            dstId: portalNodeId,
            origin: 'portal_acl',
          });
        }
      }
    }
  }

  // 6. Read-Only ACL: Link relevant union.db finance transactions (sanitized fields ONLY)
  if (params.unionSnapshot) {
    const relevantTxs = params.unionSnapshot.ledgerEntries.filter(
      (tx) => tx.gwan === '교섭·투쟁·권익비' && tx.exp > 0,
    );
    const linksByTx = new Map<string, DocumentLedgerLink[]>();
    for (const link of params.unionSnapshot.documentLinks) {
      const list = linksByTx.get(link.txId) ?? [];
      list.push(link);
      linksByTx.set(link.txId, list);
    }

    for (const tx of relevantTxs) {
      const txNodeId = `tx:${tx.txId}`;
      // Never put personal names into KG node label/summary! Use COA + anonymized summary
      const safeLabel = `${tx.ym} · ${tx.hang} · ${tx.mok} (${tx.exp.toLocaleString('ko-KR')}원)`;
      upsertNode({
        nodeId: txNodeId,
        kind: 'finance_tx',
        label: safeLabel,
        caseId: null,
        summary: `${tx.unitName} · ${tx.gwan} > ${tx.hang} > ${tx.mok}`,
        props: {
          txId: tx.txId,
          unitCode: tx.unitCode,
          unitName: tx.unitName,
          ym: tx.ym,
          date: tx.date,
          gwan: tx.gwan,
          hang: tx.hang,
          mok: tx.mok,
          expAmount: tx.exp,
        },
        origin: 'portal_acl',
        updatedAt: nowIso,
      });

      const matchProbe = `${tx.hang} ${tx.mok} ${tx.note} ${tx.memo}`;
      for (const spec of caseSpecs) {
        if (spec.keywords.some((kw) => kw.length >= 2 && matchProbe.includes(kw))) {
          addEdge({
            srcId: spec.id,
            predicate: 'FUNDED_BY_TX',
            dstId: txNodeId,
            origin: 'portal_acl',
          });
        }
      }
      for (const l of linksByTx.get(tx.txId) ?? []) {
        const portalNodeId = `doc:portal:${l.docId}`;
        if (nodeMap.has(portalNodeId)) {
          addEdge({
            srcId: portalNodeId,
            predicate: 'FUNDED_BY_TX',
            dstId: txNodeId,
            origin: 'portal_acl',
          });
        }
      }
    }
  }

  // 7. Apply manual links from _cases/*.md (highest priority)
  for (const c of params.cases) {
    for (const ml of c.frontmatter.manualLinks) {
      const edgeProps: Record<string, unknown> =
        ml.predicate === 'CONFLICTS_WITH'
          ? {
              gapKind: 'COMPLIANCE_GAP',
              derivationTrace: {
                ruleId: 'manual:compliance_gap',
                origin: 'curated',
                matchedSignals: ['source=case_manual_link'],
                inputIds: [ml.srcId, ml.dstId],
                edgeId: makeEdgeId(ml.srcId, ml.predicate, ml.dstId),
                overrideState: 'manual',
              } satisfies DerivationTrace,
            }
          : {};
      addEdge({
        srcId: ml.srcId,
        predicate: ml.predicate,
        dstId: ml.dstId,
        polarity: ml.polarity ?? (ml.predicate === 'CONFLICTS_WITH' ? 'rebutting' : 'neutral'),
        origin: 'curated',
        evidenceQuote: ml.note ?? '',
        props: edgeProps,
      });
    }
  }

  // Stage A: Drop dangling edges whose endpoints do not exist in nodeMap
  let danglingEdgesDropped = 0;
  const validBaseEdges: KgEdge[] = [];
  for (const e of edgeMap.values()) {
    if (!nodeMap.has(e.srcId) || !nodeMap.has(e.dstId)) {
      danglingEdgesDropped += 1;
      continue;
    }
    validBaseEdges.push(e);
  }

  // Stage B: Pass 1 suppression on base non-curated edges
  const suppressedAudit: SuppressedEdgeAuditEntry[] = [];
  const matchedSuppressedEdgeIds = new Set<string>();
  const survivingBaseEdges: KgEdge[] = [];
  for (const e of validBaseEdges) {
    const supCaseId = suppressedCaseByEdgeId.get(e.edgeId);
    if (e.origin !== 'curated' && supCaseId) {
      matchedSuppressedEdgeIds.add(e.edgeId);
      suppressedAudit.push({
        edgeId: e.edgeId,
        caseId: supCaseId,
        srcId: e.srcId,
        predicate: e.predicate,
        dstId: e.dstId,
        reason: 'base_edge_suppressed',
        status: 'suppressed',
      });
      continue;
    }
    survivingBaseEdges.push(e);
  }

  // Stage C: Slot 1 treatment SUPERSEDES derivation + Pass 2 suppression
  const termBuckets = new Map<string, KgNode[]>();
  for (const n of nodeMap.values()) {
    if (n.kind !== 'norm' || n.props.isTreatmentTerm !== true) continue;
    const year = String(n.props.year ?? '');
    if (!/^20\d{2}$/.test(year)) continue;
    const srcDoc = docById.get(String(n.props.docId ?? ''));
    if (srcDoc && srcDoc.frontmatter.datePrecision === 'undated') continue;
    const slotKey = `${String(n.props.employmentGroup ?? '')}::${String(n.props.termCategory ?? '')}`;
    const list = termBuckets.get(slotKey) ?? [];
    list.push(n);
    termBuckets.set(slotKey, list);
  }

  const derivedEdges: KgEdge[] = [];
  const ambiguousSlotsSet = new Set<string>();
  const supersededNodeIds = new Set<string>();
  const outgoingSupersedes = new Set<string>();
  const suppressedDerivedPairs: Array<{ slotKey: string; newer: KgNode; older: KgNode }> = [];

  for (const [slotKey, group] of termBuckets.entries()) {
    if (group.length < 2) continue;
    const sorted = [...group].sort((a, b) => {
      const yearA = String(a.props.year ?? '');
      const yearB = String(b.props.year ?? '');
      const effA = String(a.props.effectiveOn ?? `${yearA}-01-01`);
      const effB = String(b.props.effectiveOn ?? `${yearB}-01-01`);
      const issA = String(a.props.issuedOn ?? '');
      const issB = String(b.props.issuedOn ?? '');
      const rankA = NORM_TIER_ORDER[(a.props.tier as NormTier) ?? 'side_agreement'] ?? 99;
      const rankB = NORM_TIER_ORDER[(b.props.tier as NormTier) ?? 'side_agreement'] ?? 99;
      return (
        effB.localeCompare(effA) ||
        yearB.localeCompare(yearA) ||
        issB.localeCompare(issA) ||
        rankA - rankB ||
        a.nodeId.localeCompare(b.nodeId, 'ko')
      );
    });

    for (let i = 0; i < sorted.length - 1; i += 1) {
      const newer = sorted[i]!;
      const older = sorted[i + 1]!;
      const newerYear = String(newer.props.year ?? '');
      const olderYear = String(older.props.year ?? '');
      const newerEff = String(newer.props.effectiveOn ?? `${newerYear}-01-01`);
      const olderEff = String(older.props.effectiveOn ?? `${olderYear}-01-01`);
      const newerIss = String(newer.props.issuedOn ?? '');
      const olderIss = String(older.props.issuedOn ?? '');
      const newerRank = NORM_TIER_ORDER[(newer.props.tier as NormTier) ?? 'side_agreement'] ?? 99;
      const olderRank = NORM_TIER_ORDER[(older.props.tier as NormTier) ?? 'side_agreement'] ?? 99;
      const newerDoc = docById.get(String(newer.props.docId ?? ''));
      const olderDoc = docById.get(String(older.props.docId ?? ''));

      const newerYm = (newerIss || newerEff).slice(0, 7);
      const olderYm = (olderIss || olderEff).slice(0, 7);
      const sameMonthWithMonthOnly =
        Boolean(newerYm) &&
        newerYm === olderYm &&
        (newerDoc?.frontmatter.datePrecision === 'month_only' ||
          olderDoc?.frontmatter.datePrecision === 'month_only');
      const exactSameKey =
        newerEff === olderEff &&
        newerYear === olderYear &&
        newerIss === olderIss &&
        newerRank === olderRank;
      const conflictingContent =
        JSON.stringify(newer.props.figures ?? []) !== JSON.stringify(older.props.figures ?? []) ||
        String(newer.props.excerpt ?? '') !== String(older.props.excerpt ?? '');

      if (sameMonthWithMonthOnly || (exactSameKey && conflictingContent)) {
        newer.props.derivationOverrideState = 'ambiguous';
        older.props.derivationOverrideState = 'ambiguous';
        ambiguousSlotsSet.add(slotKey);
        continue;
      }

      const edgeId = makeEdgeId(newer.nodeId, 'SUPERSEDES', older.nodeId);
      const supCaseId = suppressedCaseByEdgeId.get(edgeId);
      if (supCaseId) {
        matchedSuppressedEdgeIds.add(edgeId);
        suppressedAudit.push({
          edgeId,
          caseId: supCaseId,
          srcId: newer.nodeId,
          predicate: 'SUPERSEDES',
          dstId: older.nodeId,
          reason: 'derived_supersedes_suppressed',
          status: 'suppressed',
        });
        suppressedDerivedPairs.push({ slotKey, newer, older });
        continue;
      }

      const trace: DerivationTrace = {
        ruleId: 'slot:term_year_supersede',
        origin: 'structured_table',
        matchedSignals: [
          `slot=${slotKey}`,
          `newerEffectiveOn=${newerEff}`,
          `olderEffectiveOn=${olderEff}`,
          `newerYear=${newerYear}`,
          `olderYear=${olderYear}`,
        ],
        inputIds: [String(newer.props.docId ?? newer.nodeId), String(older.props.docId ?? older.nodeId)],
        edgeId,
        overrideState: 'auto',
      };
      derivedEdges.push({
        edgeId,
        srcId: newer.nodeId,
        predicate: 'SUPERSEDES',
        dstId: older.nodeId,
        polarity: 'supporting',
        weight: EPISTEMIC_CONFIDENCE.structured_table,
        origin: 'structured_table',
        chunkId: null,
        evidenceQuote: `${newerYear} 기준이 ${olderYear} 기준을 대체`,
        props: { derivationTrace: trace },
      });
      older.props.supersededBy = newer.nodeId;
      supersededNodeIds.add(older.nodeId);
      outgoingSupersedes.add(newer.nodeId);
    }
  }

  // Mark middle-suppressed chains as ambiguous without bridging across the suppressed link
  for (const pair of suppressedDerivedPairs) {
    if (outgoingSupersedes.has(pair.older.nodeId)) {
      pair.newer.props.derivationOverrideState = 'ambiguous';
      pair.older.props.derivationOverrideState = 'ambiguous';
      ambiguousSlotsSet.add(pair.slotKey);
    }
  }

  const allSurvivingEdges = [...survivingBaseEdges, ...derivedEdges];

  // Stage D: Assign composite 3-tier visibilityTier to nodes and edges
  const CORE_ACTORS = new Set([
    'actor:unit:HQ',
    'actor:employer:지원단',
    'actor:principal:우정사업본부',
    'actor:rep_union:교대노조',
    'actor:commission:노동위원회',
    'actor:court:법원',
  ]);
  const CORE_CASE_DOC_ROLES = new Set<DocRole>([
    'ruling', 'mediation', 'brief', 'opponent_brief',
    'official_sent', 'official_received', 'demand_agenda', 'strategy',
  ]);
  const CORE_NORM_COUNCIL_DOC_ROLES = new Set<DocRole>([
    'cba', 'side_agreement', 'wage_agreement', 'guideline', 'council_minutes', 'statement',
  ]);
  const isCoreDocRole = (role: DocRole | undefined): boolean =>
    Boolean(role && (CORE_CASE_DOC_ROLES.has(role) || CORE_NORM_COUNCIL_DOC_ROLES.has(role)));

  const caseNumberSet = new Set<string>();
  for (const spec of caseSpecs) {
    for (const cn of spec.caseNumbers) {
      caseNumberSet.add(cn.replace(/\s+/g, ''));
    }
  }

  const coreCitedNormIds = new Set<string>();
  for (const e of allSurvivingEdges) {
    if (e.predicate === 'CITES_NORM') {
      const srcDoc = docById.get(e.srcId);
      if (srcDoc && isCoreDocRole(srcDoc.frontmatter.docRole)) {
        coreCitedNormIds.add(e.dstId);
      }
    }
  }

  const nodeTierMap = new Map<string, VisibilityTier>();
  for (const n of nodeMap.values()) {
    let tier: VisibilityTier = 'archive';
    if (n.kind === 'case' || n.kind === 'action' || n.kind === 'agenda' || n.kind === 'claim') {
      tier = 'core';
    } else if (n.kind === 'actor') {
      tier = CORE_ACTORS.has(n.nodeId) ? 'core' : 'supporting';
    } else if (n.kind === 'document') {
      if (n.props.isPortalDoc === true) {
        tier = 'supporting';
      } else {
        const docRole = n.props.docRole as DocRole | undefined;
        const datePrec = String(n.props.datePrecision ?? 'undated');
        const extractMethod = String(n.props.extractMethod ?? '');
        if (extractMethod === 'stub_needs_summary' || extractMethod === 'google_shortcut') {
          tier = 'archive';
        } else if (docRole === 'reference' || docRole === 'poster') {
          tier = 'archive';
        } else if (datePrec === 'undated') {
          tier = 'archive';
        } else if (docRole === 'exhibit' || docRole === 'op_minutes') {
          tier = 'supporting';
        } else if (isCoreDocRole(docRole)) {
          tier = datePrec === 'exact_day' ? 'core' : 'supporting';
        } else {
          tier = 'supporting';
        }
      }
    } else if (n.kind === 'precedent') {
      const pol = String(n.props.polarity ?? 'supporting');
      const cn = String(n.props.caseNo ?? '').replace(/\s+/g, '');
      if (pol === 'binding_ruling' || pol === 'distinguishing' || (cn && caseNumberSet.has(cn))) {
        tier = 'core';
      } else {
        tier = 'supporting';
      }
    } else if (n.kind === 'norm') {
      if (n.props.isTreatmentTerm === true) {
        tier = supersededNodeIds.has(n.nodeId) ? 'archive' : 'core';
      } else {
        const nTier = String(n.props.tier ?? '');
        if (nTier === 'cba' || nTier === 'union_bylaws' || nTier === 'admin_guideline') {
          tier = 'core';
        } else if (coreCitedNormIds.has(n.nodeId)) {
          tier = 'core';
        } else {
          tier = 'archive';
        }
      }
    } else if (n.kind === 'council_item') {
      const status = String(n.props.resolutionStatus ?? '');
      if (n.props.refersToPrincipal === true || status === '미시행 재상정') {
        tier = 'core';
      } else if (status === '합의') {
        tier = 'supporting';
      } else {
        tier = 'archive';
      }
    } else if (n.kind === 'evidence' || n.kind === 'finance_tx') {
      tier = 'supporting';
    }
    n.props.visibilityTier = tier;
    nodeTierMap.set(n.nodeId, tier);
  }

  const CORE_EDGE_PREDICATES = new Set<KgEdgeKind>([
    'BELONGS_TO_CASE', 'DEFINED_IN_DOC', 'SUPERSEDES', 'CONFLICTS_WITH',
    'REPLIES_TO', 'REBUTS', 'AMENDS_NORM', 'ESTABLISHES_TERM',
    'DERIVES_AGENDA', 'TRIGGERS_ACTION', 'REFERS_TO_PRINCIPAL',
  ]);
  const SUPPORTING_EDGE_PREDICATES = new Set<KgEdgeKind>([
    'SUPPORTED_BY', 'CONTRADICTED_BY', 'SUBMITTED_AS_EXHIBIT',
    'LINKED_PORTAL_DOC', 'FUNDED_BY_TX',
  ]);

  let archiveEdgesCount = 0;
  let conflictsCount = 0;
  for (const e of allSurvivingEdges) {
    let eTier: VisibilityTier = 'archive';
    if (CORE_EDGE_PREDICATES.has(e.predicate)) {
      eTier = 'core';
    } else if (e.predicate === 'CITES_NORM' || e.predicate === 'CITES_PRECEDENT') {
      const srcDoc = docById.get(e.srcId);
      eTier = srcDoc && isCoreDocRole(srcDoc.frontmatter.docRole) ? 'core' : 'supporting';
    } else if (e.predicate === 'ADDRESSES_CASE') {
      const srcDoc = docById.get(e.srcId);
      if (srcDoc && CORE_NORM_COUNCIL_DOC_ROLES.has(srcDoc.frontmatter.docRole)) {
        eTier = 'core';
      } else if (e.origin === 'regex_mention') {
        eTier = 'archive';
      } else {
        eTier = nodeTierMap.get(e.srcId) === 'core' ? 'core' : 'archive';
      }
    } else if (SUPPORTING_EDGE_PREDICATES.has(e.predicate)) {
      eTier = 'supporting';
    } else if (e.predicate === 'INVOLVES_ACTOR') {
      eTier = e.origin === 'regex_mention' ? 'archive' : 'supporting';
    }
    e.props.visibilityTier = eTier;
    if (eTier === 'archive') archiveEdgesCount += 1;
    if (e.predicate === 'CONFLICTS_WITH') conflictsCount += 1;
  }

  const staleSuppressedEdgeIds: string[] = [];
  for (const [edgeId, caseId] of suppressedCaseByEdgeId.entries()) {
    if (!matchedSuppressedEdgeIds.has(edgeId)) {
      staleSuppressedEdgeIds.push(edgeId);
      suppressedAudit.push({
        edgeId,
        caseId,
        srcId: '',
        predicate: '',
        dstId: '',
        reason: 'no_matching_edge_in_graph',
        status: 'stale',
      });
    }
  }

  const undatedDocsCount = params.docs.filter(
    (d) =>
      d.frontmatter.datePrecision === 'undated' &&
      d.frontmatter.dateStatus !== 'confirmed_undated',
  ).length;

  return {
    nodes: [...nodeMap.values()],
    edges: allSurvivingEdges,
    chunks: allChunks,
    suppressedAudit,
    auditSummary: {
      undatedDocsCount,
      archiveEdgesCount,
      conflictsCount,
      danglingEdgesDropped,
      staleSuppressedEdgeIds,
      ambiguousSlots: [...ambiguousSlotsSet].sort((a, b) => a.localeCompare(b, 'ko')),
    },
  };
}

function parseCouncilMinutesTable(
  doc: VaultDocRecord,
  caseSpecs: ReadonlyArray<ResolvedCaseSpec>,
  principalCaseId: string | null,
  upsertNode: (n: KgNode) => void,
  addEdge: (e: {
    srcId: string;
    predicate: KgEdgeKind;
    dstId: string;
    polarity?: ArgumentPolarity;
    origin: EpistemicOrigin;
    evidenceQuote?: string;
  }) => void,
  nowIso: string,
): void {
  const fm = doc.frontmatter;
  const lines = doc.body.split(/\r?\n/);
  const quarterMatch = fm.title.match(/(\d)분기|(\d)Q|제(\d)차/) ?? doc.relPath.match(/(\dQ|임시_제\d차)/);
  const meetingDate = fm.issuedOn ?? '';
  const quarter = quarterMatch?.[0] ?? '';

  let section = '일반안건';
  for (let i = 0; i < lines.length - 2; i += 1) {
    const line = lines[i]!;
    if (/^###\s+/.test(line)) {
      section = line.replace(/^###\s+/, '').replace(/^[□■·\s]+/, '').trim();
      continue;
    }
    if (!line.trim().startsWith('|')) continue;
    if (!isMarkdownSeparatorRow(lines[i + 1]!)) continue;

    const headers = parseMarkdownTableCells(line).map((h) => h.replace(/\s+/g, ''));
    const agendaCol = headers.findIndex((h) => h.includes('안건'));
    const resultCol = headers.findIndex(
      (h) => h.includes('결과') || h.includes('합의내용') || h.includes('검토내용'),
    );
    if (agendaCol < 0 || resultCol < 0) continue;

    const reasonCol = headers.findIndex((h) => h.includes('상정사유') || h.includes('사유'));
    const deptCol = headers.findIndex((h) => h.includes('관련부서') || h.includes('부서'));
    const noteCol = headers.findIndex((h) => h.includes('비고'));
    const seqCol = headers.findIndex((h) => h.includes('순번') || h === '번호');

    for (let r = i + 2; r < lines.length; r += 1) {
      const rowLine = lines[r]!;
      if (!rowLine.trim().startsWith('|')) {
        i = r - 1;
        break;
      }
      const cells = parseMarkdownTableCells(rowLine);
      const agendaText = stripHtmlBr(cells[agendaCol] ?? '');
      const outcomeText = stripHtmlBr(cells[resultCol] ?? '');
      if (!agendaText || agendaText.length < 3) continue;

      const seq = (seqCol >= 0 ? cells[seqCol] : String(r - i - 1))?.trim() || String(r);
      const reason = reasonCol >= 0 ? stripHtmlBr(cells[reasonCol] ?? '') : '';
      const dept = deptCol >= 0 ? stripHtmlBr(cells[deptCol] ?? '') : '';
      const note = noteCol >= 0 ? stripHtmlBr(cells[noteCol] ?? '') : '';
      const fullProbe = `${agendaText}\n${reason}\n${outcomeText}\n${note}`;
      const resolutionStatus = classifyCouncilStatus(outcomeText);
      const refersToPrincipal = PRINCIPAL_REF_RE.test(fullProbe);

      const docSlug = stableSlug(fm.id.replace(/^doc:/, '')).slice(0, 36);
      const itemId = `council:${docSlug}:${stableSlug(section).slice(0, 12)}:${seq}`;
      upsertNode({
        nodeId: itemId,
        kind: 'council_item',
        label: agendaText.split('\n')[0]!.replace(/^[▣○·-]\s*/, '').slice(0, 110),
        caseId: refersToPrincipal ? principalCaseId : null,
        summary: outcomeText.slice(0, 240),
        props: {
          meetingDate,
          quarter,
          section,
          seq,
          agenda: agendaText,
          reason,
          department: dept,
          outcome: outcomeText,
          note,
          resolutionStatus,
          refersToPrincipal,
          docId: fm.id,
        },
        origin: 'structured_table',
        updatedAt: nowIso,
      });
      addEdge({ srcId: itemId, predicate: 'SUPPORTED_BY', dstId: fm.id, origin: 'structured_table' });

      if (refersToPrincipal) {
        addEdge({
          srcId: itemId,
          predicate: 'REFERS_TO_PRINCIPAL',
          dstId: 'actor:principal:우정사업본부',
          polarity: 'supporting',
          origin: 'structured_table',
          evidenceQuote: outcomeText.slice(0, 180),
        });
        if (principalCaseId) {
          addEdge({
            srcId: itemId,
            predicate: 'ADDRESSES_CASE',
            dstId: principalCaseId,
            polarity: 'supporting',
            origin: 'structured_table',
          });
        }
      }
      for (const spec of caseSpecs) {
        if (spec.id === principalCaseId && refersToPrincipal) continue;
        if (spec.keywords.some((kw) => kw.length >= 2 && fullProbe.includes(kw))) {
          addEdge({
            srcId: itemId,
            predicate: 'ADDRESSES_CASE',
            dstId: spec.id,
            origin: 'regex_mention',
          });
        }
      }
    }
  }
}

function parseRebuttalTables(
  doc: VaultDocRecord,
  primaryCaseId: string | null,
  upsertNode: (n: KgNode) => void,
  addEdge: (e: {
    srcId: string;
    predicate: KgEdgeKind;
    dstId: string;
    polarity?: ArgumentPolarity;
    origin: EpistemicOrigin;
    evidenceQuote?: string;
  }) => void,
  nowIso: string,
): void {
  const lines = doc.body.split(/\r?\n/);
  for (let i = 0; i < lines.length - 2; i += 1) {
    const line = lines[i]!;
    if (!line.trim().startsWith('|')) continue;
    if (!isMarkdownSeparatorRow(lines[i + 1]!)) continue;

    const headers = parseMarkdownTableCells(line);
    const claimCol = headers.findIndex((h) => h.includes('주장'));
    const rebutCol = headers.findIndex((h) => h.includes('반박'));
    if (claimCol < 0 || rebutCol < 0) continue;
    const srcCol = headers.findIndex((h) => h.includes('자료') || h.includes('호증') || h.includes('근거'));

    for (let r = i + 2; r < lines.length; r += 1) {
      const rowLine = lines[r]!;
      if (!rowLine.trim().startsWith('|')) {
        i = r - 1;
        break;
      }
      const cells = parseMarkdownTableCells(rowLine);
      const claimText = stripHtmlBr(cells[claimCol] ?? '');
      const rebutText = stripHtmlBr(cells[rebutCol] ?? '');
      const refText = srcCol >= 0 ? stripHtmlBr(cells[srcCol] ?? '') : '';
      if (!claimText || !rebutText) continue;

      const idx = r - i - 1;
      const empId = `claim:${doc.frontmatter.id}:emp:${idx}`;
      const uniId = `claim:${doc.frontmatter.id}:rebut:${idx}`;
      const keyFigures = extractKeyFigures(rebutText);

      upsertNode({
        nodeId: empId,
        kind: 'claim',
        label: `[상대 주장] ${claimText.slice(0, 80)}`,
        caseId: primaryCaseId,
        summary: claimText.slice(0, 300),
        props: {
          stance: 'employer_claim',
          sourceRef: refText,
          docId: doc.frontmatter.id,
        },
        origin: 'structured_table',
        updatedAt: nowIso,
      });
      upsertNode({
        nodeId: uniId,
        kind: 'claim',
        label: `[노조 반박] ${rebutText.split('\n')[0]!.slice(0, 80)}`,
        caseId: primaryCaseId,
        summary: rebutText.slice(0, 400),
        props: {
          stance: 'union_rebuttal',
          keyFigures,
          sourceRef: refText,
          docId: doc.frontmatter.id,
        },
        origin: 'structured_table',
        updatedAt: nowIso,
      });
      addEdge({
        srcId: uniId,
        predicate: 'REBUTS',
        dstId: empId,
        polarity: 'rebutting',
        origin: 'structured_table',
        evidenceQuote: rebutText.slice(0, 220),
      });
      addEdge({ srcId: uniId, predicate: 'SUPPORTED_BY', dstId: doc.frontmatter.id, origin: 'structured_table' });
      if (primaryCaseId) {
        addEdge({ srcId: empId, predicate: 'BELONGS_TO_CASE', dstId: primaryCaseId, origin: 'structured_table' });
        addEdge({ srcId: uniId, predicate: 'BELONGS_TO_CASE', dstId: primaryCaseId, origin: 'structured_table' });
      }
      // Link referenced exhibits inside refText
      EXHIBIT_RE.lastIndex = 0;
      for (const em of refText.matchAll(EXHIBIT_RE)) {
        const exId = `ev:${doc.frontmatter.sourceFolder}:${em[1]}-제${em[2]}호증`;
        addEdge({
          srcId: empId,
          predicate: 'CONTRADICTED_BY',
          dstId: exId,
          polarity: 'rebutting',
          origin: 'structured_table',
        });
        addEdge({
          srcId: uniId,
          predicate: 'SUPPORTED_BY',
          dstId: exId,
          polarity: 'supporting',
          origin: 'structured_table',
        });
      }
    }
  }
}

function parseDemandAgendas(
  doc: VaultDocRecord,
  primaryCaseId: string | null,
  caseSpecs: ReadonlyArray<ResolvedCaseSpec>,
  defaultAgendaYear: string,
  upsertNode: (n: KgNode) => void,
  addEdge: (e: {
    srcId: string;
    predicate: KgEdgeKind;
    dstId: string;
    polarity?: ArgumentPolarity;
    origin: EpistemicOrigin;
    evidenceQuote?: string;
  }) => void,
  nowIso: string,
): void {
  const yearMatch = doc.frontmatter.title.match(/(202\d)년도?/);
  const targetYear = yearMatch?.[1] ?? defaultAgendaYear;
  const lines = doc.body.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const m = lines[i]!.match(/^#{2,5}\s*\[안건\s*(\d+-\d+)\]\s*(.+)$/);
    if (!m) continue;
    const code = m[1]!;
    const title = m[2]!.trim();
    const block: string[] = [];
    for (let j = i + 1; j < lines.length; j += 1) {
      if (/^#{2,5}\s*\[안건\s*\d+-\d+\]/.test(lines[j]!) || /^###\s+\d+\./.test(lines[j]!)) break;
      block.push(lines[j]!);
    }
    const bodyText = block.join('\n').trim();
    const agendaId = `agenda:${targetYear}:${code}`;
    const priorityTier = code.startsWith('1-') ? '1순위' : code.startsWith('2-') ? '2순위' : '3순위';

    upsertNode({
      nodeId: agendaId,
      kind: 'agenda',
      label: `[${priorityTier} · 안건 ${code}] ${title}`,
      caseId: primaryCaseId,
      summary: bodyText.replace(/\s+/g, ' ').slice(0, 320),
      props: {
        code,
        priorityTier,
        targetYear,
        docId: doc.frontmatter.id,
        excerpt: bodyText.slice(0, 1200),
      },
      origin: 'structured_table',
      updatedAt: nowIso,
    });
    addEdge({ srcId: agendaId, predicate: 'SUPPORTED_BY', dstId: doc.frontmatter.id, origin: 'structured_table' });
    if (primaryCaseId) {
      addEdge({ srcId: primaryCaseId, predicate: 'DERIVES_AGENDA', dstId: agendaId, origin: 'structured_table' });
    }
    // Cross-link to underlying rulings/cases
    for (const precNo of extractCaseNumbers(bodyText)) {
      addEdge({
        srcId: canonicalPrecedentId(precNo),
        predicate: 'DERIVES_AGENDA',
        dstId: agendaId,
        polarity: 'binding_ruling',
        origin: 'structured_table',
      });
    }
    for (const spec of caseSpecs) {
      if (spec.id === primaryCaseId) continue;
      if (spec.keywords.some((kw) => kw.length >= 2 && `${title}\n${bodyText}`.includes(kw))) {
        addEdge({
          srcId: spec.id,
          predicate: 'DERIVES_AGENDA',
          dstId: agendaId,
          origin: 'regex_mention',
        });
      }
    }
  }
}

