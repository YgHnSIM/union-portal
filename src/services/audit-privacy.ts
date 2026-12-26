import path from 'node:path';
import { validateLedgerRecords } from '../domain/accounting.js';
import {
  computePrivacyHashes,
  createPrivacyVerifier,
  policyForDocument,
  verifyPublicProjectionTexts,
  type PrivacyFinding,
  type PrivacyVerifierMaterial,
} from '../domain/privacy.js';
import { publicLedgerToEntries } from '../domain/public-projection.js';
import {
  FileSystemContentSource,
  type ContentSource,
} from '../storage/content-source.js';
import { readConfiguredPrivacySalt } from '../storage/privacy-salt.js';
import type { UnionRepositories } from '../storage/repositories.js';

export interface DocumentAuditSummary {
  docId: string;
  file: string;
  category: string;
  visibility: string;
  findings: PrivacyFinding[];
}

export interface PrivacyAuditReport {
  publicFilesScanned: number;
  publicLedgerErrors: string[];
  publicPrivacyErrors: string[];
  documentsAudited: number;
  documentFindings: DocumentAuditSummary[];
}

export async function runPrivacyAudit(options: {
  projectRoot: string;
  repos: UnionRepositories;
  contentSource?: ContentSource;
}): Promise<PrivacyAuditReport> {
  const { projectRoot, repos } = options;
  const contentSource =
    options.contentSource ?? new FileSystemContentSource(projectRoot);
  const [accounts, bundle] = await Promise.all([
    repos.accounts.listAll(),
    repos.people.getDirectoryBundle(),
  ]);

  const salt = readConfiguredPrivacySalt(projectRoot);
  const projection = contentSource.loadPublicProjection();
  if (!projection.privacyHashes) {
    throw new Error('해시 인덱스 파일이 없습니다: data/public/privacy_hashes.json');
  }
  if (!projection.ledger) {
    throw new Error('공개 원장 파일이 없습니다: data/public/ledger_public.json');
  }
  const hashIndex = projection.privacyHashes;
  const officialsJson = projection.officials ?? undefined;

  const verifier: PrivacyVerifierMaterial = {
    bundle,
    officialsJson,
    hashIndex: salt ? hashIndex : undefined,
    salt: salt ?? undefined,
  };
  const publicVerifier = createPrivacyVerifier(verifier);

  // 1. Validate public ledger JSON math & COA
  const publicLedgerErrors: string[] = [];
  const pubEntries = publicLedgerToEntries(projection.ledger);
  const mathRes = validateLedgerRecords(pubEntries, accounts);
  publicLedgerErrors.push(...mathRes.errors);

  // 2. Scan data/public/* (excluding privacy_hashes.json) via unified verifyContentPrivacy
  const publicPrivacyErrors: string[] = [];
  if (!salt) {
    publicPrivacyErrors.push(
      'PRIVACY_HMAC_SALT가 설정되지 않아 해시 대조 검사를 수행할 수 없습니다 (.env 또는 환경변수 확인).',
    );
  } else {
    const expectedHashes = computePrivacyHashes(bundle, salt);
    const actualHashSet = new Set(hashIndex.hashes);
    const missingHashes = expectedHashes.hashes.filter((h) => !actualHashSet.has(h));
    if (missingHashes.length > 0) {
      publicPrivacyErrors.push(
        `privacy_hashes.json: 로컬 정본 대비 누락된 해시 ${missingHashes.length}건 (export:public 재실행 또는 PRIVACY_HMAC_SALT 일치 확인 필요)`,
      );
    }
  }

  const publicProjectionFiles: Array<{
    label: string;
    content: string;
    kind: 'officials' | 'zero_pii';
  }> = [];
  for (const { fname, text, kind } of [
    { fname: 'ledger_public.json', text: projection.ledgerRaw, kind: 'zero_pii' as const },
    { fname: 'org_summary.json', text: projection.orgSummaryRaw, kind: 'zero_pii' as const },
    { fname: 'public_officials.json', text: projection.officialsRaw, kind: 'officials' as const },
    { fname: 'document_ledger_links.json', text: projection.linksRaw, kind: 'zero_pii' as const },
  ]) {
    if (text === null) continue;
    publicProjectionFiles.push({ label: fname, content: text, kind });
  }
  const publicFilesScanned = publicProjectionFiles.length;
  publicPrivacyErrors.push(
    ...verifyPublicProjectionTexts(publicVerifier, publicProjectionFiles, officialsJson),
  );

  // 3. Audit all _source documents under tiered privacy policy (ADR-0003)
  const graph = contentSource.load();
  const documentFindings: DocumentAuditSummary[] = [];
  let documentsAudited = 0;
  const bundleOnlyVerifier = createPrivacyVerifier({ bundle });

  for (const doc of graph.documents) {
    if (doc.workflow.visibility === 'internal_only') continue;
    documentsAudited += 1;

    const policy = policyForDocument(doc);
    const combinedFindings: PrivacyFinding[] = [];

    // Audit title & summary metadata for non-internal documents
    const metaFindings = bundleOnlyVerifier
      .verify({ format: 'text', content: `${doc.title}\n${doc.summary}`, policy })
      .map((f) => ({ ...f, line: 0, section: 'metadata' }));
    combinedFindings.push(...metaFindings);

    const docSrc = contentSource.readDocumentSource(doc.id, graph);
    if (docSrc) {
      const bodyFindings = bundleOnlyVerifier.verify({
        format: docSrc.format,
        content: docSrc.content,
        policy,
      });
      combinedFindings.push(...bodyFindings);
    }

    if (combinedFindings.length > 0) {
      documentFindings.push({
        docId: doc.id,
        file: docSrc ? docSrc.relLabel : '_source/catalog.json',
        category: doc.category,
        visibility: doc.workflow.visibility,
        findings: combinedFindings,
      });
    }
  }

  // 3b. Audit study guide sources (_source/study/*) via ContentSource
  const studyGuides = contentSource.loadStudyGuides(graph);
  for (const guide of studyGuides) {
    const parentDoc = graph.documentsById.get(guide.manifest.parentKnowledgeId);
    if (parentDoc?.workflow.visibility === 'internal_only') continue;
    documentsAudited += 1;

    const policy = {
      mode: 'tiered_public_activity' as const,
      refDate: parentDoc?.dates.eventOn ?? parentDoc?.dates.publishedOn ?? null,
      allowHistoricalOfficials: false,
    };

    const metaChunks: string[] = [
      guide.manifest.toolbarBrand,
      guide.manifest.eyebrow,
      guide.manifest.title,
      guide.manifest.subtitle,
      ...guide.manifest.metaItems,
      guide.manifest.glossarySection.title,
      guide.manifest.glossarySection.intro,
      guide.manifest.glossarySection.tocLabel,
      ...Object.values(guide.manifest.glossary).flatMap((g) => [
        g.term,
        g.hanja ?? '',
        g.short,
        g.detail ?? '',
      ]),
    ];
    if (guide.manifest.referenceIndex) {
      metaChunks.push(
        guide.manifest.referenceIndex.badge,
        guide.manifest.referenceIndex.title,
        ...guide.manifest.referenceIndex.groups.flatMap((grp) => [
          grp.heading,
          ...grp.items,
        ]),
      );
    }

    const metaFindings = bundleOnlyVerifier
      .verify({ format: 'text', content: metaChunks.join('\n'), policy })
      .map((f) => ({ ...f, line: 0, section: 'study-manifest' }));
    const bodyFindings = bundleOnlyVerifier.verify({
      format: 'html',
      content: guide.bodyHtml,
      policy,
    });
    const combinedFindings = [...metaFindings, ...bodyFindings];

    if (combinedFindings.length > 0) {
      documentFindings.push({
        docId: `study:${guide.manifest.slug}`,
        file: path.relative(projectRoot, guide.bodyPath).replace(/\\/g, '/'),
        category: 'knowledge',
        visibility: parentDoc?.workflow.visibility ?? 'public',
        findings: combinedFindings,
      });
    }
  }

  // 4. Audit union bylaws & revision sources strictly (zero PII allowed)
  const bylawsSuite = contentSource.loadBylawsSuite();
  const unionZeroPiiItems: Array<{
    rel: string;
    docId: string;
    visibility: string;
    format: 'markdown' | 'text';
    rawText: string | null;
  }> = [
    {
      rel: '_source/union/bylaws.md',
      docId: 'union:bylaws',
      visibility: 'public',
      format: 'markdown',
      rawText: bylawsSuite.bylawsRaw,
    },
    {
      rel: '_source/union/bylaws-law.json',
      docId: 'union:bylaws-law',
      visibility: 'unlisted',
      format: 'text',
      rawText: bylawsSuite.bylawsLawRaw,
    },
    {
      rel: '_source/union/bylaws-revision.json',
      docId: 'union:bylaws-revision',
      visibility: 'unlisted',
      format: 'text',
      rawText: bylawsSuite.bylawsRevisionRaw,
    },
  ];
  for (const item of unionZeroPiiItems) {
    if (item.rawText === null) continue;
    documentsAudited += 1;
    const findings = bundleOnlyVerifier.verify({
      format: item.format,
      content: item.rawText,
      policy: { mode: 'zero_pii' },
    });
    if (findings.length > 0) {
      documentFindings.push({
        docId: item.docId,
        file: item.rel,
        category: 'union',
        visibility: item.visibility,
        findings,
      });
    }
  }

  // 5. Audit standalone precedent HTML pages (_source/precedents/*.html) strictly (zero PII allowed)
  const precedents = contentSource.loadStandalonePrecedents();
  for (const item of precedents) {
    documentsAudited += 1;
    const findings = bundleOnlyVerifier.verify({
      format: 'html',
      content: item.html,
      policy: { mode: 'zero_pii' },
    });
    if (findings.length > 0) {
      documentFindings.push({
        docId: `precedent:${item.slug}`,
        file: item.relPath,
        category: 'precedent',
        visibility: 'unlisted',
        findings,
      });
    }
  }

  return {
    publicFilesScanned,
    publicLedgerErrors,
    publicPrivacyErrors,
    documentsAudited,
    documentFindings,
  };
}
