/**
 * Compatibility barrel for the split Decision CQRS domain modules:
 * - decision-extractors.ts (shared domain extractors)
 * - decision-distill.ts (write side: Raw Work artifacts -> work-md)
 * - decision-projector.ts (read side: work-md -> decision.db KG)
 */
export {
  buildDefaultCaseDossiers,
  buildDocMetadata,
  isIgnorableRawAsset,
  mergeVaultDocUpdate,
  parseDecisionMarkdown,
  planDistillationGroups,
  serializeDecisionMarkdown,
  type DistillationGroup,
  type VaultDocMergeDecision,
} from './decision-distill.js';
export {
  extractCaseNumbers,
  extractCbaAmendments,
  extractDateFromTextOrName,
  extractNormCitations,
  extractTreatmentTermsFromAgreement,
  inferCaseIdsFromText,
  inferLetterCounterparty,
  inferLetterReplyLinks,
  inferTopicIdsFromText,
  type ExtractedTreatmentTerm,
  type LetterCounterparty,
  type LetterReplyLink,
} from './decision-extractors.js';
export {
  extractGraphFromVaultDocs,
  type GraphExtractionOutput,
  type PortalDocLite,
  type UnionReadOnlySnapshot,
} from './decision-projector.js';
