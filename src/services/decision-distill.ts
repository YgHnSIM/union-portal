/**
 * Stage 1 Application Service:
 * Distill read-only Google Drive Work raw files into a clean metadata MD vault (work-md),
 * and audit the vault for unmapped/stale/invalid/stub entries.
 * Depends strictly on abstract ports (ADR-0001 / ADR-0005).
 */
import {
  buildDefaultCaseDossiers,
  buildDocMetadata,
  buildSha256DateIndex,
  inheritConfirmedDate,
  isIgnorableRawAsset,
  planDistillationGroups,
} from '../domain/decision-distill.js';
import {
  evaluateGraphSemanticAudit,
  type GraphSemanticAuditReport,
} from '../domain/decision-engine.js';
import {
  resolveAllCaseSpecs,
  validateCaseDossierFrontmatter,
  validateWorkDocFrontmatter,
  type CaseDossierRecord,
  type ExtractMethod,
  type IngestManifest,
  type IngestManifestEntry,
  type RawArtifactRef,
  type RawFileDescriptor,
  type VaultDocRecord,
} from '../domain/decision-ontology.js';
import {
  extractGraphFromVaultDocs,
  type UnionReadOnlySnapshot,
} from '../domain/decision-projector.js';
import type { ContentSource } from '../storage/content-source.js';
import type { WorkMdVault, WorkRawSource } from '../storage/decision-repositories.js';
import type { ReadOnlyUnionPorts } from './decision-sync.js';

export interface DistillResult {
  rawDir: string;
  mdDir: string;
  rawFilesScanned: number;
  groupsPlanned: number;
  casesSeeded: number;
  docsWritten: number;
  docsSkippedCurated: number;
  byMethod: Record<string, number>;
  needsReviewCount: number;
  inheritedConfirmedDates: number;
  ambiguousSha256Warnings: Array<{
    docId: string;
    sha256: string;
    candidateDocIds: string[];
  }>;
  renamedOrphanMdFiles: string[];
}

export interface VaultAuditReport {
  rawFileCount: number;
  vaultDocCount: number;
  caseCount: number;
  unmappedRawPaths: string[];
  staleRawPaths: string[];
  invalidDocs: Array<{ relPath: string; errors: string[] }>;
  invalidCases: Array<{ relPath: string; errors: string[] }>;
  needsReviewDocs: Array<{ docId: string; relPath: string; extractMethod: string }>;
  curatedDocsCount: number;
}

export interface FullDecisionAuditReport extends VaultAuditReport {
  semanticAudit: GraphSemanticAuditReport;
  danglingEdgesDropped: number;
  suppressedAuditCount: number;
  hasFatalViolations: boolean;
}

