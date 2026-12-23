/**
 * Shared Web-standard Fetch router for the 10 Decision Workbench workspace routes.
 * Reused identically by local loopback server (src/decision/server.ts) and
 * private cloud Pages Functions (apps/decision/src/app-handler.ts).
 * Zero node:* imports (ADR-0001 / ADR-0004 / ADR-0010).
 */
import type { RenderedBrief } from '../domain/decision-engine.js';
import {
  VALID_ACTION_STATUSES,
  VALID_VISIBILITY_TIERS,
  type ActionStatus,
  type BriefMode,
  type DecisionActionItem,
  type DocRole,
  type KgNodeKind,
  type NormTier,
  type VisibilityTier,
} from '../domain/decision-ontology.js';
import type {
  DecisionWorkbench,
  WorkbenchDocDateUpdateInput,
} from './workbench.js';

function parseTiersParam(raw: string | null): VisibilityTier[] | undefined {
  if (!raw) return undefined;
  const parsed = raw
    .split(',')
    .map((s) => s.trim())
    .filter((s): s is VisibilityTier => VALID_VISIBILITY_TIERS.has(s as VisibilityTier));
  return parsed.length > 0 ? parsed : undefined;
}

export function applyDecisionSecurityHeaders(headers: Headers, isApi: boolean): void {
  headers.set('X-Robots-Tag', 'noindex, nofollow');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  if (isApi) headers.set('Cache-Control', 'no-store');
}

export function decisionJsonResponse(
  data: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    ...(extraHeaders ?? {}),
  });
  applyDecisionSecurityHeaders(headers, true);
  return new Response(JSON.stringify(data), { status, headers });
}

export interface HandleWorkbenchRequestOptions {
  mode?: 'local' | 'cloud';
  now?: Date;
  onBriefGenerated?: (
    brief: RenderedBrief,
    params: { caseId: string; mode: BriefMode; save: boolean; todayIso: string },
  ) => Promise<Record<string, unknown> | void>;
}

const CLOUD_READONLY_MESSAGE =
  '비공개 클라우드는 읽기 전용입니다. 수정은 로컬 작업실에서 진행하세요.';

function isCloudBlockedRoute(method: string, pathname: string): boolean {
  if (method === 'POST' && pathname === '/api/actions') return true;
  if (method === 'POST' && pathname === '/api/actions/status') return true;
  if (method === 'POST' && pathname === '/api/suppress-edge') return true;
  if (method === 'POST' && pathname === '/api/restore-edge') return true;
  if (method === 'GET' && pathname === '/api/suppressed-edges') return true;
  if (method === 'GET' && pathname === '/api/undated-docs') return true;
  if (method === 'POST' && pathname === '/api/docs/date') return true;
  if (method === 'POST' && pathname === '/api/docs/dates') return true;
  if (method === 'POST' && pathname === '/api/distill') return true;
  if (method === 'POST' && pathname === '/api/sync') return true;
  return false;
}

/**
 * Handles the shared Decision Workbench HTTP routes with mode-based capability guarding.
 * Returns `null` for routes outside the shared workspace contract so outer
 * adapters handle UI shell, auth, HMAC sync, distill/sync, or 404.
 */
