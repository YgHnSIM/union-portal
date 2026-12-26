import fs from 'node:fs';
import path from 'node:path';
import {
  type BranchSettlement,
  validateBranchSettlementSchema,
  validateBranchSettlements,
} from '../domain/branch-settlement.js';
import {
  type BylawsLawDocument,
  type BylawsRevisionDocument,
  type BylawsSuiteData,
  parseBylawsMarkdown,
} from '../domain/bylaws.js';
import {
  buildContentGraphFromSnapshot,
  type ContentGraph,
  ContentGraphValidationError,
  type ContentSchemaBundle,
} from '../domain/content-graph.js';
import {
  type StudyGuideSourceItem,
  validateStudyGuideEntry,
} from '../domain/study-guide.js';
import type { Account, Unit } from '../domain/types.js';

export interface DocumentSourcePayload {
  docId: string;
  content: string;
  format: 'html' | 'markdown';
  relLabel: string;
}

export interface StandalonePrecedentItem {
  slug: string;
  filename: string;
  route: string;
  relPath: string;
  html: string;
}

export interface ContentSource {
  validate(): { success: boolean; data?: ContentGraph; errors: string[] };
  load(): ContentGraph;
  validateBranchSettlements(
    units: Unit[],
    accounts: Account[],
  ): { success: boolean; data: BranchSettlement[]; errors: string[] };
  loadBranchSettlements(units: Unit[], accounts: Account[]): BranchSettlement[];
  validateStudyGuides(graph?: ContentGraph): {
    success: boolean;
    data: StudyGuideSourceItem[];
    errors: string[];
    warnings: string[];
  };
  loadStudyGuides(graph?: ContentGraph): StudyGuideSourceItem[];
  readDocumentSource(docId: string, graph?: ContentGraph): DocumentSourcePayload | null;
  loadBylawsSuite(): BylawsSuiteData;
  loadStandalonePrecedents(): StandalonePrecedentItem[];
}

function readText(filePath: string): string {
  return fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
}

function relativePosix(projectRoot: string, filePath: string): string {
  return path.relative(projectRoot, filePath).replace(/\\/g, '/');
}

function readDirectoryFiles(
  directory: string,
  predicate: (filePath: string, name: string) => boolean,
): string[] {
  if (!fs.existsSync(directory)) return [];
  const files: string[] = [];
  const visit = (cur: string): void => {
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      const target = path.join(cur, entry.name);
      if (entry.isDirectory()) visit(target);
      else if (entry.isFile() && predicate(target, entry.name)) files.push(target);
    }
  };
  visit(directory);
  return files;
}

function loadSchemaBundle(projectRoot: string): ContentSchemaBundle {
  const schemasDir = path.join(projectRoot, '_source', 'schemas');
  const readSchema = (name: string) =>
    JSON.parse(readText(path.join(schemasDir, name))) as Record<string, unknown>;

  return {
    documentSchema: readSchema('document.schema.json'),
    catalogSchema: readSchema('catalog.schema.json'),
    topicsSchema: readSchema('topics.schema.json'),
    sourcesSchema: readSchema('sources.schema.json'),
  };
}

export class FileSystemContentSource implements ContentSource {
  private readonly absRoot: string;

  constructor(projectRoot: string) {
    this.absRoot = path.resolve(projectRoot);
  }

