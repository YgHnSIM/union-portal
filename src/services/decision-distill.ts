/**
 * Stage 1 Application Service:
 * Distill read-only Google Drive Work raw files into a clean metadata MD vault (work-md),
 * and audit the vault for unmapped/stale/invalid/stub entries.
 * Depends strictly on abstract ports (ADR-0001 / ADR-0005).
 */
import {
  buildDefaultCaseDossiers,
  buildDocMetadata,
  planDistillationGroups,
} from '../domain/decision-markdown.js';
import {
  validateCaseDossierFrontmatter,
  validateWorkDocFrontmatter,
  type ExtractMethod,
  type IngestManifest,
  type IngestManifestEntry,
  type RawArtifactRef,
} from '../domain/decision-ontology.js';
import type { WorkMdVault, WorkRawSource } from '../storage/decision-repositories.js';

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

  // 2. Scan raw Work files & plan deterministic 1-doc = 1-MD groups
  const rawFiles = await options.rawSource.listFiles();
  const groups = planDistillationGroups(rawFiles);

  const byMethod: Record<string, number> = {};
  const manifestEntries: IngestManifestEntry[] = [];
  let docsWritten = 0;
  let docsSkippedCurated = 0;
  let needsReviewCount = 0;

  for (const group of groups) {
    const primary = group.primaryTextFile;
    if (!primary) continue;

    // Fast skip before expensive PDF parsing if file is curated and force is false
    if (!options.force) {
      const existing = await options.mdVault.readDocByRelPath(group.vaultRelPath);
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

    const frontmatter = buildDocMetadata({
      group,
      bodyText: extracted.text,
      extractMethod,
      rawArtifacts,
      nowIso,
    });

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
  };
}

export async function auditMdVault(options: {
  rawSource?: WorkRawSource;
  mdVault: WorkMdVault;
}): Promise<VaultAuditReport> {
  const [cases, docs] = await Promise.all([
    options.mdVault.listCases(),
    options.mdVault.listDocs(),
  ]);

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

  if (options.rawSource) {
    const rawFiles = await options.rawSource.listFiles();
    const mappedByPath = new Map<string, string>();
    for (const d of docs) {
      for (const art of d.frontmatter.rawArtifacts ?? []) {
        mappedByPath.set(art.path, art.sha256);
      }
    }
    const meaningfulRaw = rawFiles.filter((f) => {
      const top = f.relPath.split('/')[0] ?? '';
      const base = f.relPath.split('/').pop() ?? '';
      if (!top || top.toLowerCase() === 'playground') return false;
      if (['desktop.ini', '.ds_store', 'thumbs.db'].includes(base.toLowerCase())) return false;
      return true;
    });
    rawFileCount = meaningfulRaw.length;
    for (const rf of meaningfulRaw) {
      const recordedSha = mappedByPath.get(rf.relPath);
      if (!recordedSha) {
        unmappedRawPaths.push(rf.relPath);
      } else if (recordedSha !== rf.sha256) {
        staleRawPaths.push(rf.relPath);
      }
    }
  }

  return {
    rawFileCount,
    vaultDocCount: docs.length,
    caseCount: cases.length,
    unmappedRawPaths,
    staleRawPaths,
    invalidDocs,
    invalidCases,
    needsReviewDocs,
    curatedDocsCount,
  };
}