export async function handleDecisionWorkbenchRequest(
  workbench: DecisionWorkbench,
  request: Request,
  options: HandleWorkbenchRequestOptions = {},
): Promise<Response | null> {
  const url = new URL(request.url);
  const method = request.method.toUpperCase();
  const pathname = url.pathname;
  const mode = options.mode ?? 'local';
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const todayIso = nowIso.slice(0, 10);

  if (mode === 'cloud' && isCloudBlockedRoute(method, pathname)) {
    return decisionJsonResponse({ error: CLOUD_READONLY_MESSAGE }, 403);
  }

  if (method === 'GET' && pathname === '/api/overview') {
    const overview = await workbench.getOverview(todayIso);
    return decisionJsonResponse(overview);
  }

  if (method === 'GET' && pathname.startsWith('/api/cases/')) {
    let caseId: string;
    try {
      caseId = decodeURIComponent(pathname.slice('/api/cases/'.length));
    } catch {
      return decisionJsonResponse({ error: '유효하지 않은 사안 경로입니다.' }, 400);
    }
    const tiers = parseTiersParam(url.searchParams.get('tiers'));
    const ws = await workbench.getCaseWorkspace(caseId, { todayIso, tiers });
    if (!ws) return decisionJsonResponse({ error: `사안을 찾을 수 없습니다: ${caseId}` }, 404);
    return decisionJsonResponse(ws);
  }

  if (method === 'GET' && pathname === '/api/search') {
    const query = url.searchParams.get('q') ?? '';
    const caseId = url.searchParams.get('case') || undefined;
    const kind = (url.searchParams.get('kind') || undefined) as KgNodeKind | undefined;
    const limit = Number(url.searchParams.get('limit') || 30);
    const redactPii = url.searchParams.get('redact') === '1';
    const tiers = parseTiersParam(url.searchParams.get('tiers'));
    const result = await workbench.searchKnowledge({
      query,
      caseId,
      kind,
      limit,
      redactPii,
      tiers,
    });
    return decisionJsonResponse(result);
  }

  if (method === 'GET' && pathname === '/api/graph') {
    let seedId = url.searchParams.get('seed')?.trim() ?? '';
    if (!seedId) {
      const ov = await workbench.getOverview(todayIso);
      const activeCase = ov.cases.find((c) => c.node.props.status === 'active');
      seedId = activeCase?.node.nodeId ?? ov.cases[0]?.node.nodeId ?? '';
      if (!seedId) return decisionJsonResponse({ nodes: [], edges: [] });
    }
    const hops = Math.max(1, Math.min(Number(url.searchParams.get('hops') || 2), 3));
    const tiers = parseTiersParam(url.searchParams.get('tiers'));
    const rawMax = url.searchParams.get('maxNodes');
    const maxNodes =
      rawMax !== null && rawMax !== '' && Number.isFinite(Number(rawMax))
        ? Math.max(10, Math.min(Number(rawMax), 200))
        : undefined;
    const subgraph = await workbench.getSubgraph({
      seedId,
      hops,
      tiers,
      maxNodes,
      todayIso,
    });
    return decisionJsonResponse(subgraph);
  }

  if (method === 'GET' && pathname === '/api/norms') {
    const query = url.searchParams.get('q') || undefined;
    const tier = (url.searchParams.get('tier') || undefined) as NormTier | undefined;
    const articleNo = url.searchParams.get('articleNo') || undefined;
    const data = await workbench.lookupNorms({ query, tier, articleNo });
    return decisionJsonResponse(data);
  }

  if (method === 'GET' && pathname === '/api/council-terms') {
    const query = url.searchParams.get('q') || undefined;
    const resolutionStatus = url.searchParams.get('status') || undefined;
    const principalOnly = url.searchParams.get('principalOnly') === '1';
    const caseId = url.searchParams.get('case') || undefined;
    const termCategory = url.searchParams.get('category') || undefined;
    const data = await workbench.queryCouncilAndTerms({
      query,
      resolutionStatus,
      principalOnly,
      caseId,
      termCategory,
    });
    return decisionJsonResponse(data);
  }

  if (method === 'GET' && pathname === '/api/doc') {
    const id = url.searchParams.get('id') ?? '';
    if (!id) return decisionJsonResponse({ error: 'id 파라미터가 필요합니다.' }, 400);
    const redactPii = url.searchParams.get('redact') === '1';
    const doc = await workbench.readVaultDoc(id, { redactPii });
    if (!doc) return decisionJsonResponse({ error: `문서를 찾을 수 없습니다: ${id}` }, 404);
    return decisionJsonResponse(doc);
  }

  if (method === 'POST' && pathname === '/api/brief') {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const caseId = String(body.caseId ?? '');
    const rawMode = String(body.mode ?? 'negotiation');
    const mode: BriefMode = (rawMode === 'committee' ? 'op_committee' : rawMode) as BriefMode;
    const redactPii = body.redactPii !== false;
    const save = body.save === true;

    let brief: RenderedBrief;
    try {
      brief = await workbench.generateBrief({
        caseId,
        agendaId: body.agendaId ? String(body.agendaId) : undefined,
        mode,
        redactPii,
        todayIso,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('사안을 찾을 수 없습니다')) {
        return decisionJsonResponse({ error: msg }, 404);
      }
      throw err;
    }

    const extra = options.onBriefGenerated
      ? await options.onBriefGenerated(brief, { caseId, mode, save, todayIso })
      : undefined;
    return decisionJsonResponse(extra ? { ...brief, ...extra } : brief);
  }

  if (method === 'POST' && pathname === '/api/actions') {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const caseId = String(body.caseId ?? '');
    const action = body.action as DecisionActionItem | undefined;
    if (!caseId || !action?.actionId || !action?.title) {
      return decisionJsonResponse(
        { error: 'caseId, action.actionId, action.title이 필요합니다.' },
        400,
      );
    }
    const stats = await workbench.upsertCaseAction(caseId, action, nowIso);
    return decisionJsonResponse(stats ? { ok: true, stats } : { ok: true });
  }

  if (method === 'POST' && pathname === '/api/actions/status') {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) {
      return decisionJsonResponse({ error: '유효한 JSON 본문이 필요합니다.' }, 400);
    }
    const caseId = String(body.caseId ?? '').trim();
    const actionId = String(body.actionId ?? '').trim();
    const status = String(body.status ?? '').trim() as ActionStatus;
    if (!caseId || !actionId || !VALID_ACTION_STATUSES.has(status)) {
      return decisionJsonResponse(
        { error: '유효한 caseId, actionId, status가 필요합니다.' },
        400,
      );
    }
    try {
      const stats = await workbench.patchCaseActionStatus(caseId, actionId, status, nowIso);
      return decisionJsonResponse(stats ? { ok: true, stats } : { ok: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('찾을 수 없습니다')) {
        return decisionJsonResponse({ error: msg }, 404);
      }
      throw err;
    }
  }

  if (method === 'POST' && pathname === '/api/suppress-edge') {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const caseId = String(body.caseId ?? '');
    const edgeId = String(body.edgeId ?? '');
    if (!caseId || !edgeId) {
      return decisionJsonResponse({ error: 'caseId와 edgeId가 필요합니다.' }, 400);
    }
    try {
      const stats = await workbench.suppressEdge(caseId, edgeId, nowIso);
      return decisionJsonResponse(stats ? { ok: true, stats } : { ok: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('curated') || msg.includes('숨길 수 없습니다')) {
        return decisionJsonResponse({ error: msg }, 400);
      }
      throw err;
    }
  }

  if (method === 'POST' && pathname === '/api/restore-edge') {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const caseId = String(body.caseId ?? '').trim();
    const edgeId = String(body.edgeId ?? '').trim();
    if (!caseId || !edgeId) {
      return decisionJsonResponse({ error: 'caseId와 edgeId가 필요합니다.' }, 400);
    }
    const stats = await workbench.restoreSuppressedEdge(caseId, edgeId);
    return decisionJsonResponse(stats ? { ok: true, stats } : { ok: true });
  }

  if (method === 'GET' && pathname === '/api/suppressed-edges') {
    const items = await workbench.listSuppressedEdges();
    return decisionJsonResponse({ items });
  }

  if (method === 'GET' && pathname === '/api/undated-docs') {
    const caseId = url.searchParams.get('case') || undefined;
    const docRole = (url.searchParams.get('role') || undefined) as DocRole | undefined;
    const rawLimit = url.searchParams.get('limit');
    const limit =
      rawLimit !== null && rawLimit !== '' && Number.isFinite(Number(rawLimit))
        ? Number(rawLimit)
        : undefined;
    const redactPii = url.searchParams.get('redact') === '1';
    const docs = await workbench.listUndatedDocs({ caseId, docRole, limit, redactPii });
    return decisionJsonResponse({ docs });
  }

  if (method === 'POST' && pathname === '/api/docs/date') {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || !body.docId) {
      return decisionJsonResponse({ error: 'docId, issuedOn, datePrecision, dateStatus가 필요합니다.' }, 400);
    }
    const entry = {
      docId: String(body.docId),
      issuedOn: body.issuedOn === null ? null : String(body.issuedOn ?? ''),
      datePrecision: String(body.datePrecision ?? ''),
      dateStatus: String(body.dateStatus ?? ''),
      ...(body.candidateSource ? { candidateSource: String(body.candidateSource) } : {}),
    } as WorkbenchDocDateUpdateInput;
    const sync = body.sync !== false;
    try {
      const result = await workbench.setDocDates([entry], { sync });
      return decisionJsonResponse(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('찾을 수 없습니다')) {
        return decisionJsonResponse({ error: msg }, 404);
      }
      return decisionJsonResponse({ error: msg }, 400);
    }
  }

  if (method === 'POST' && pathname === '/api/docs/dates') {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || !Array.isArray(body.entries)) {
      return decisionJsonResponse({ error: 'entries 배열이 필요합니다.' }, 400);
    }
    const entries = body.entries as WorkbenchDocDateUpdateInput[];
    const sync = body.sync !== false;
    try {
      const result = await workbench.setDocDates(entries, { sync });
      return decisionJsonResponse(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return decisionJsonResponse({ error: msg }, 400);
    }
  }

  return null;
}