  validate(): { success: boolean; data?: ContentGraph; errors: string[] } {
    let schemas: ContentSchemaBundle;
    try {
      schemas = loadSchemaBundle(this.absRoot);
    } catch (err) {
      return { success: false, errors: [(err as Error).message] };
    }

    const preErrors: string[] = [];
    const readJson = (filePath: string, label: string): unknown => {
      if (!fs.existsSync(filePath)) {
        preErrors.push(`${label}: file is missing`);
        return undefined;
      }
      try {
        return JSON.parse(readText(filePath));
      } catch (err) {
        preErrors.push(`${label}: invalid JSON (${(err as Error).message})`);
        return undefined;
      }
    };

    const topicsRaw = readJson(
      path.join(this.absRoot, '_source', 'topics.json'),
      '_source/topics.json',
    );
    const sourcesRaw = readJson(
      path.join(this.absRoot, '_source', 'sources.json'),
      '_source/sources.json',
    );
    const catalogRaw = readJson(
      path.join(this.absRoot, '_source', 'catalog.json'),
      '_source/catalog.json',
    );

    const momDir = path.join(this.absRoot, '_source', 'mom');
    const momPaths = readDirectoryFiles(
      momDir,
      (_p, name) => path.extname(name).toLowerCase() === '.md' && name !== 'README.md',
    ).sort((a, b) =>
      relativePosix(this.absRoot, a).localeCompare(relativePosix(this.absRoot, b), 'ko'),
    );

    const momFiles = momPaths.map((filePath) => ({
      filePath,
      label: relativePosix(this.absRoot, filePath),
      rawText: readText(filePath),
    }));

    return buildContentGraphFromSnapshot({
      projectRoot: this.absRoot,
      schemas,
      topicsRaw,
      sourcesRaw,
      catalogRaw,
      preErrors,
      momFiles,
      resolveManualSourcePath: (_doc, relPosixPath) =>
        path.join(this.absRoot, ...relPosixPath.split('/')),
      hasManualSourceFile: (_doc, relPosixPath) =>
        fs.existsSync(path.join(this.absRoot, ...relPosixPath.split('/'))),
      hasSocialImage: (socialImage) => {
        const imgAbs = path.join(this.absRoot, '_source', ...socialImage.split('/'));
        const legacyImgAbs = path.join(this.absRoot, ...socialImage.split('/'));
        return fs.existsSync(imgAbs) || fs.existsSync(legacyImgAbs);
      },
    });
  }

  load(): ContentGraph {
    const result = this.validate();
    if (!result.success || !result.data) {
      throw new ContentGraphValidationError(result.errors);
    }
    return result.data;
  }

  validateBranchSettlements(
    units: Unit[],
    accounts: Account[],
  ): { success: boolean; data: BranchSettlement[]; errors: string[] } {
    const dataPath = path.join(this.absRoot, '_source', 'accounting', 'branch-settlements.json');
    if (!fs.existsSync(dataPath)) {
      return { success: true, data: [], errors: [] };
    }
    const schemaPath = path.join(
      this.absRoot,
      '_source',
      'schemas',
      'branch-settlements.schema.json',
    );
    if (!fs.existsSync(schemaPath)) {
      return {
        success: false,
        data: [],
        errors: ['_source/schemas/branch-settlements.schema.json: file is missing'],
      };
    }

    let raw: unknown;
    let schema: Record<string, unknown>;
    try {
      raw = JSON.parse(readText(dataPath));
      schema = JSON.parse(readText(schemaPath)) as Record<string, unknown>;
    } catch (err) {
      return {
        success: false,
        data: [],
        errors: [`_source/accounting/branch-settlements.json: invalid JSON (${(err as Error).message})`],
      };
    }

    const schemaResult = validateBranchSettlementSchema(raw, schema);
    if (!schemaResult.valid || !schemaResult.data) {
      return {
        success: false,
        data: [],
        errors: schemaResult.errors.map(
          (e) => `_source/accounting/branch-settlements.json ${e}`,
        ),
      };
    }

    const math = validateBranchSettlements(schemaResult.data.settlements, units, accounts);
    if (math.errors.length > 0) {
      return {
        success: false,
        data: [],
        errors: math.errors,
      };
    }

    return {
      success: true,
      data: schemaResult.data.settlements,
      errors: [],
    };
  }

  loadBranchSettlements(units: Unit[], accounts: Account[]): BranchSettlement[] {
    const result = this.validateBranchSettlements(units, accounts);
    if (!result.success) {
      throw new Error(`지부 연차 결산서 검증 실패: ${result.errors.join('; ')}`);
    }
    return result.data;
  }

  validateStudyGuides(graph?: ContentGraph): {
    success: boolean;
    data: StudyGuideSourceItem[];
    errors: string[];
    warnings: string[];
  } {
    const studyRoot = path.join(this.absRoot, '_source', 'study');
    if (!fs.existsSync(studyRoot)) {
      return { success: true, data: [], errors: [], warnings: [] };
    }

    const schemaPath = path.join(
      this.absRoot,
      '_source',
      'schemas',
      'study-guide.schema.json',
    );
    if (!fs.existsSync(schemaPath)) {
      return {
        success: false,
        data: [],
        errors: ['_source/schemas/study-guide.schema.json: file is missing'],
        warnings: [],
      };
    }

    let schema: Record<string, unknown>;
    try {
      schema = JSON.parse(readText(schemaPath)) as Record<string, unknown>;
    } catch (err) {
      return {
        success: false,
        data: [],
        errors: [
          `_source/schemas/study-guide.schema.json: invalid JSON (${(err as Error).message})`,
        ],
        warnings: [],
      };
    }

    const errors: string[] = [];
    const warnings: string[] = [];
    const data: StudyGuideSourceItem[] = [];
    const seenSlugs = new Set<string>();
    const seenParents = new Set<string>();

    const dirs = fs
      .readdirSync(studyRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b, 'en'));

