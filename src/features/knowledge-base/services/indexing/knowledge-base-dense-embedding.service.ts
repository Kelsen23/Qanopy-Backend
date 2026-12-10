import { Types } from "mongoose";

import type { KnowledgeBaseChunkDraft } from "../../knowledge-base-index.type.js";

import llmGateway from "../../../../infrastructure/llm-gateway/services/llm-gateway.service.js";

import { getLlmFeatureRoute } from "../../../../infrastructure/llm-gateway/llm-gateway.config.js";

import KnowledgeChunkEmbedding from "../../models/knowledge-chunk-embedding.model.js";

const knowledgeBaseDenseRepresentationVersion = "knowledge-dense-v1";

const isValidVector = (vector: unknown): vector is number[] =>
  Array.isArray(vector) &&
  vector.length > 0 &&
  vector.every((value) => typeof value === "number" && Number.isFinite(value));

const createDenseEmbeddingsForChunks = async (
  chunks: Array<KnowledgeBaseChunkDraft & { chunkId: string }>,
  batchSize: number,
) => {
  if (chunks.length === 0) return { generated: 0, reused: 0, model: undefined };

  const configuredModel = getLlmFeatureRoute("embeddings").primary.model;
  const chunkIds = chunks.map(({ chunkId }) => chunkId);

  const existingEmbeddings = await KnowledgeChunkEmbedding.find({
    chunkId: { $in: chunkIds.map((chunkId) => new Types.ObjectId(chunkId)) },
    model: configuredModel,
    representationVersion: knowledgeBaseDenseRepresentationVersion,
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

  const existingDimensions = new Set(
    validExistingEmbeddings.map(({ dimensions }) => dimensions),
  );

  if (existingDimensions.size > 1) {
    throw new Error(
      "Knowledge Base embeddings contain inconsistent dimensions",
    );
  }

  let dimensions = validExistingEmbeddings[0]?.dimensions;
  let generated = 0;

  for (let offset = 0; offset < missingChunks.length; offset += batchSize) {
    const batch = missingChunks.slice(offset, offset + batchSize);
    const result = await llmGateway.embedBatch({
      input: batch.map(({ embeddingInput }) => embeddingInput),
      inputType: "document",
    });

    if (result.metadata.model !== configuredModel) {
      throw new Error(
        `Knowledge Base embeddings used unexpected model ${result.metadata.model}`,
      );
    }

    const batchDimensions = result.embeddings[0]?.length;

    if (!batchDimensions || (dimensions && dimensions !== batchDimensions)) {
      throw new Error("Knowledge Base embedding dimensions changed mid-index");
    }

    dimensions = batchDimensions;

    const operations = batch.map((chunk, index) => {
      const vector = result.embeddings[index];

      if (!isValidVector(vector) || vector.length !== dimensions) {
        throw new Error(
          "Knowledge Base embedding batch returned an invalid vector",
        );
      }

      return {
        updateOne: {
          filter: {
            chunkId: new Types.ObjectId(chunk.chunkId),
            model: result.metadata.model,
            representationVersion: knowledgeBaseDenseRepresentationVersion,
          },
          update: {
            $set: { vector, dimensions },
            $setOnInsert: {
              chunkId: new Types.ObjectId(chunk.chunkId),
              model: result.metadata.model,
              representationVersion: knowledgeBaseDenseRepresentationVersion,
            },
          },
          upsert: true,
        },
      };
    });

    await KnowledgeChunkEmbedding.bulkWrite(operations, { ordered: false });
    generated += batch.length;
  }

  return {
    generated,
    reused: chunks.length - missingChunks.length,
    model: configuredModel,
  };
};

export {
  createDenseEmbeddingsForChunks,
  knowledgeBaseDenseRepresentationVersion,
};
