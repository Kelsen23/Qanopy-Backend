import { Types } from "mongoose";

import type { InternalKnowledgeChunkDraft } from "./internal-knowledge-chunking.service.js";

import llmGateway from "../../../../infrastructure/llm-gateway/services/llm-gateway.service.js";

import internalKnowledgeIndexConfig from "../../config/internal-knowledge-index.config.js";
import { getLlmFeatureRoute } from "../../../../infrastructure/llm-gateway/llm-gateway.config.js";

import AiAnswerChunkEmbedding from "../../models/ai-answer-chunk-embedding.model.js";

const INTERNAL_KNOWLEDGE_EMBEDDING_REPRESENTATION_VERSION =
  "internal-knowledge-answer-v1";

type InternalKnowledgeEmbeddingChunk = InternalKnowledgeChunkDraft & {
  chunkId: string;
};

type InternalKnowledgeEmbeddingResult = {
  generated: number;
  reused: number;
  model: string | undefined;
  dimensions: number | undefined;
};

type InternalKnowledgeEmbeddingOptions = {
  batchSize?: number;
  assertLease: () => Promise<void>;
};

const isValidVector = (vector: unknown): vector is number[] =>
  Array.isArray(vector) &&
  vector.length > 0 &&
  vector.every((value) => typeof value === "number" && Number.isFinite(value));

const createInternalKnowledgeEmbeddings = async (
  chunks: InternalKnowledgeEmbeddingChunk[],
  {
    batchSize = internalKnowledgeIndexConfig.embeddingBatchSize,
    assertLease,
  }: InternalKnowledgeEmbeddingOptions,
): Promise<InternalKnowledgeEmbeddingResult> => {
  if (chunks.length === 0) {
    return {
      generated: 0,
      reused: 0,
      model: undefined,
      dimensions: undefined,
    };
  }

  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 32) {
    throw new Error("Internal knowledge embedding batch size is invalid");
  }

  const configuredModel = getLlmFeatureRoute("embeddings").primary.model;
  const chunkIds = chunks.map(({ chunkId }) => new Types.ObjectId(chunkId));
  const existingEmbeddings = await AiAnswerChunkEmbedding.find({
    chunkId: { $in: chunkIds },
    model: configuredModel,
    representationVersion: INTERNAL_KNOWLEDGE_EMBEDDING_REPRESENTATION_VERSION,
  })
    .select("chunkId vector dimensions")
    .lean();
  const validExistingEmbeddings = existingEmbeddings.filter(
    ({ vector, dimensions }) =>
      isValidVector(vector) && vector.length === dimensions,
  );
  const existingByChunkId = new Map(
    validExistingEmbeddings.map((embedding) => [
      String(embedding.chunkId),
      embedding,
    ]),
  );
  const missingChunks = chunks.filter(
    ({ chunkId }) => !existingByChunkId.has(chunkId),
  );
  const dimensionsInExisting = new Set(
    validExistingEmbeddings.map(({ dimensions }) => dimensions),
  );

  if (dimensionsInExisting.size > 1) {
    throw new Error(
      "Internal knowledge embeddings contain inconsistent dimensions",
    );
  }

  let dimensions = validExistingEmbeddings[0]?.dimensions;
  let generated = 0;

  for (let offset = 0; offset < missingChunks.length; offset += batchSize) {
    const batch = missingChunks.slice(offset, offset + batchSize);

    await assertLease();

    const result = await llmGateway.embedBatch({
      input: batch.map(({ embeddingInput }) => embeddingInput),
      inputType: "document",
    });

    if (result.metadata.model !== configuredModel) {
      throw new Error(
        `Internal knowledge embeddings used unexpected model ${result.metadata.model}`,
      );
    }

    const batchDimensions = result.embeddings[0]?.length;

    if (!batchDimensions || (dimensions && dimensions !== batchDimensions)) {
      throw new Error(
        "Internal knowledge embedding dimensions changed mid-index",
      );
    }

    dimensions = batchDimensions;

    const operations = batch.map((chunk, index) => {
      const vector = result.embeddings[index];

      if (!isValidVector(vector) || vector.length !== dimensions) {
        throw new Error(
          "Internal knowledge embedding batch returned an invalid vector",
        );
      }

      return {
        updateOne: {
          filter: {
            chunkId: new Types.ObjectId(chunk.chunkId),
            model: result.metadata.model,
            representationVersion:
              INTERNAL_KNOWLEDGE_EMBEDDING_REPRESENTATION_VERSION,
          },
          update: {
            $set: { vector, dimensions },
            $setOnInsert: {
              chunkId: new Types.ObjectId(chunk.chunkId),
              model: result.metadata.model,
              representationVersion:
                INTERNAL_KNOWLEDGE_EMBEDDING_REPRESENTATION_VERSION,
            },
          },
          upsert: true,
        },
      };
    });

    await assertLease();

    await AiAnswerChunkEmbedding.bulkWrite(operations, { ordered: false });
    generated += batch.length;
  }

  return {
    generated,
    reused: chunks.length - missingChunks.length,
    model: configuredModel,
    dimensions,
  };
};

export {
  createInternalKnowledgeEmbeddings,
  INTERNAL_KNOWLEDGE_EMBEDDING_REPRESENTATION_VERSION,
};
export type {
  InternalKnowledgeEmbeddingOptions,
  InternalKnowledgeEmbeddingChunk,
  InternalKnowledgeEmbeddingResult,
};
