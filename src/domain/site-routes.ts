import type { BylawsSuiteData } from './bylaws.js';
import { CATEGORY_REGISTRY, type ContentGraph } from './content-graph.js';
import type { StudyGuideSourceItem } from './study-guide.js';

export type RouteLinkRestriction = 'none' | 'index_only' | 'all_public_pages';
export type RouteVisibility = 'public' | 'unlisted' | 'internal_only';
export type RouteKind =
  | 'core'
  | 'archive_index'
  | 'document'
  | 'study_guide'
  | 'accounting'
  | 'union'
  | 'precedent';

export interface SiteRouteContract {
  route: string;
  kind: RouteKind;
  visibility: RouteVisibility;
  mustExist: boolean;
  mustNotExist: boolean;
  includeInSitemap: boolean;
  expectedRobots?: string;
  linkRestriction: RouteLinkRestriction;
  forbidInPublicLinksJs: boolean;
  docId?: string;
  studySlug?: string;
  precedentFilename?: string;
}

export interface SiteRoutePrecedentRef {
  filename: string;
  route: string;
}

export interface BuildSiteRouteManifestInput {
  graph: ContentGraph;
  studyGuides: StudyGuideSourceItem[];
  bylawsSuite: Pick<BylawsSuiteData, 'bylaws' | 'bylawsLaw' | 'bylawsRevision'>;
  precedents: SiteRoutePrecedentRef[];
  months?: string[];
  years?: number[];
  publicBranchRoutes?: string[];
}

export function buildSiteRouteManifest(
  input: BuildSiteRouteManifestInput,
): SiteRouteContract[] {
  const {
    graph,
    studyGuides,
    bylawsSuite,
    precedents,
    months = [],
    years = [],
    publicBranchRoutes = [],
  } = input;

  const routes: SiteRouteContract[] = [];

  const pushPublic = (route: string, kind: RouteKind): void => {
    routes.push({
      route,
      kind,
      visibility: 'public',
      mustExist: true,
      mustNotExist: false,
      includeInSitemap: true,
      linkRestriction: 'none',
      forbidInPublicLinksJs: false,
    });
  };

  // 1. Core & Archive index pages
  pushPublic('index.html', 'core');
  pushPublic('archive/index.html', 'archive_index');
  for (const cat of CATEGORY_REGISTRY) {
    pushPublic(`${cat.directory}/index.html`, 'archive_index');
  }

  // 2. Catalog documents (public / unlisted / internal_only)
  for (const doc of graph.documents) {
    if (doc.workflow.visibility === 'internal_only') {
      routes.push({
        route: doc.route,
        kind: 'document',
        visibility: 'internal_only',
        mustExist: false,
        mustNotExist: true,
        includeInSitemap: false,
        linkRestriction: 'none',
        forbidInPublicLinksJs: true,
        docId: doc.id,
      });
    } else if (doc.workflow.visibility === 'unlisted') {
      routes.push({
        route: doc.route,
        kind: 'document',
        visibility: 'unlisted',
        mustExist: true,
        mustNotExist: false,
        includeInSitemap: false,
        expectedRobots: 'noindex,follow',
        linkRestriction: 'index_only',
        forbidInPublicLinksJs: false,
        docId: doc.id,
      });
    } else {
      routes.push({
        route: doc.route,
        kind: 'document',
        visibility: 'public',
        mustExist: true,
        mustNotExist: false,
        includeInSitemap: true,
        linkRestriction: 'none',
        forbidInPublicLinksJs: false,
        docId: doc.id,
      });
    }
  }

  // 3. Interactive study guides (skip internal_only parents)
  for (const guide of studyGuides) {
    const parentDoc = graph.documentsById.get(guide.manifest.parentKnowledgeId);
    if (parentDoc?.workflow.visibility === 'internal_only') continue;

    const declaredRobots = guide.manifest.robots?.trim();
    const expectsNoindex =
      Boolean(declaredRobots?.toLowerCase().includes('noindex')) ||
      parentDoc?.workflow.visibility === 'unlisted';

    routes.push({
      route: guide.manifest.route,
      kind: 'study_guide',
      visibility: expectsNoindex ? 'unlisted' : 'public',
      mustExist: true,
      mustNotExist: false,
      includeInSitemap: !expectsNoindex,
      expectedRobots:
        declaredRobots ||
        (parentDoc?.workflow.visibility === 'unlisted' ? 'noindex,follow' : undefined),
      linkRestriction: expectsNoindex ? 'index_only' : 'none',
      forbidInPublicLinksJs: false,
      docId: parentDoc?.id,
      studySlug: guide.manifest.slug,
    });
  }

  // 4. Accounting pages
  pushPublic('accounting/index.html', 'accounting');
  pushPublic('accounting/ledger.html', 'accounting');
  pushPublic('accounting/coa.html', 'accounting');
  pushPublic('accounting/reports/index.html', 'accounting');
  for (const m of months) {
    pushPublic(`accounting/reports/monthly/${m}.html`, 'accounting');
  }
  for (const y of years) {
    pushPublic(`accounting/reports/annual/${y}.html`, 'accounting');
  }
  for (const branchRoute of publicBranchRoutes) {
    pushPublic(branchRoute, 'accounting');
  }

  // 5. Union pages & bylaws suite
  pushPublic('union/index.html', 'union');
  if (bylawsSuite.bylaws) {
    pushPublic('union/bylaws-guide.html', 'union');
    pushPublic('union/bylaws.html', 'union');
  }
  if (bylawsSuite.bylawsLaw) {
    routes.push({
      route: 'union/bylaws-law.html',
      kind: 'union',
      visibility: 'unlisted',
      mustExist: true,
      mustNotExist: false,
      includeInSitemap: false,
      expectedRobots: 'noindex,follow',
      linkRestriction: 'all_public_pages',
      forbidInPublicLinksJs: false,
    });
  }
  if (bylawsSuite.bylawsRevision) {
    for (const revRoute of [
      'union/bylaws-revision-diff.html',
      'union/bylaws-revision-full.html',
    ]) {
      routes.push({
        route: revRoute,
        kind: 'union',
        visibility: 'unlisted',
        mustExist: true,
        mustNotExist: false,
        includeInSitemap: false,
        expectedRobots: 'noindex,follow',
        linkRestriction: 'all_public_pages',
        forbidInPublicLinksJs: false,
      });
    }
  }

  // 6. Standalone precedents (deep-linked from knowledge/study pages, excluded from index pages & sitemap)
  for (const prec of precedents) {
    routes.push({
      route: prec.route,
      kind: 'precedent',
      visibility: 'unlisted',
      mustExist: true,
      mustNotExist: false,
      includeInSitemap: false,
      expectedRobots: 'noindex,follow',
      linkRestriction: 'index_only',
      forbidInPublicLinksJs: false,
      precedentFilename: prec.filename,
    });
  }

  return routes;
}

export function getSitemapRoutes(manifest: SiteRouteContract[]): string[] {
  return manifest.filter((entry) => entry.includeInSitemap).map((entry) => entry.route);
}
