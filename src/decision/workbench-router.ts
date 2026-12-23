/**
 * Shared Web-standard Fetch router for the 10 Decision Workbench workspace routes.
 * Reused identically by local loopback server (src/decision/server.ts) and
 * private cloud Pages Functions (apps/decision/src/app-handler.ts).
 * Zero node:* imports (ADR-0001 / ADR-0004 / ADR-0010).
 */
import type { RenderedBrief } from '../domain/decision-engine.js';
import type {
  BriefMode,
  DecisionActionItem,
  KgNodeKind,
  NormTier,
} from '../domain/decision-ontology.js';
import type { DecisionWorkbench } from './workbench.js';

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
  now?: Date;
  onBriefGenerated?: (
    brief: RenderedBrief,
    params: { caseId: string; mode: BriefMode; save: boolean; todayIso: string },
  ) => Promise<Record<string, unknown> | void>;
}

/**
 * Handles the 10 shared Decision Workbench HTTP routes.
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
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const todayIso = nowIso.slice(0, 10);

  if (method === 'GET' && pathname === '/api/overview') {
    const overview = await workbench.getOverview(todayIso);
    return decisionJsonResponse(overview);
  }

  if (method === 'GET' && pathname.startsWith('/api/cases/')) {
    const caseId = decodeURIComponent(pathname.slice('/api/cases/'.length));
    const ws = await workbench.getCaseWorkspace(caseId, todayIso);
    if (!ws) return decisionJsonResponse({ error: `사안을 찾을 수 없습니다: ${caseId}` }, 404);
    return decisionJsonResponse(ws);
  }

  if (method === 'GET' && pathname === '/api/search') {
    const query = url.searchParams.get('q') ?? '';
    const caseId = url.searchParams.get('case') || undefined;
    const kind = (url.searchParams.get('kind') || undefined) as KgNodeKind | undefined;
    const limit = Number(url.searchParams.get('limit') || 30);
    const redactPii = url.searchParams.get('redact') === '1';
    const result = await workbench.searchKnowledge({
      query,
      caseId,
      kind,
      limit,
      redactPii,
    });
    return decisionJsonResponse(result);
  }

  if (method === 'GET' && pathname === '/api/graph') {
    const seedId = url.searchParams.get('seed') || 'case:원청교섭';
    const hops = Math.max(1, Math.min(Number(url.searchParams.get('hops') || 2), 3));
    const subgraph = await workbench.getSubgraph({ seedId, hops });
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

  if (method === 'POST' && pathname === '/api/suppress-edge') {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const caseId = String(body.caseId ?? '');
    const edgeId = String(body.edgeId ?? '');
    if (!caseId || !edgeId) {
      return decisionJsonResponse({ error: 'caseId와 edgeId가 필요합니다.' }, 400);
    }
    const stats = await workbench.suppressEdge(caseId, edgeId, nowIso);
    return decisionJsonResponse(stats ? { ok: true, stats } : { ok: true });
  }

  return null;
}
