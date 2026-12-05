import type {
  DenseEmbeddingRecord,
  RetrievalCandidate,
} from "../retrieval.types.js";

import { buildHnswVectorIndex } from "../../../../../../infrastructure/retrieval/ann/hnsw-vector-index.service.js";

import { scoreDenseEmbedding } from "./dense-scoring.service.js";

const denseAnnIndexDimension = 1024;

type DenseAnnIndex = {
  search: (queryVector: number[], limit: number) => RetrievalCandidate[];
};

const isValidDenseEmbedding = (embedding: DenseEmbeddingRecord) =>
  embedding.vector.length === denseAnnIndexDimension &&
  embedding.vector.every((value) => Number.isFinite(value));

const buildDenseAnnIndex = (
  embeddings: DenseEmbeddingRecord[],
): DenseAnnIndex | null => {
  const validEmbeddings = embeddings.filter(isValidDenseEmbedding);
  if (validEmbeddings.length === 0) return null;

  const index = buildHnswVectorIndex({
    dimensions: denseAnnIndexDimension,
    entries: validEmbeddings.map((embedding, index) => ({
      id: String(index),
      vector: embedding.vector,
      payload: embedding,
    })),
  });

  if (!index) return null;

  return {
    search: (queryVector, limit) =>
      index
        .search(queryVector, limit)
        .map(({ payload }) => scoreDenseEmbedding(queryVector, payload))
        .filter((candidate): candidate is RetrievalCandidate =>
          Boolean(candidate),
        ),
  };
};

export { buildDenseAnnIndex, denseAnnIndexDimension };
export type { DenseAnnIndex };
