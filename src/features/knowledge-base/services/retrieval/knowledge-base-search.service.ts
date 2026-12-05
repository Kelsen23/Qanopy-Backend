import type {
  KnowledgeBaseRetrievalCandidate,
  KnowledgeBaseRetrievalFilters,
} from "./retrieval.types.js";

import { findKnowledgeBaseDenseCandidates } from "./dense/knowledge-base-dense-retrieval.service.js";

const searchKnowledgeBase = async ({
  query,
  filters,
  limit,
}: {
  query: string;
  filters?: KnowledgeBaseRetrievalFilters;
  limit: number;
}): Promise<KnowledgeBaseRetrievalCandidate[]> =>
  findKnowledgeBaseDenseCandidates({ query, filters, limit });

export { searchKnowledgeBase };
