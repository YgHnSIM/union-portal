/**
 * Loopback-only HTTP server for the local Decision Support Workbench (127.0.0.1:8790).
 * Enforces strict loopback Host guard and no-store/noindex security headers (ADR-0010).
 */
import http from 'node:http';
import path from 'node:path';
import type {
  BriefMode,
  DecisionActionItem,
  KgNodeKind,
  NormTier,
} from '../domain/decision-ontology.js';
import type { DecisionService } from '../services/decision-service.js';
import { renderDecisionWorkbenchHtml } from './ui.js';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

function isAllowedHostHeader(hostHeader: string | undefined): boolean {
  if (!hostHeader) return true;
  const hostOnly = hostHeader.startsWith('[')
    ? hostHeader.slice(0, hostHeader.indexOf(']') + 1)
    : hostHeader.split(':')[0] ?? '';
  return LOOPBACK_HOSTS.has(hostOnly.toLowerCase());
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex, nofollow',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(payload));
}

export function createDecisionHttpServer(options: {
  service: DecisionService;
  projectRoot: string;
}): http.Server {
  const { service, projectRoot } = options;

  return http.createServer(async (req, res) => {
    try {
      if (!isAllowedHostHeader(req.headers.host)) {
        sendJson(res, 403, { error: '로컬 루프백(127.0.0.1) 호스트 요청만 허용됩니다.' });
        return;
      }

      const method = req.method || 'GET';
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = url.pathname;

      if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Robots-Tag': 'noindex, nofollow',
          'Referrer-Policy': 'no-referrer',
        });
        res.end(renderDecisionWorkbenchHtml());
        return;
      }

      if (method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, { ok: true, scope: 'local-loopback-only' });
        return;
      }

      if (method === 'GET' && pathname === '/api/overview') {
        const overview = await service.getOverview();
        sendJson(res, 200, overview);
        return;
      }

      if (method === 'GET' && pathname.startsWith('/api/cases/')) {
        const caseId = decodeURIComponent(pathname.slice('/api/cases/'.length));
        const data = await service.getCaseWorkspace(caseId);
        if (!data) {
          sendJson(res, 404, { error: `사안을 찾을 수 없습니다: ${caseId}` });
          return;
        }
        sendJson(res, 200, data);
        return;
      }

      if (method === 'GET' && pathname === '/api/search') {
        const query = url.searchParams.get('q') ?? '';
        const caseId = url.searchParams.get('case') || undefined;
        const kind = (url.searchParams.get('kind') || undefined) as KgNodeKind | undefined;
        const limit = Number(url.searchParams.get('limit') || 30);
        const resSearch = await service.searchKnowledge({ query, caseId, kind, limit });
        sendJson(res, 200, resSearch);
        return;
      }

      if (method === 'GET' && pathname === '/api/graph') {
        const seedId = url.searchParams.get('seed') || 'case:원청교섭';
        const hops = Math.max(1, Math.min(Number(url.searchParams.get('hops') || 2), 3));
        const subgraph = await service.getSubgraph({ seedId, hops });
        sendJson(res, 200, subgraph);
        return;
      }

      if (method === 'GET' && pathname === '/api/norms') {
        const query = url.searchParams.get('q') || undefined;
        const tier = (url.searchParams.get('tier') || undefined) as NormTier | undefined;
        const articleNo = url.searchParams.get('articleNo') || undefined;
        const data = await service.lookupNorms({ query, tier, articleNo });
        sendJson(res, 200, data);
        return;
      }

      if (method === 'GET' && pathname === '/api/council-terms') {
        const query = url.searchParams.get('q') || undefined;
        const resolutionStatus = url.searchParams.get('status') || undefined;
        const principalOnly = url.searchParams.get('principalOnly') === '1';
        const caseId = url.searchParams.get('case') || undefined;
        const termCategory = url.searchParams.get('category') || undefined;
        const data = await service.queryCouncilAndTerms({
          query,
          resolutionStatus,
          principalOnly,
          caseId,
          termCategory,
        });
        sendJson(res, 200, data);
        return;
      }

      if (method === 'GET' && pathname === '/api/doc') {
        const id = url.searchParams.get('id') ?? '';
        if (!id) {
          sendJson(res, 400, { error: 'id 파라미터가 필요합니다.' });
          return;
        }
        const doc = await service.readVaultDoc(id);
        if (!doc) {
          sendJson(res, 404, { error: `문서를 찾을 수 없습니다: ${id}` });
          return;
        }
        sendJson(res, 200, doc);
        return;
      }

      if (method === 'POST' && pathname === '/api/distill') {
        const body = await readJsonBody(req);
        const resDistill = await service.distill({ force: body.force === true });
        sendJson(res, 200, resDistill);
        return;
      }

      if (method === 'POST' && pathname === '/api/sync') {
        const stats = await service.sync();
        sendJson(res, 200, stats);
        return;
      }

      if (method === 'POST' && pathname === '/api/actions') {
        const body = await readJsonBody(req);
        const caseId = String(body.caseId ?? '');
        const action = body.action as DecisionActionItem | undefined;
        if (!caseId || !action?.actionId || !action?.title) {
          sendJson(res, 400, { error: 'caseId, action.actionId, action.title이 필요합니다.' });
          return;
        }
        const stats = await service.upsertCaseAction(caseId, action);
        sendJson(res, 200, { ok: true, stats });
        return;
      }

      if (method === 'POST' && pathname === '/api/suppress-edge') {
        const body = await readJsonBody(req);
        const caseId = String(body.caseId ?? '');
        const edgeId = String(body.edgeId ?? '');
        if (!caseId || !edgeId) {
          sendJson(res, 400, { error: 'caseId와 edgeId가 필요합니다.' });
          return;
        }
        const stats = await service.suppressEdge(caseId, edgeId);
        sendJson(res, 200, { ok: true, stats });
        return;
      }

      if (method === 'POST' && pathname === '/api/brief') {
        const body = await readJsonBody(req);
        const caseId = String(body.caseId ?? '');
        const rawMode = String(body.mode ?? 'negotiation');
        const mode: BriefMode = (rawMode === 'committee' ? 'op_committee' : rawMode) as BriefMode;
        const redactPii = body.redactPii !== false;
        const save = body.save === true;
        const slug = caseId.replace(/^case:/, '').replace(/[^\w가-힣-]/g, '_');
        const outPath = save
          ? path.join(projectRoot, 'reports', 'decision', `${slug}_${mode}_${new Date().toISOString().slice(0, 10)}.md`)
          : undefined;
        const brief = await service.generateBrief({
          caseId,
          agendaId: body.agendaId ? String(body.agendaId) : undefined,
          mode,
          redactPii,
          outPath,
        });
        sendJson(res, 200, brief);
        return;
      }

      sendJson(res, 404, { error: `경로를 찾을 수 없습니다: ${method} ${pathname}` });
    } catch (err) {
      sendJson(res, 500, {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });
}

export async function startDecisionWorkbenchServer(options: {
  service: DecisionService;
  projectRoot: string;
  port?: number;
}): Promise<{ url: string; server: http.Server }> {
  const port = options.port ?? 8790;
  const server = createDecisionHttpServer({
    service: options.service,
    projectRoot: options.projectRoot,
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  return { url: `http://127.0.0.1:${actualPort}`, server };
}
