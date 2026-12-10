import type {
  KnowledgeBaseRetrievalCandidate,
  KnowledgeBaseRetrievalCorpus,
  KnowledgeBaseRetrievalQuery,
} from "../retrieval.types.js";

import {
  compareKnowledgeBaseCandidates,
  matchesKnowledgeBaseRetrievalFilters,
  toKnowledgeBaseRetrievalCandidate,
  validateRetrievalInput,
} from "../knowledge-base-retrieval.shared.js";

const knowledgeBaseSpladeRetrievalVersion = "splade-v1";

const sparseDotProduct = (
  query: { indices: number[]; values: number[] },
  document: { indices: number[]; values: number[] },
) => {
  if (
    query.indices.length !== query.values.length ||
    document.indices.length !== document.values.length ||
    query.indices.some((index) => !Number.isInteger(index) || index < 0) ||
    document.indices.some((index) => !Number.isInteger(index) || index < 0) ||
    query.values.some((value) => !Number.isFinite(value)) ||
    document.values.some((value) => !Number.isFinite(value))
  ) {
    return null;
  }

  const documentValues = new Map(
    document.indices.map((index, position) => [
      index,
      document.values[position],
    ]),
  );
  let score = 0;

  for (const [position, index] of query.indices.entries()) {
    const queryValue = query.values[position];
    const documentValue = documentValues.get(index);
    if (queryValue === undefined || documentValue === undefined) continue;
    score += queryValue * documentValue;
  }

  return Number.isFinite(score) ? score : null;
};

const findKnowledgeBaseSpladeCandidates = async ({
  query,
  limit,
  filters,
  sparseVector,
  corpus,
}: KnowledgeBaseRetrievalQuery & {
  sparseVector?: { indices: number[]; values: number[] };
  corpus: KnowledgeBaseRetrievalCorpus;
}): Promise<KnowledgeBaseRetrievalCandidate[]> => {
  validateRetrievalInput({ query, limit });

  if (!sparseVector) {
    throw new Error("SPLADE retrieval requires a query sparse vector");
  }

  return corpus.documents
    .filter(
      (document) =>
        document.sparseVector &&
        matchesKnowledgeBaseRetrievalFilters(document, filters),
    )
    .flatMap((document) => {
      const score = document.sparseVector
        ? sparseDotProduct(sparseVector, document.sparseVector)
        : null;
      if (score === null || score <= 0) return [];

      return [
        toKnowledgeBaseRetrievalCandidate({
          document,
          score,
          retrievalVersion: knowledgeBaseSpladeRetrievalVersion,
          model: corpus.sparseModel,
          representationVersion: corpus.sparseRepresentationVersion,
        }),
      ];
    })
    .sort(compareKnowledgeBaseCandidates)
    .slice(0, limit)
    .map((candidate, index) => ({
      ...candidate,
      diagnostics: { sparse: { rank: index + 1, score: candidate.score } },
    }));
};

export {
  findKnowledgeBaseSpladeCandidates,
  knowledgeBaseSpladeRetrievalVersion,
  sparseDotProduct,
};