    for (const slugDirName of dirs) {
      const dirAbs = path.join(studyRoot, slugDirName);
      const manifestPath = path.join(dirAbs, 'study.json');
      const bodyPath = path.join(dirAbs, 'body.html');
      const label = `_source/study/${slugDirName}`;

      if (!fs.existsSync(manifestPath)) {
        errors.push(`${label}/study.json: file is missing`);
        continue;
      }
      if (!fs.existsSync(bodyPath)) {
        errors.push(`${label}/body.html: file is missing`);
        continue;
      }

      let manifestRaw: unknown;
      try {
        manifestRaw = JSON.parse(readText(manifestPath));
      } catch (err) {
        errors.push(`${label}/study.json: invalid JSON (${(err as Error).message})`);
        continue;
      }

      const bodyHtml = readText(bodyPath);
      let parentHtml: string | undefined;
      if (
        graph &&
        manifestRaw &&
        typeof manifestRaw === 'object' &&
        'parentKnowledgeId' in manifestRaw &&
        typeof (manifestRaw as Record<string, unknown>).parentKnowledgeId === 'string'
      ) {
        const parentId = (manifestRaw as Record<string, unknown>).parentKnowledgeId as string;
        parentHtml = this.readDocumentSource(parentId, graph)?.content;
      }

      const result = validateStudyGuideEntry({
        slugDirName,
        manifestRaw,
        bodyHtml,
        manifestPath,
        bodyPath,
        schema,
        graph,
        parentHtml,
      });

      errors.push(...result.errors);
      warnings.push(...result.warnings);

      if (result.success && result.data) {
        if (seenSlugs.has(result.data.manifest.slug)) {
          errors.push(`${label}: duplicate study guide slug "${result.data.manifest.slug}"`);
        } else {
          seenSlugs.add(result.data.manifest.slug);
        }
        if (seenParents.has(result.data.manifest.parentKnowledgeId)) {
          errors.push(
            `${label}: duplicate parentKnowledgeId "${result.data.manifest.parentKnowledgeId}"`,
          );
        } else {
          seenParents.add(result.data.manifest.parentKnowledgeId);
        }
        data.push(result.data);
      }
    }

    return {
      success: errors.length === 0,
      data,
      errors,
      warnings,
    };
  }

  loadStudyGuides(graph?: ContentGraph): StudyGuideSourceItem[] {
    const result = this.validateStudyGuides(graph);
    if (!result.success) {
      throw new Error(`학습자료 검증 실패:\n${result.errors.join('\n')}`);
    }
    return result.data;
  }

  readDocumentSource(docId: string, graph?: ContentGraph): DocumentSourcePayload | null {
    const activeGraph = graph ?? this.load();
    const srcPath = activeGraph.sourcePathsById.get(docId);
    if (!srcPath || !fs.existsSync(srcPath)) return null;
    return {
      docId,
      content: readText(srcPath),
      format: srcPath.endsWith('.html') ? 'html' : 'markdown',
      relLabel: relativePosix(this.absRoot, srcPath),
    };
  }

  loadBylawsSuite(): BylawsSuiteData {
    const unionDir = path.join(this.absRoot, '_source', 'union');
    const bylawsPath = path.join(unionDir, 'bylaws.md');
    const bylawsLawPath = path.join(unionDir, 'bylaws-law.json');
    const bylawsRevisionPath = path.join(unionDir, 'bylaws-revision.json');

    const bylawsRaw = fs.existsSync(bylawsPath) ? readText(bylawsPath) : null;
    const bylawsLawRaw = fs.existsSync(bylawsLawPath) ? readText(bylawsLawPath) : null;
    const bylawsRevisionRaw = fs.existsSync(bylawsRevisionPath)
      ? readText(bylawsRevisionPath)
      : null;

    return {
      bylaws: bylawsRaw !== null ? parseBylawsMarkdown(bylawsRaw) : null,
      bylawsRaw,
      bylawsLaw:
        bylawsLawRaw !== null ? (JSON.parse(bylawsLawRaw) as BylawsLawDocument) : null,
      bylawsLawRaw,
      bylawsRevision:
        bylawsRevisionRaw !== null
          ? (JSON.parse(bylawsRevisionRaw) as BylawsRevisionDocument)
          : null,
      bylawsRevisionRaw,
    };
  }

  loadStandalonePrecedents(): StandalonePrecedentItem[] {
    const srcDir = path.join(this.absRoot, '_source', 'precedents');
    if (!fs.existsSync(srcDir)) return [];

    return fs
      .readdirSync(srcDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.html'))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b, 'en'))
      .map((filename) => ({
        slug: filename.slice(0, -'.html'.length),
        filename,
        route: `archive/precedents/${filename}`,
        relPath: `_source/precedents/${filename}`,
        html: readText(path.join(srcDir, filename)),
      }));
  }
}

