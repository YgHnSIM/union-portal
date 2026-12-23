/**
 * Signed chunked push adapter from local decision.db + work-md vault
 * to the private Cloudflare Pages + D1 decision workbench (apps/decision).
 * Depends strictly on abstract ports (no sqlite/drizzle/libsql imports).
 */
import { redactDecisionText, type OpCommitteeQuorumInfo } from '../domain/decision-engine.js';
import type { KgChunk, KgNode, VaultDocRecord } from '../domain/decision-ontology.js';
import { signTimestampedSyncPayload } from '../domain/sync-auth.js';
import type { DirectoryBundle } from '../domain/types.js';
import type {
  DecisionRepositories,
  KgSyncRunStats,
  WorkMdVault,
} from '../storage/decision-repositories.js';

export interface CloudPushResult {
  target: string;
  dryRun: boolean;
  redacted: boolean;
  nodesCount: number;
  edgesCount: number;
  chunksCount: number;
  docsCount: number;
  requestsSent: number;
  opCommitteeQuorum: OpCommitteeQuorumInfo | null;
}

export async function signDecisionSyncPayload(
  secret: string,
  timestampMs: string,
  rawBody: string,
): Promise<string> {
  return signTimestampedSyncPayload(secret, timestampMs, rawBody);
}

function splitByCount<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

function splitByCountAndBytes<T>(
  items: T[],
  maxCount: number,
  maxBytes: number,
): T[][] {
  const batches: T[][] = [];
  let cur: T[] = [];
  let curBytes = 2; // []
  for (const item of items) {
    const itemBytes = Buffer.byteLength(JSON.stringify(item), 'utf8') + 1;
    if (cur.length > 0 && (cur.length >= maxCount || curBytes + itemBytes > maxBytes)) {
      batches.push(cur);
      cur = [];
      curBytes = 2;
    }
    cur.push(item);
    curBytes += itemBytes;
  }
  if (cur.length > 0) batches.push(cur);
  return batches;
}

export async function pushDecisionToCloud(options: {
  decisionRepos: DecisionRepositories;
  mdVault: WorkMdVault;
  opCommitteeQuorum: OpCommitteeQuorumInfo | null;
  baseUrl: string;
  secret: string;
  redactPii?: boolean;
  directoryBundle?: Partial<DirectoryBundle> | null;
  dryRun?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<CloudPushResult> {
  const cleanBase = options.baseUrl.trim().replace(/\/+$/, '');
  const secret = options.secret.trim();
  const dryRun = Boolean(options.dryRun);
  const redactPii = Boolean(options.redactPii);
  const fetchImpl = options.fetchImpl ?? fetch;

  if (!dryRun) {
    if (!cleanBase) throw new Error('DECISION_CLOUD_URL(--url) 값이 필요합니다.');
    if (!secret) throw new Error('DECISION_SYNC_SECRET 환경변수(--secret)가 필요합니다.');
  }

  const [rawNodes, edges, rawChunks, rawDocs, latestStats] = await Promise.all([
    options.decisionRepos.listNodes(),
    options.decisionRepos.listEdges(),
    options.decisionRepos.listChunks(),
    options.mdVault.listDocs(),
    options.decisionRepos.getLatestSyncRun(),
  ]);

  const scrub = (text: string): string =>
    redactPii ? redactDecisionText(text, options.directoryBundle) : text;

  const nodes: KgNode[] = redactPii
    ? rawNodes.map((n) => ({ ...n, label: scrub(n.label), summary: scrub(n.summary) }))
    : rawNodes;

  const chunks: KgChunk[] = redactPii
    ? rawChunks.map((c) => ({ ...c, headingPath: scrub(c.headingPath), content: scrub(c.content) }))
    : rawChunks;

  const docs: VaultDocRecord[] = redactPii
    ? rawDocs.map((d) => ({
        ...d,
        frontmatter: {
          ...d.frontmatter,
          title: scrub(d.frontmatter.title),
          summary: scrub(d.frontmatter.summary),
        },
        body: scrub(d.body),
      }))
    : rawDocs;

  const nodeBatches = splitByCount(nodes, 100);
  const edgeBatches = splitByCount(edges, 150);
  const chunkBatches = splitByCountAndBytes(chunks, 40, 250 * 1024);
  const docBatches = splitByCountAndBytes(docs, 10, 250 * 1024);

  const stats: KgSyncRunStats = latestStats ?? {
    syncedAt: new Date().toISOString(),
    docsCount: docs.length,
    casesCount: nodes.filter((n) => n.kind === 'case').length,
    nodesCount: nodes.length,
    edgesCount: edges.length,
    chunksCount: chunks.length,
    portalLinked: 0,
    financeLinked: 0,
  };

  if (dryRun) {
    return {
      target: `dry-run:${cleanBase || 'unconfigured'}`,
      dryRun: true,
      redacted: redactPii,
      nodesCount: nodes.length,
      edgesCount: edges.length,
      chunksCount: chunks.length,
      docsCount: docs.length,
      requestsSent: 2 + nodeBatches.length + edgeBatches.length + chunkBatches.length + docBatches.length,
      opCommitteeQuorum: options.opCommitteeQuorum,
    };
  }

  let requestsSent = 0;
  const postSigned = async (endpoint: string, payload: unknown): Promise<Record<string, unknown>> => {
    const rawBody = JSON.stringify(payload);
    const timestampMs = String(Date.now());
    const signature = await signDecisionSyncPayload(secret, timestampMs, rawBody);
    const res = await fetchImpl(`${cleanBase}${endpoint}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Decision-Sync-Timestamp': timestampMs,
        'X-Decision-Sync-Signature': signature,
      },
      body: rawBody,
    });
    requestsSent += 1;
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      throw new Error(
        `클라우드 동기화 실패 (${endpoint} HTTP ${res.status}): ${String(data.error ?? '알 수 없는 오류')}`,
      );
    }
    return data;
  };

  await postSigned('/api/sync/begin', {});
  for (const batch of nodeBatches) {
    await postSigned('/api/sync/nodes', { nodes: batch });
  }
  for (const batch of edgeBatches) {
    await postSigned('/api/sync/edges', { edges: batch });
  }
  for (const batch of chunkBatches) {
    await postSigned('/api/sync/chunks', { chunks: batch });
  }
  for (const batch of docBatches) {
    await postSigned('/api/sync/docs', { docs: batch });
  }
  await postSigned('/api/sync/commit', {
    stats,
    opCommitteeQuorum: options.opCommitteeQuorum,
  });

  return {
    target: cleanBase,
    dryRun: false,
    redacted: redactPii,
    nodesCount: nodes.length,
    edgesCount: edges.length,
    chunksCount: chunks.length,
    docsCount: docs.length,
    requestsSent,
    opCommitteeQuorum: options.opCommitteeQuorum,
  };
}