export async function distillWorkToMdVault(options: {
  rawSource: WorkRawSource;
  mdVault: WorkMdVault;
  force?: boolean;
  nowIso?: string;
}): Promise<DistillResult> {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const todayIso = nowIso.slice(0, 10);

  // 1. Seed default 5 substantive case dossiers if missing (never overwrite existing)
  let casesSeeded = 0;
  for (const dossier of buildDefaultCaseDossiers(todayIso)) {
    const created = await options.mdVault.writeCaseIfMissing(dossier);
    if (created) casesSeeded += 1;
  }

  // 2. Load all cases so custom dossiers drive folder axis & keyword inference
  const cases = await options.mdVault.listCases();
  const caseSpecs = resolveAllCaseSpecs(cases);

  // 3. Build single-SSOT confirmed date index from existing vault docs
  const existingDocs = await options.mdVault.listDocs();
  const dateIndex = buildSha256DateIndex(existingDocs);
  const existingByRelPath = new Map(existingDocs.map((d) => [d.relPath, d]));

  // 4. Scan raw Work files & plan deterministic 1-doc = 1-MD groups
  const rawFiles = await options.rawSource.listFiles();
  const groups = planDistillationGroups(rawFiles, cases);

  const byMethod: Record<string, number> = {};
  const manifestEntries: IngestManifestEntry[] = [];
  let docsWritten = 0;
  let docsSkippedCurated = 0;
  let needsReviewCount = 0;
  let inheritedConfirmedDates = 0;
  const ambiguousSha256Warnings: DistillResult['ambiguousSha256Warnings'] = [];
  const renamedOrphanSet = new Set<string>();

  for (const group of groups) {
    const primary = group.primaryTextFile;
    if (!primary) continue;

    // Fast skip before expensive PDF parsing if file is curated and force is false
    if (!options.force) {
      const existing = existingByRelPath.get(group.vaultRelPath);
      if (existing && existing.frontmatter.reviewStatus === 'curated') {
        docsSkippedCurated += 1;
        const m = existing.frontmatter.extractMethod;
        byMethod[m] = (byMethod[m] ?? 0) + 1;
        for (const f of [primary, ...group.otherFiles, ...group.companionAssets]) {
          manifestEntries.push({
            rawPath: f.relPath,
            sha256: f.sha256,
            sizeBytes: f.sizeBytes,
            mtimeIso: f.mtimeIso,
            ext: f.ext,
            canonicalDocId: existing.frontmatter.id,
            vaultDocPath: group.vaultRelPath,
            extractMethod: m,
            needsReview: false,
            reason: 'Preserved curated MD',
          });
        }
        continue;
      }
    }

    const extracted = await options.rawSource.extractContent(primary);
    const hasPairedOriginal = group.otherFiles.length > 0;
    const extractMethod: ExtractMethod =
      hasPairedOriginal && primary.ext === '.md'
        ? 'paired_md'
        : extracted.extractMethod;

    const rawArtifacts: RawArtifactRef[] = [
      {
        path: primary.relPath,
        ext: primary.ext,
        sha256: primary.sha256,
        sizeBytes: primary.sizeBytes,
        mtimeIso: primary.mtimeIso,
        ...(extracted.pages !== undefined ? { pages: extracted.pages } : {}),
        role: 'primary_text',
      },
      ...group.otherFiles.map(
        (f): RawArtifactRef => ({
          path: f.relPath,
          ext: f.ext,
          sha256: f.sha256,
          sizeBytes: f.sizeBytes,
          mtimeIso: f.mtimeIso,
          role: 'original',
        }),
      ),
      ...group.companionAssets.map(
        (f): RawArtifactRef => ({
          path: f.relPath,
          ext: f.ext,
          sha256: f.sha256,
          sizeBytes: f.sizeBytes,
          mtimeIso: f.mtimeIso,
          role: 'companion_asset',
        }),
      ),
    ];

    let frontmatter = buildDocMetadata({
      group,
      bodyText: extracted.text,
      extractMethod,
      rawArtifacts,
      nowIso,
      caseSpecs,
      rawMtimeIso: primary.mtimeIso,
    });

    const inherited = inheritConfirmedDate(frontmatter, dateIndex);
    if (inherited.kind === 'inherited') {
      const { dateCandidates: _dropCandidates, ...rest } = frontmatter;
      frontmatter = {
        ...rest,
        issuedOn: inherited.record.issuedOn,
        datePrecision: inherited.record.datePrecision,
        dateStatus: inherited.record.dateStatus,
      };
      inheritedConfirmedDates += 1;
      if (
        inherited.renamedFromRelPath &&
        inherited.renamedFromRelPath !== group.vaultRelPath
      ) {
        renamedOrphanSet.add(inherited.renamedFromRelPath);
      }
    } else if (inherited.kind === 'ambiguous_sha256') {
      ambiguousSha256Warnings.push({
        docId: frontmatter.id,
        sha256: inherited.sha256,
        candidateDocIds: inherited.candidateDocIds,
      });
    }

    const writeStatus = await options.mdVault.writeDoc(
      {
        relPath: group.vaultRelPath,
        frontmatter,
        body: extracted.text,
      },
      { force: options.force },
    );

    if (writeStatus === 'written') docsWritten += 1;
    else docsSkippedCurated += 1;

    byMethod[extractMethod] = (byMethod[extractMethod] ?? 0) + 1;
    if (extracted.needsReview && extractMethod !== 'paired_md') {
      needsReviewCount += 1;
    }

    for (const f of [primary, ...group.otherFiles, ...group.companionAssets]) {
      manifestEntries.push({
        rawPath: f.relPath,
        sha256: f.sha256,
        sizeBytes: f.sizeBytes,
        mtimeIso: f.mtimeIso,
        ext: f.ext,
        canonicalDocId: group.docId,
        vaultDocPath: group.vaultRelPath,
        extractMethod,
        needsReview: extracted.needsReview && f.relPath === primary.relPath && extractMethod !== 'paired_md',
        ...(extracted.reason ? { reason: extracted.reason } : {}),
      });
    }
  }

  const manifest: IngestManifest = {
    generatedAt: nowIso,
    rawFileCount: rawFiles.length,
    vaultDocCount: groups.length,
    entries: manifestEntries,
  };
  await options.mdVault.writeManifest(manifest);

  return {
    rawDir: options.rawSource.rootDir,
    mdDir: options.mdVault.rootDir,
    rawFilesScanned: rawFiles.length,
    groupsPlanned: groups.length,
    casesSeeded,
    docsWritten,
    docsSkippedCurated,
    byMethod,
    needsReviewCount,
    inheritedConfirmedDates,
    ambiguousSha256Warnings,
    renamedOrphanMdFiles: [...renamedOrphanSet].sort((a, b) => a.localeCompare(b, 'ko')),
  };
}

