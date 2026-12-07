import type {
  KnowledgeBaseRetrievalCandidate,
  KnowledgeBaseRetrievalDocument,
  KnowledgeBaseRetrievalFilters,
} from "./retrieval.types.js";

const knowledgeBaseRetrievalCandidateDepth = 100;
const knowledgeBaseRrfK = 60;

const matchesKnowledgeBaseRetrievalFilters = (
  document: KnowledgeBaseRetrievalDocument,
  filters?: KnowledgeBaseRetrievalFilters,
) => {
  if (!filters) return true;

  if (
    filters.sourceType &&
    filters.sourceType !== "BOTH" &&
    document.sourceType !== filters.sourceType
  ) {
    return false;
  }

  if (
    filters.technology &&
    document.technology?.trim().toLowerCase() !==
      filters.technology.trim().toLowerCase()
  ) {
    return false;
  }

  return (
    !filters.version ||
    document.versions.length === 0 ||
    document.versions.includes(filters.version)
  );
};

const toKnowledgeBaseRetrievalCandidate = ({
  document,
  score,
  retrievalVersion,
  model,
  representationVersion,
}: {
  document: KnowledgeBaseRetrievalDocument;
  score: number;
  retrievalVersion: string;
  model: string;
  representationVersion: string;
}): KnowledgeBaseRetrievalCandidate => ({
  chunkId: document.chunkId,
  chunkIndex: document.chunkIndex,
  documentId: document.documentId,
  revisionId: document.revisionId,
  text: document.text,
  headingPath: document.headingPath,
  contentType: document.contentType,
  canonicalUrl: document.canonicalUrl,
  title: document.title,
  publisher: document.publisher,
  sourceType: document.sourceType,
  technology: document.technology,
  versions: document.versions,
  score,
  contextChunks: [],
  retrievalVersion,
  model,
  representationVersion,
});

const compareKnowledgeBaseCandidates = (
  left: KnowledgeBaseRetrievalCandidate,
  right: KnowledgeBaseRetrievalCandidate,
) => right.score - left.score || left.chunkId.localeCompare(right.chunkId);

const validateRetrievalInput = ({
  query,
  limit,
}: {
  query: string;
  limit: number;
}) => {
  if (!query.trim()) {
    throw new Error("Knowledge Base retrieval requires a non-empty query");
  }

  if (!Number.isInteger(limit) || limit < 1) {
    throw new Error(
      "Knowledge Base retrieval limit must be a positive integer",
    );
  }
};

export {
  compareKnowledgeBaseCandidates,
  knowledgeBaseRetrievalCandidateDepth,
  knowledgeBaseRrfK,
  matchesKnowledgeBaseRetrievalFilters,
  toKnowledgeBaseRetrievalCandidate,
  validateRetrievalInput,
};
