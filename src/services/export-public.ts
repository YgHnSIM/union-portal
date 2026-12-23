import fs from 'node:fs/promises';
import path from 'node:path';
import { buildPublicProjectionSnapshot } from '../domain/public-projection.js';
import { ensureLocalPrivacySalt } from '../storage/privacy-salt.js';
import type { UnionRepositories } from '../storage/repositories.js';

export { ensureLocalPrivacySalt };

export async function exportPublicProjection(options: {
  projectRoot: string;
  repos: UnionRepositories;
  outDir?: string;
}): Promise<{
  outDir: string;
  ledgerRecords: number;
  publicOfficials: number;
  documentLinks: number;
  privacyHashes: number;
}> {
  const { projectRoot, repos } = options;
  const outDir = path.resolve(
    options.outDir ?? path.join(projectRoot, 'data', 'public'),
  );
  await fs.mkdir(outDir, { recursive: true });

  const salt = await ensureLocalPrivacySalt(projectRoot);
  const [units, bundle, ledgerEntries, docLinks, syncMetaRow] = await Promise.all([
    repos.units.listAll(),
    repos.people.getDirectoryBundle(),
    repos.ledger.listEntries(),
    repos.links.listAll(),
    repos.syncMeta.get('ledger_sync'),
  ]);

  const syncMeta = syncMetaRow
    ? (JSON.parse(syncMetaRow.valueJson) as {
        syncedAt?: string;
        monthsRange?: [string, string];
      })
    : undefined;

  const snapshot = buildPublicProjectionSnapshot({
    units,
    bundle,
    ledgerEntries,
    docLinks,
    salt,
    syncMeta,
  });

  await Promise.all([
    fs.writeFile(
      path.join(outDir, 'ledger_public.json'),
      JSON.stringify(snapshot.ledger, null, 2) + '\n',
      'utf8',
    ),
    fs.writeFile(
      path.join(outDir, 'org_summary.json'),
      JSON.stringify(snapshot.orgSummary, null, 2) + '\n',
      'utf8',
    ),
    fs.writeFile(
      path.join(outDir, 'public_officials.json'),
      JSON.stringify(snapshot.officials, null, 2) + '\n',
      'utf8',
    ),
    fs.writeFile(
      path.join(outDir, 'document_ledger_links.json'),
      JSON.stringify(snapshot.documentLinks, null, 2) + '\n',
      'utf8',
    ),
    fs.writeFile(
      path.join(outDir, 'privacy_hashes.json'),
      JSON.stringify(snapshot.privacyHashes, null, 2) + '\n',
      'utf8',
    ),
  ]);

  return {
    outDir,
    ledgerRecords: snapshot.ledger.records.length,
    publicOfficials: snapshot.officials.officials.length,
    documentLinks: snapshot.documentLinks.links.length,
    privacyHashes: snapshot.privacyHashes.hashes.length,
  };
}