function buildStage1VaultReport(
  cases: ReadonlyArray<CaseDossierRecord>,
  docs: ReadonlyArray<VaultDocRecord>,
  rawFiles: ReadonlyArray<RawFileDescriptor> | null,
): { report: VaultAuditReport; renamedOrphanMdFiles: string[] } {
  const invalidCases = cases
    .map((c) => ({ relPath: c.relPath, ...validateCaseDossierFrontmatter(c.frontmatter) }))
    .filter((r) => !r.valid)
    .map((r) => ({ relPath: r.relPath, errors: r.errors }));

  const invalidDocs = docs
    .map((d) => ({ relPath: d.relPath, ...validateWorkDocFrontmatter(d.frontmatter) }))
    .filter((r) => !r.valid)
    .map((r) => ({ relPath: r.relPath, errors: r.errors }));

  const needsReviewDocs = docs
    .filter(
      (d) =>
        d.frontmatter.reviewStatus !== 'curated' &&
        (d.frontmatter.extractMethod === 'stub_needs_summary' ||
          d.frontmatter.extractMethod === 'google_shortcut' ||
          d.frontmatter.extractMethod === 'hwp_prvtext'),
    )
    .map((d) => ({
      docId: d.frontmatter.id,
      relPath: d.relPath,
      extractMethod: d.frontmatter.extractMethod,
    }));

  const curatedDocsCount = docs.filter((d) => d.frontmatter.reviewStatus === 'curated').length;

  let rawFileCount = 0;
  const unmappedRawPaths: string[] = [];
  const staleRawPaths: string[] = [];
  const renamedOrphanMdFiles: string[] = [];

  if (rawFiles) {
    const mappedByPath = new Map<string, string>();
    for (const d of docs) {
      for (const art of d.frontmatter.rawArtifacts ?? []) {
        mappedByPath.set(art.path, art.sha256);
      }
    }
    const meaningfulRaw = rawFiles.filter((f) => !isIgnorableRawAsset(f));
    const currentRawPathSet = new Set(rawFiles.map((f) => f.relPath));
    rawFileCount = meaningfulRaw.length;
    for (const rf of meaningfulRaw) {
      const recordedSha = mappedByPath.get(rf.relPath);
      if (!recordedSha) {
        unmappedRawPaths.push(rf.relPath);
      } else if (recordedSha !== rf.sha256) {
        staleRawPaths.push(rf.relPath);
      }
    }

    // Track primary/original sha256 values that still exist in current rawSource
    const liveShaToRelPaths = new Map<string, Set<string>>();
    for (const d of docs) {
      const primaryArts = (d.frontmatter.rawArtifacts ?? []).filter(
        (a) => a.role === 'primary_text' || a.role === 'original',
      );
      if (primaryArts.some((a) => currentRawPathSet.has(a.path))) {
        for (const a of primaryArts) {
          if (!a.sha256) continue;
          const set = liveShaToRelPaths.get(a.sha256) ?? new Set<string>();
          set.add(d.relPath);
          liveShaToRelPaths.set(a.sha256, set);
        }
      }
    }

    for (const d of docs) {
      const primaryArts = (d.frontmatter.rawArtifacts ?? []).filter(
        (a) => a.role === 'primary_text' || a.role === 'original',
      );
      if (primaryArts.length === 0) continue;
      if (primaryArts.some((a) => currentRawPathSet.has(a.path))) continue;
      const sharesLiveSha = primaryArts.some((a) => {
        if (!a.sha256) return false;
        const liveOwners = liveShaToRelPaths.get(a.sha256);
        return Boolean(liveOwners && [...liveOwners].some((p) => p !== d.relPath));
      });
      if (sharesLiveSha) {
        renamedOrphanMdFiles.push(d.relPath);
      }
    }
    renamedOrphanMdFiles.sort((a, b) => a.localeCompare(b, 'ko'));
  }

  return {
    report: {
      rawFileCount,
      vaultDocCount: docs.length,
      caseCount: cases.length,
      unmappedRawPaths,
      staleRawPaths,
      invalidDocs,
      invalidCases,
      needsReviewDocs,
      curatedDocsCount,
    },
    renamedOrphanMdFiles,
  };
}

