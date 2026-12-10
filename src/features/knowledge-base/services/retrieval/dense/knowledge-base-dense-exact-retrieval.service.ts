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

const knowledgeBaseDenseExactRetrievalVersion = "dense-exact-v1";

const cosineSimilarity = (left: number[], right: number[]) => {
  if (
    left.length === 0 ||
    left.length !== right.length ||
    left.some((value) => !Number.isFinite(value)) ||
    right.some((value) => !Number.isFinite(value))
  ) {
    return null;
  }

  let dotProduct = 0;
  let leftNormSquared = 0;
  let rightNormSquared = 0;

  for (let index = 0; index < left.length; index += 1) {
    const leftValue = left[index];
    const rightValue = right[index];
    if (leftValue === undefined || rightValue === undefined) return null;

    dotProduct += leftValue * rightValue;
    leftNormSquared += leftValue * leftValue;
    rightNormSquared += rightValue * rightValue;
  }

  const denominator = Math.sqrt(leftNormSquared * rightNormSquared);
  return Number.isFinite(dotProduct) &&
    Number.isFinite(denominator) &&
    denominator > 0
    ? dotProduct / denominator
    : null;
};

const findKnowledgeBaseDenseExactCandidates = async ({
  query,
  limit,
  filters,
  denseVector,
  corpus,
}: KnowledgeBaseRetrievalQuery & {
  denseVector?: number[];
  corpus: KnowledgeBaseRetrievalCorpus;
}): Promise<KnowledgeBaseRetrievalCandidate[]> => {
  validateRetrievalInput({ query, limit });

  if (!denseVector?.length) {
    throw new Error("Dense exact retrieval requires a query vector");
  }

  return corpus.documents
    .filter((document) =>
      matchesKnowledgeBaseRetrievalFilters(document, filters),
    )
    .flatMap((document) => {
      const score = cosineSimilarity(denseVector, document.denseVector);
      if (score === null) return [];

      return [
        toKnowledgeBaseRetrievalCandidate({
          document,
          score,
          retrievalVersion: knowledgeBaseDenseExactRetrievalVersion,
          model: corpus.denseModel,
          representationVersion: corpus.denseRepresentationVersion,
        }),
      ];
    })
    .sort(compareKnowledgeBaseCandidates)
    .slice(0, limit)
    .map((candidate, index) => ({
      ...candidate,
      diagnostics: { dense: { rank: index + 1, score: candidate.score } },
    }));
};

export {
  cosineSimilarity,
  findKnowledgeBaseDenseExactCandidates,
  knowledgeBaseDenseExactRetrievalVersion,
};
