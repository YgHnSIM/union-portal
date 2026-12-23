/**
 * Signed one-way incremental push adapter (v2) from local decision.db + work-md vault
 * to the Read-Only private Cloudflare Pages + D1 decision workbench (apps/decision).
 * Uses sync_token full upsert for nodes/edges and post-redaction content_sha256
 * doc-level replacement for docs/chunks/FTS5.
 * Depends strictly on abstract ports (no sqlite/drizzle/libsql imports).
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  redactDecisionText,
  redactKgNode,
  redactVaultDoc,
  type OpCommitteeQuorumInfo,
} from '../domain/decision-engine.js';
import type { KgChunk, KgEdge, KgNode, VaultDocRecord } from '../domain/decision-ontology.js';
import {
  sha256Hex,
  signTimestampedHttpSyncRequest,
  signTimestampedSyncPayload,
} from '../domain/sync-auth.js';
import type { DirectoryBundle } from '../domain/types.js';
import type {
  DecisionRepositories,
  KgSyncRunStats,
  WorkMdVault,
} from '../storage/decision-repositories.js';
import { DECISION_KG_SCHEMA_VERSION } from '../storage/decision-sql.js';

const MAX_SINGLE_ITEM_BYTES = 900 * 1024;
const DEFAULT_BATCH_MAX_BYTES = 250 * 1024;
const MAX_RETRY_COUNT = 2;

export interface CloudPushResult {
  target: string;
  dryRun: boolean;
  redacted: boolean;
  syncToken: string;
  nodesCount: number;
  edgesCount: number;
  chunksCount: number;
  docsCount: number;
  changedDocsCount: number;
  skippedUnchangedDocsCount: number;
  deletedDocsCount: number;
  changedChunksCount: number;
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

export async function signDecisionHttpSyncRequest(
  secret: string,
  timestampMs: string,
  method: string,
  pathname: string,
  rawBody: string,
): Promise<string> {
  return signTimestampedHttpSyncRequest(secret, timestampMs, method, pathname, rawBody);
}

function assertSingleItemSize(label: string, items: ReadonlyArray<unknown>): void {
  for (let i = 0; i < items.length; i += 1) {
    const bytes = Buffer.byteLength(JSON.stringify(items[i]), 'utf8');
    if (bytes > MAX_SINGLE_ITEM_BYTES) {
      throw new Error(
        `클라우드 동기화 단건 크기 초과(${label}[${i}]): ${bytes} bytes > ${MAX_SINGLE_ITEM_BYTES} bytes`,
      );
    }
  }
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
  projectRoot?: string;
  syncToken?: string;
  redactPii?: boolean;
  directoryBundle?: Partial<DirectoryBundle> | null;
  dryRun?: boolean;
  retryDelayMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<CloudPushResult> {
  const cleanBase = options.baseUrl.trim().replace(/\/+$/, '');
  const secret = options.secret.trim();
  const dryRun = Boolean(options.dryRun);
  const redactPii = Boolean(options.redactPii);
  const fetchImpl = options.fetchImpl ?? fetch;
  const syncToken = options.syncToken?.trim() || crypto.randomUUID();
  const baseRetryDelayMs = options.retryDelayMs ?? 300;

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

  // Redact BEFORE computing content_sha256 so hashes always match transmitted payloads
  const nodes: KgNode[] = redactPii
    ? rawNodes.map((n) => redactKgNode(n, options.directoryBundle))
    : rawNodes;

  const chunks: KgChunk[] = redactPii
    ? rawChunks.map((c) => ({
        ...c,
        headingPath: scrub(c.headingPath),
        content: scrub(c.content),
      }))
    : rawChunks;

  const docs: VaultDocRecord[] = redactPii
    ? rawDocs.map((d) => redactVaultDoc(d, options.directoryBundle))
    : rawDocs;

  const chunksByDoc = new Map<string, KgChunk[]>();
  for (const c of chunks) {
    const list = chunksByDoc.get(c.docNodeId) ?? [];
    list.push(c);
    chunksByDoc.set(c.docNodeId, list);
  }

  const docEntries: Array<{ doc: VaultDocRecord; contentSha256: string }> = [];
  for (const doc of docs) {
    const docChunks = chunksByDoc.get(doc.frontmatter.id) ?? [];
    const contentSha256 = await sha256Hex(JSON.stringify({ doc, chunks: docChunks }));
    docEntries.push({ doc, contentSha256 });
  }

  assertSingleItemSize('nodes', nodes);
  assertSingleItemSize('edges', edges);
  assertSingleItemSize('docs', docEntries);
  assertSingleItemSize('chunks', chunks);

  const stats: KgSyncRunStats = {
    syncedAt: latestStats?.syncedAt ?? new Date().toISOString(),
    docsCount: latestStats?.docsCount ?? docs.length,
    casesCount: latestStats?.casesCount ?? nodes.filter((n) => n.kind === 'case').length,
    nodesCount: latestStats?.nodesCount ?? nodes.length,
    edgesCount: latestStats?.edgesCount ?? edges.length,
    chunksCount: latestStats?.chunksCount ?? chunks.length,
    portalLinked: latestStats?.portalLinked ?? 0,
    financeLinked: latestStats?.financeLinked ?? 0,
    undatedDocsCount: latestStats?.undatedDocsCount ?? 0,
    archiveEdgesCount: latestStats?.archiveEdgesCount ?? 0,
    conflictsCount: latestStats?.conflictsCount ?? 0,
  };

  if (dryRun) {
    const nodeBatches = splitByCountAndBytes(nodes, 100, DEFAULT_BATCH_MAX_BYTES);
    const edgeBatches = splitByCountAndBytes(edges, 150, DEFAULT_BATCH_MAX_BYTES);
    const docBatches = splitByCountAndBytes(docEntries, 10, DEFAULT_BATCH_MAX_BYTES);
    const chunkBatches = splitByCountAndBytes(chunks, 40, DEFAULT_BATCH_MAX_BYTES);
    return {
      target: `dry-run:${cleanBase || 'unconfigured'}`,
      dryRun: true,
      redacted: redactPii,
      syncToken,
      nodesCount: nodes.length,
      edgesCount: edges.length,
      chunksCount: chunks.length,
      docsCount: docs.length,
      changedDocsCount: docEntries.length,
      skippedUnchangedDocsCount: 0,
      deletedDocsCount: 0,
      changedChunksCount: chunks.length,
      requestsSent:
        2 + nodeBatches.length + edgeBatches.length + docBatches.length + chunkBatches.length,
      opCommitteeQuorum: options.opCommitteeQuorum,
    };
  }

  let requestsSent = 0;
  const postSigned = async (endpoint: string, payload: unknown): Promise<Record<string, unknown>> => {
    const rawBody = JSON.stringify(payload);
    for (let attempt = 0; attempt <= MAX_RETRY_COUNT; attempt += 1) {
      const timestampMs = String(Date.now());
      const signature = await signDecisionHttpSyncRequest(
        secret,
        timestampMs,
        'POST',
        endpoint,
        rawBody,
      );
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
      if (res.ok) return data;

      if (res.status === 409) {
        throw new Error(
          `클라우드 D1 스키마 버전 불일치로 동기화를 중단했습니다 (${endpoint} HTTP 409): ${String(data.error ?? '0002 마이그레이션 선적용 필요')}`,
        );
      }
      if (res.status >= 500 && attempt < MAX_RETRY_COUNT) {
        const delayMs = baseRetryDelayMs * 2 ** attempt;
        await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
        continue;
      }
      throw new Error(
        `클라우드 동기화 실패 (${endpoint} HTTP ${res.status}): ${String(data.error ?? '알 수 없는 오류')}`,
      );
    }
    throw new Error(`클라우드 동기화 재시도 한도 초과 (${endpoint})`);
  };

  // 1. Handshake (schemaVersion: 2 check + existingDocHashes + prevRedactedMode)
  const beginRes = await postSigned('/api/sync/begin', {
    schemaVersion: DECISION_KG_SCHEMA_VERSION,
    syncToken,
    redactedMode: redactPii,
  });

  const existingDocHashes =
    beginRes.existingDocHashes && typeof beginRes.existingDocHashes === 'object'
      ? (beginRes.existingDocHashes as Record<string, string>)
      : {};
  const prevRedactedMode =
    typeof beginRes.prevRedactedMode === 'boolean' ? beginRes.prevRedactedMode : null;
  const forceAllDocs = prevRedactedMode !== null && prevRedactedMode !== redactPii;

  const changedDocEntries = docEntries.filter(
    (entry) => forceAllDocs || existingDocHashes[entry.doc.frontmatter.id] !== entry.contentSha256,
  );
  const skippedUnchangedDocsCount = docEntries.length - changedDocEntries.length;
  const changedDocIdSet = new Set(changedDocEntries.map((e) => e.doc.frontmatter.id));
  const changedChunks = chunks.filter((c) => changedDocIdSet.has(c.docNodeId));

  const currentDocIdSet = new Set(docs.map((d) => d.frontmatter.id));
  const deletedDocIds = Object.keys(existingDocHashes).filter((id) => !currentDocIdSet.has(id));

  const docBatches = splitByCountAndBytes(changedDocEntries, 10, DEFAULT_BATCH_MAX_BYTES);
  const chunkBatches = splitByCountAndBytes(changedChunks, 40, DEFAULT_BATCH_MAX_BYTES);
  const nodeBatches = splitByCountAndBytes(nodes, 100, DEFAULT_BATCH_MAX_BYTES);
  const edgeBatches = splitByCountAndBytes(edges, 150, DEFAULT_BATCH_MAX_BYTES);

  // 2. Changed docs FIRST (deletes old chunks/FTS per doc), then chunks SECOND (insert-only)
  for (const batch of docBatches) {
    await postSigned('/api/sync/docs', { docs: batch });
  }
  for (const batch of chunkBatches) {
    await postSigned('/api/sync/chunks', { chunks: batch });
  }

  // 3. Full upsert for nodes & edges stamped with syncToken
  for (const batch of nodeBatches) {
    await postSigned('/api/sync/nodes', { syncToken, nodes: batch });
  }
  for (const batch of edgeBatches) {
    await postSigned('/api/sync/edges', { syncToken, edges: batch });
  }

  // 4. Atomic commit cleanup (sync_token sweep + deletedDocIds + stats + cloud_meta)
  await postSigned('/api/sync/commit', {
    syncToken,
    deletedDocIds,
    stats,
    opCommitteeQuorum: options.opCommitteeQuorum,
    redactedMode: redactPii,
  });

  // 5. Persist local push pointer for cross-process "클라우드 미반영 변경 있음" badge
  if (options.projectRoot) {
    const pushStatePath = path.join(options.projectRoot, 'data', 'local', 'cloud-push-state.json');
    await fs.mkdir(path.dirname(pushStatePath), { recursive: true });
    await fs.writeFile(
      pushStatePath,
      JSON.stringify(
        { lastPushedAt: stats.syncedAt, lastPushedSyncRunId: syncToken },
        null,
        2,
      ) + '\n',
      'utf8',
    );
  }

  return {
    target: cleanBase,
    dryRun: false,
    redacted: redactPii,
    syncToken,
    nodesCount: nodes.length,
    edgesCount: edges.length,
    chunksCount: chunks.length,
    docsCount: docs.length,
    changedDocsCount: changedDocEntries.length,
    skippedUnchangedDocsCount,
    deletedDocsCount: deletedDocIds.length,
    changedChunksCount: changedChunks.length,
    requestsSent,
    opCommitteeQuorum: options.opCommitteeQuorum,
  };
}