export async function auditMdVault(options: {
  rawSource?: WorkRawSource;
  mdVault: WorkMdVault;
}): Promise<VaultAuditReport> {
  const [cases, docs, rawFiles] = await Promise.all([
    options.mdVault.listCases(),
    options.mdVault.listDocs(),
    options.rawSource ? options.rawSource.listFiles() : Promise.resolve(null),
  ]);
  return buildStage1VaultReport(cases, docs, rawFiles).report;
}

export async function auditDecisionVaultAndGraph(options: {
  rawSource?: WorkRawSource;
  mdVault: WorkMdVault;
  contentSource?: ContentSource;
  unionRepos?: ReadOnlyUnionPorts | null;
  nowIso?: string;
}): Promise<FullDecisionAuditReport> {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const [cases, docs, rawFiles] = await Promise.all([
    options.mdVault.listCases(),
    options.mdVault.listDocs(),
    options.rawSource ? options.rawSource.listFiles() : Promise.resolve(null),
  ]);
  const { report, renamedOrphanMdFiles } = buildStage1VaultReport(cases, docs, rawFiles);

  let contentGraph;
  if (options.contentSource) {
    try {
      contentGraph = options.contentSource.load();
    } catch {
      contentGraph = undefined;
    }
  }

  let bylawsMarkdown: string | undefined;
  if (options.contentSource) {
    try {
      bylawsMarkdown = options.contentSource.loadBylawsSuite().bylawsRaw ?? undefined;
    } catch {
      bylawsMarkdown = undefined;
    }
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

  const semanticAudit = evaluateGraphSemanticAudit({
    nodes: graph.nodes,
    edges: graph.edges,
    docs,
    cases,
    renamedOrphanMdFiles,
    staleSuppressedEdgeIds: graph.auditSummary.staleSuppressedEdgeIds,
  });

  return {
    ...report,
    semanticAudit,
    danglingEdgesDropped: graph.auditSummary.danglingEdgesDropped,
    suppressedAuditCount: graph.suppressedAudit.length,
    hasFatalViolations: semanticAudit.hasFatalViolations,
  };
}
