/**
 * Compatibility barrel for the split Decision CQRS domain modules:
 * - decision-extractors.ts (shared domain extractors)
 * - decision-distill.ts (write side: Raw Work artifacts -> work-md)
 * - decision-projector.ts (read side: work-md -> decision.db KG)
 */
export {
  buildDefaultCaseDossiers,
  buildDocMetadata,
  buildSha256DateIndex,
  inheritConfirmedDate,
  isIgnorableRawAsset,
  mergeVaultDocUpdate,
  parseDecisionMarkdown,
  planDistillationGroups,
  serializeDecisionMarkdown,
  type ConfirmedDateRecord,
  type DateInheritanceResult,
  type DistillationGroup,
  type Sha256DateIndex,
  type VaultDocMergeDecision,
} from './decision-distill.js';
export {
  classifyPrecedentPolarity,
  extractCaseNumbers,
  extractCbaAmendments,
  extractCoreKeyTakeaway,
  extractDateFromTextOrName,
  extractDateWithCandidates,
  extractEffectiveOnFromClause,
  extractNormCitations,
  extractTreatmentTermsFromAgreement,
  inferCaseIdsFromText,
  inferLetterCounterparty,
  inferLetterReplyLinks,
  inferTopicIdsFromText,
  resolvePrimaryCaseId,
  type ExtractedTreatmentTerm,
  type LetterCounterparty,
  type LetterReplyLink,
} from './decision-extractors.js';
export {
  ACTION_STATUS_LABELS,
  BRIEF_MODE_LABELS,
  CASE_STATUS_LABELS,
  CLOCK_KIND_LABELS,
  EXTRACT_METHOD_LABELS,
  POLARITY_LABELS,
  PREDICATE_LABELS,
  VISIBILITY_TIER_LABELS,
  getDecisionUiLabelsBundle,
  type DecisionUiLabelsBundle,
} from './decision-labels.js';
export {
  VALID_DATE_STATUSES,
  VALID_EDGE_KINDS,
  VALID_VISIBILITY_TIERS,
  buildActionNodeProps,
  getVisibilityTier,
  resolveAllCaseSpecs,
  resolveCaseSpecWithFallback,
  type DateCandidate,
  type DateCandidateSource,
  type DateStatus,
  type DerivationTrace,
  type ResolvedCaseSpec,
  type SuppressedEdgeAuditEntry,
  type VisibilityTier,
} from './decision-ontology.js';
export {
  extractGraphFromVaultDocs,
  type GraphAuditSummary,
  type GraphExtractionOutput,
  type PortalDocLite,
  type UnionReadOnlySnapshot,
} from './decision-projector.js';