export interface InMemoryContentSourceOptions {
  graph: ContentGraph;
  branchSettlements?: BranchSettlement[];
  studyGuides?: StudyGuideSourceItem[];
  documentSources?: Record<string, DocumentSourcePayload> | Map<string, DocumentSourcePayload>;
  bylawsSuite?: Partial<BylawsSuiteData>;
  precedents?: StandalonePrecedentItem[];
}

export class InMemoryContentSource implements ContentSource {
  private readonly graph: ContentGraph;
  private readonly branchSettlements: BranchSettlement[];
  private readonly studyGuides: StudyGuideSourceItem[];
  private readonly documentSources: Map<string, DocumentSourcePayload>;
  private readonly bylawsSuite: BylawsSuiteData;
  private readonly precedents: StandalonePrecedentItem[];

  constructor(options: InMemoryContentSourceOptions) {
    this.graph = options.graph;
    this.branchSettlements = [...(options.branchSettlements ?? [])];
    this.studyGuides = [...(options.studyGuides ?? [])];
    this.documentSources =
      options.documentSources instanceof Map
        ? new Map(options.documentSources)
        : new Map(Object.entries(options.documentSources ?? {}));
    const rawBylaws = options.bylawsSuite?.bylawsRaw ?? null;
    this.bylawsSuite = {
      bylaws:
        options.bylawsSuite?.bylaws ??
        (rawBylaws !== null ? parseBylawsMarkdown(rawBylaws) : null),
      bylawsRaw: rawBylaws,
      bylawsLaw: options.bylawsSuite?.bylawsLaw ?? null,
      bylawsLawRaw: options.bylawsSuite?.bylawsLawRaw ?? null,
      bylawsRevision: options.bylawsSuite?.bylawsRevision ?? null,
      bylawsRevisionRaw: options.bylawsSuite?.bylawsRevisionRaw ?? null,
    };
    this.precedents = [...(options.precedents ?? [])];
  }

  validate(): { success: boolean; data?: ContentGraph; errors: string[] } {
    return { success: true, data: this.graph, errors: [] };
  }

  load(): ContentGraph {
    return this.graph;
  }

  validateBranchSettlements(): {
    success: boolean;
    data: BranchSettlement[];
    errors: string[];
  } {
    return { success: true, data: this.branchSettlements, errors: [] };
  }

  loadBranchSettlements(): BranchSettlement[] {
    return this.branchSettlements;
  }

  validateStudyGuides(): {
    success: boolean;
    data: StudyGuideSourceItem[];
    errors: string[];
    warnings: string[];
  } {
    return { success: true, data: this.studyGuides, errors: [], warnings: [] };
  }

  loadStudyGuides(): StudyGuideSourceItem[] {
    return this.studyGuides;
  }

  readDocumentSource(docId: string): DocumentSourcePayload | null {
    return this.documentSources.get(docId) ?? null;
  }

  loadBylawsSuite(): BylawsSuiteData {
    return this.bylawsSuite;
  }

  loadStandalonePrecedents(): StandalonePrecedentItem[] {
    return this.precedents;
  }
}

export function validateSourceTree(projectRoot: string): {
  success: boolean;
  data?: ContentGraph;
  errors: string[];
} {
  return new FileSystemContentSource(projectRoot).validate();
}

export function loadContentGraph(projectRoot: string): ContentGraph {
  return new FileSystemContentSource(projectRoot).load();
}

export function loadBranchSettlements(
  projectRoot: string,
  units: Unit[],
  accounts: Account[],
): BranchSettlement[] {
  return new FileSystemContentSource(projectRoot).loadBranchSettlements(units, accounts);
}

export function loadStudyGuides(
  projectRoot: string,
  graph?: ContentGraph,
): StudyGuideSourceItem[] {
  return new FileSystemContentSource(projectRoot).loadStudyGuides(graph);
}
