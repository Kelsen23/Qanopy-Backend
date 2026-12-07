import type { HnswVectorIndex } from "../../../../../infrastructure/retrieval/ann/hnsw-vector-index.service.js";
import type {
  KnowledgeBaseRetrievalCandidate,
  KnowledgeBaseRetrievalCorpus,
  KnowledgeBaseRetrievalFilters,
  KnowledgeBaseRetrievalQuery,
} from "../retrieval.types.js";

import { buildHnswVectorIndex } from "../../../../../infrastructure/retrieval/ann/hnsw-vector-index.service.js";
import {
  matchesKnowledgeBaseRetrievalFilters,
  toKnowledgeBaseRetrievalCandidate,
  validateRetrievalInput,
} from "../knowledge-base-retrieval.shared.js";

const knowledgeBaseDenseHnswRetrievalVersion = "dense-hnsw-v1";
const KNOWLEDGE_BASE_HNSW_M = 16;
const KNOWLEDGE_BASE_HNSW_EF_CONSTRUCTION = 200;
const KNOWLEDGE_BASE_HNSW_EF_SEARCH = 800;
const KNOWLEDGE_BASE_HNSW_RANDOM_SEED = 100;

const buildKnowledgeBaseDenseHnswIndex = (
  corpus: KnowledgeBaseRetrievalCorpus,
  filters?: KnowledgeBaseRetrievalFilters,
) => {
  const documents = corpus.documents.filter((document) =>
    matchesKnowledgeBaseRetrievalFilters(document, filters),
  );
  const dimensions = documents.find(({ denseVector }) => denseVector.length)
    ?.denseVector.length;

  if (!dimensions) return null;

  return buildHnswVectorIndex({
    dimensions,
    entries: documents.map((document) => ({
      id: document.chunkId,
      vector: document.denseVector,
      payload: document,
    })),
    space: "cosine",
    m: KNOWLEDGE_BASE_HNSW_M,
    efConstruction: KNOWLEDGE_BASE_HNSW_EF_CONSTRUCTION,
    efSearch: KNOWLEDGE_BASE_HNSW_EF_SEARCH,
    randomSeed: KNOWLEDGE_BASE_HNSW_RANDOM_SEED,
  });
};

const findKnowledgeBaseDenseHnswCandidates = async ({
  query,
  limit,
  filters,
  denseVector,
  corpus,
  index,
}: KnowledgeBaseRetrievalQuery & {
  denseVector?: number[];
  corpus: KnowledgeBaseRetrievalCorpus;
  index?: HnswVectorIndex<
    KnowledgeBaseRetrievalCorpus["documents"][number]
  > | null;
}): Promise<KnowledgeBaseRetrievalCandidate[]> => {
  validateRetrievalInput({ query, limit });

  if (!denseVector?.length) {
    throw new Error("Dense HNSW retrieval requires a query vector");
  }

  const denseIndex =
    index === undefined
      ? buildKnowledgeBaseDenseHnswIndex(corpus, filters)
      : index;

  if (!denseIndex) return [];

  return denseIndex
    .search(
      denseVector,
      Math.min(
        Math.max(limit, 100),
        corpus.documents.filter((document) =>
          matchesKnowledgeBaseRetrievalFilters(document, filters),
        ).length,
      ),
    )
    .flatMap(({ id, distance, payload }) => {
      if (!matchesKnowledgeBaseRetrievalFilters(payload, filters)) return [];

      return [
        toKnowledgeBaseRetrievalCandidate({
          document: payload,
          score: 1 - distance,
          retrievalVersion: knowledgeBaseDenseHnswRetrievalVersion,
          model: corpus.denseModel,
          representationVersion: corpus.denseRepresentationVersion,
        }),
      ];
    })
    .slice(0, limit)
    .map((candidate, indexPosition) => ({
      ...candidate,
      diagnostics: {
        dense: { rank: indexPosition + 1, score: candidate.score },
      },
    }));
};

export {
  buildKnowledgeBaseDenseHnswIndex,
  findKnowledgeBaseDenseHnswCandidates,
  knowledgeBaseDenseHnswRetrievalVersion,
  KNOWLEDGE_BASE_HNSW_M,
  KNOWLEDGE_BASE_HNSW_EF_CONSTRUCTION,
  KNOWLEDGE_BASE_HNSW_EF_SEARCH,
  KNOWLEDGE_BASE_HNSW_RANDOM_SEED,
};
