import { Types } from "mongoose";

import type { HnswVectorIndex } from "../../../../../infrastructure/retrieval/ann/hnsw-vector-index.service.js";

import { buildHnswVectorIndex } from "../../../../../infrastructure/retrieval/ann/hnsw-vector-index.service.js";
import { knowledgeBaseDenseRepresentationVersion } from "../../indexing/knowledge-base-dense-embedding.service.js";

import KnowledgeChunk from "../../../models/knowledge-chunk.model.js";
import KnowledgeChunkEmbedding from "../../../models/knowledge-chunk-embedding.model.js";
import KnowledgeDocument from "../../../models/knowledge-document.model.js";

type KnowledgeBaseDenseIndexPayload = {
  documentId: string;
  revisionId: string;
};

type KnowledgeBaseDenseIndex = HnswVectorIndex<KnowledgeBaseDenseIndexPayload>;

type KnowledgeBaseActiveDocument = {
  _id: Types.ObjectId;
  activeRevisionId: Types.ObjectId;
};

type KnowledgeBaseChunkReference = {
  _id: Types.ObjectId;
  documentId: Types.ObjectId;
  revisionId: Types.ObjectId;
};

type KnowledgeChunkDenseEmbedding = {
  chunkId: Types.ObjectId;
  dimensions: number;
  vector: unknown;
};

const knowledgeBaseDenseAnnIndexMaxAgeMs = 5 * 60 * 1000;
const knowledgeBaseDenseIndexCache = new Map<
  string,
  {
    builtAt: number;
    databaseVersionAtBuild: number;
    promise: Promise<KnowledgeBaseDenseIndex | null>;
  }
>();

const isValidEmbedding = (
  embedding: KnowledgeChunkDenseEmbedding,
): embedding is KnowledgeChunkDenseEmbedding & { vector: number[] } =>
  Number.isInteger(embedding.dimensions) &&
  embedding.dimensions > 0 &&
  Array.isArray(embedding.vector) &&
  embedding.vector.length === embedding.dimensions &&
  embedding.vector.every(
    (value) => typeof value === "number" && Number.isFinite(value),
  );

const buildKnowledgeBaseDenseIndex = async (
  model: string,
): Promise<KnowledgeBaseDenseIndex | null> => {
  const activeDocuments = await KnowledgeDocument.find({
    status: "ACTIVE",
    activeRevisionId: { $exists: true, $ne: null },
  })
    .select("_id activeRevisionId")
    .lean<KnowledgeBaseActiveDocument[]>();

  if (activeDocuments.length === 0) return null;

  const activeRevisionIds = activeDocuments.map(
    ({ activeRevisionId }) => activeRevisionId,
  );
  const chunks = await KnowledgeChunk.find({
    revisionId: { $in: activeRevisionIds },
  })
    .select("_id documentId revisionId")
    .lean<KnowledgeBaseChunkReference[]>();

  if (chunks.length === 0) return null;

  const chunkById = new Map(chunks.map((chunk) => [String(chunk._id), chunk]));
  const embeddings = await KnowledgeChunkEmbedding.find({
    chunkId: { $in: chunks.map(({ _id }) => _id) },
    model,
    representationVersion: knowledgeBaseDenseRepresentationVersion,
  })
    .select("chunkId dimensions vector")
    .lean<KnowledgeChunkDenseEmbedding[]>();
  const validEmbeddings = embeddings.filter(isValidEmbedding);

  if (validEmbeddings.length === 0) return null;

  const dimensions = new Set(
    validEmbeddings.map(({ dimensions }) => dimensions),
  );

  if (dimensions.size !== 1) {
    throw new Error(
      "Knowledge Base dense embeddings contain inconsistent dimensions",
    );
  }

  const vectorDimensions = validEmbeddings[0].dimensions;
  const entries = validEmbeddings.flatMap((embedding) => {
    const chunk = chunkById.get(String(embedding.chunkId));

    if (!chunk) return [];

    return [
      {
        id: String(embedding.chunkId),
        vector: embedding.vector,
        payload: {
          documentId: String(chunk.documentId),
          revisionId: String(chunk.revisionId),
        },
      },
    ];
  });

  return buildHnswVectorIndex({
    entries,
    dimensions: vectorDimensions,
    space: "cosine",
  });
};

const getKnowledgeBaseDenseIndex = async (model: string) => {
  const cacheKey = `${model}:${knowledgeBaseDenseRepresentationVersion}`;
  const latestDocument = await KnowledgeDocument.findOne()
    .sort({ updatedAt: -1 })
    .select("updatedAt")
    .lean<{ updatedAt?: Date }>();
  const databaseVersionAtBuild = latestDocument?.updatedAt?.getTime() ?? 0;
  const cached = knowledgeBaseDenseIndexCache.get(cacheKey);
  const now = Date.now();

  if (
    cached &&
    now - cached.builtAt < knowledgeBaseDenseAnnIndexMaxAgeMs &&
    databaseVersionAtBuild <= cached.databaseVersionAtBuild
  ) {
    return cached.promise;
  }

  const promise = buildKnowledgeBaseDenseIndex(model);
  knowledgeBaseDenseIndexCache.set(cacheKey, {
    builtAt: now,
    databaseVersionAtBuild,
    promise,
  });

  void promise.catch(() => {
    if (knowledgeBaseDenseIndexCache.get(cacheKey)?.promise === promise) {
      knowledgeBaseDenseIndexCache.delete(cacheKey);
    }
  });

  return promise;
};

export {
  getKnowledgeBaseDenseIndex,
  knowledgeBaseDenseAnnIndexMaxAgeMs,
  knowledgeBaseDenseRepresentationVersion,
};
