/**
 * Loopback-only HTTP server adapter for the local Decision Support Workbench (127.0.0.1:8790).
 * Enforces strict loopback Host guard, serves local-only /api/distill and /api/sync,
 * and delegates all 10 shared workspace routes to handleDecisionWorkbenchRequest (ADR-0010).
 */
import http from 'node:http';
import path from 'node:path';
import type { DecisionService } from '../services/decision-service.js';
import { renderDecisionWorkbenchHtml } from './ui.js';
import {
  decisionJsonResponse,
  handleDecisionWorkbenchRequest,
} from './workbench-router.js';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

function isAllowedHostHeader(hostHeader: string | undefined): boolean {
  if (!hostHeader) return true;
  const hostOnly = hostHeader.startsWith('[')
    ? hostHeader.slice(0, hostHeader.indexOf(']') + 1)
    : hostHeader.split(':')[0] ?? '';
  return LOOPBACK_HOSTS.has(hostOnly.toLowerCase());
}

async function readRawBody(req: http.IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

async function sendWebResponse(res: http.ServerResponse, webRes: Response): Promise<void> {
  const headers: Record<string, string> = {};
  webRes.headers.forEach((value, key) => {
    headers[key] = value;
  });
  res.writeHead(webRes.status, headers);
  res.end(Buffer.from(await webRes.arrayBuffer()));
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex, nofollow',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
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

      const method = (req.method || 'GET').toUpperCase();
      const fullUrl = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = fullUrl.pathname;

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
        const pushState = await service.getCloudPushState();
        sendJson(res, 200, {
          ok: true,
          scope: 'local-loopback-only',
          hasUnpushedChanges: pushState.hasUnpushedChanges,
          lastPushedAt: pushState.lastPushedAt,
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/distill') {
        const raw = (await readRawBody(req)).toString('utf8').trim();
        const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
        const resDistill = await service.distill({ force: body.force === true });
        sendJson(res, 200, resDistill);
        return;
      }

      if (method === 'POST' && pathname === '/api/sync') {
        const stats = await service.sync();
        sendJson(res, 200, stats);
        return;
      }

      const rawBody =
        method === 'GET' || method === 'HEAD' ? undefined : await readRawBody(req);
      const webHeaders = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (typeof v === 'string') webHeaders.set(k, v);
        else if (Array.isArray(v)) webHeaders.set(k, v.join(', '));
      }
      const webReq = new Request(fullUrl.toString(), {
        method,
        headers: webHeaders,
        body: rawBody && rawBody.length > 0 ? new Uint8Array(rawBody) : undefined,
      });

      const handled = await handleDecisionWorkbenchRequest(service.workbench, webReq, {
        mode: 'local',
        onBriefGenerated: async (brief, params) => {
          if (!params.save) return undefined;
          const slug = params.caseId.replace(/^case:/, '').replace(/[^\w가-힣-]/g, '_');
          const outPath = path.join(
            projectRoot,
            'reports',
            'decision',
            `${slug}_${params.mode}_${params.todayIso}.md`,
          );
          return service.saveBriefToDisk(brief, outPath);
        },
      });
      if (handled) {
        await sendWebResponse(res, handled);
        return;
      }

      await sendWebResponse(
        res,
        decisionJsonResponse({ error: `경로를 찾을 수 없습니다: ${method} ${pathname}` }, 404),
      );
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
