/**
 * Stage 2 Application Service:
 * Build the fast derived SQLite + FTS5 Knowledge Graph (decision.db) solely from
 * work-md vault + read-only _source/ ContentSource + optional read-only UnionRepositories.
 * Depends strictly on abstract ports (ADR-0001 / ADR-0005 / ADR-0010).
 */
import {
  extractGraphFromVaultDocs,
  type UnionReadOnlySnapshot,
} from '../domain/decision-projector.js';
import type { ContentSource } from '../storage/content-source.js';
import type {
  DecisionRepositories,
  KgSyncRunStats,
  WorkMdVault,
} from '../storage/decision-repositories.js';
import type { UnionRepositories } from '../storage/repositories.js';

export type ReadOnlyUnionPorts = Pick<
  UnionRepositories,
  'units' | 'organs' | 'ledger' | 'links'
> & {
  people?: Pick<UnionRepositories['people'], 'getDirectoryBundle'>;
};

export async function syncDecisionGraph(options: {
  projectRoot?: string;
  mdVault: WorkMdVault;
  decisionRepos: DecisionRepositories;
  contentSource: ContentSource;
  unionRepos?: ReadOnlyUnionPorts | null;
  nowIso?: string;
}): Promise<KgSyncRunStats> {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const [cases, docs] = await Promise.all([
    options.mdVault.listCases(),
    options.mdVault.listDocs(),
  ]);

  let contentGraph;
  try {
    contentGraph = options.contentSource.load();
  } catch {
    contentGraph = undefined;
  }

  let bylawsMarkdown: string | undefined;
  try {
    bylawsMarkdown = options.contentSource.loadBylawsSuite().bylawsRaw ?? undefined;
  } catch {
    bylawsMarkdown = undefined;
  }

  let unionSnapshot: UnionReadOnlySnapshot | undefined;
  if (options.unionRepos) {
    const [units, organs, organMemberships, ledgerEntries, documentLinks] =
      await Promise.all([
        options.unionRepos.units.listAll(),
        options.unionRepos.organs.listOrgans(),
        options.unionRepos.organs.listMemberships(),
        options.unionRepos.ledger.listEntries(),
        options.unionRepos.links.listAll(),
      ]);
    unionSnapshot = {
      units,
      organs,
      organMemberships,
      ledgerEntries,
      documentLinks,
    };
  }

  const graph = extractGraphFromVaultDocs({
    cases,
    docs,
    contentGraph,
    bylawsMarkdown,
    unionSnapshot,
    nowIso,
  });

  const portalLinked = graph.edges.filter((e) => e.predicate === 'LINKED_PORTAL_DOC').length;
  const financeLinked = graph.edges.filter((e) => e.predicate === 'FUNDED_BY_TX').length;

  const stats: KgSyncRunStats = {
    syncedAt: nowIso,
    docsCount: docs.length,
    casesCount: cases.length,
    nodesCount: graph.nodes.length,
    edgesCount: graph.edges.length,
    chunksCount: graph.chunks.length,
    portalLinked,
    financeLinked,
    undatedDocsCount: graph.auditSummary.undatedDocsCount,
    archiveEdgesCount: graph.auditSummary.archiveEdgesCount,
    conflictsCount: graph.auditSummary.conflictsCount,
  };

  await options.decisionRepos.replaceGraph({
    nodes: graph.nodes,
    edges: graph.edges,
    chunks: graph.chunks,
    stats,
  });

  return stats;
}
