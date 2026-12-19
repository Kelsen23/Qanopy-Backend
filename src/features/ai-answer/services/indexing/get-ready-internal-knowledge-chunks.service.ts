import { createHash } from "node:crypto";

import { Types } from "mongoose";

import { INTERNAL_KNOWLEDGE_EMBEDDING_REPRESENTATION_VERSION } from "./internal-knowledge-embedding.service.js";
import { getInternalKnowledgeChunkerVersion } from "./internal-knowledge-chunking.service.js";

import internalKnowledgeIndexConfig from "../../config/internal-knowledge-index.config.js";
import { getLlmFeatureRoute } from "../../../../infrastructure/llm-gateway/llm-gateway.config.js";

import AiAnswer from "../../models/ai-answer.model.js";
import AiAnswerChunk from "../../models/ai-answer-chunk.model.js";
import AiAnswerChunkEmbedding from "../../models/ai-answer-chunk-embedding.model.js";
import AiAnswerIndexState from "../../models/ai-answer-index-state.model.js";
import QuestionVersion from "../../../question/models/question-version.model.js";

type ReadyInternalKnowledgeChunk = {
  chunkId: Types.ObjectId;
  chunkIndex: number;
  text: string;
  headingPath: string[];
  codeFragment?: {
    blockId: string;
    language?: string;
    startOffset: number;
    endOffset: number;
    fragmentIndex: number;
    fragmentCount: number;
  };
  vector: number[];
  model: string;
  dimensions: number;
};

const getReadyInternalKnowledgeChunks = async (aiAnswerId: string) => {
  if (!Types.ObjectId.isValid(aiAnswerId)) return [];

  const answer = await AiAnswer.findById(aiAnswerId)
    .select("questionId questionVersion body")
    .lean<{
      _id: Types.ObjectId;
      questionId: Types.ObjectId;
      questionVersion: number;
      body: string;
    }>();
  if (!answer) return [];

  const questionVersion = await QuestionVersion.findOne({
    questionId: answer.questionId,
    version: answer.questionVersion,
  })
    .select("title")
    .lean<{ title: string }>();
  if (!questionVersion) return [];

  const contentHash = createHash("sha256")
    .update(`${questionVersion.title}\0${answer.body}`)
    .digest("hex");
  const chunkerVersion = getInternalKnowledgeChunkerVersion({
    chunkTargetTokens: internalKnowledgeIndexConfig.chunkTargetTokens,
    chunkOverlapTokens: internalKnowledgeIndexConfig.chunkOverlapTokens,
  });
  const model = getLlmFeatureRoute("embeddings").primary.model;
  const state = await AiAnswerIndexState.findOne({
    answerId: answer._id,
    contentHash,
    chunkerVersion,
    model,
    representationVersion: INTERNAL_KNOWLEDGE_EMBEDDING_REPRESENTATION_VERSION,
    status: "READY",
  })
    .select("chunkCount dimensions")
    .lean<{ chunkCount: number; dimensions?: number }>();

  if (!state || !state.dimensions || state.chunkCount < 1) return [];

  const chunks = await AiAnswerChunk.find({
    answerId: answer._id,
    contentHash,
    chunkerVersion,
  })
    .select("_id chunkIndex text headingPath codeFragment")
    .sort({ chunkIndex: 1 })
    .lean<
      {
        _id: Types.ObjectId;
        chunkIndex: number;
        text: string;
        headingPath: string[];
        codeFragment?: {
          blockId: string;
          language?: string;
          startOffset: number;
          endOffset: number;
          fragmentIndex: number;
          fragmentCount: number;
        };
      }[]
    >();

  if (
    chunks.length !== state.chunkCount ||
    chunks.some(({ chunkIndex }, index) => chunkIndex !== index)
  ) {
    return [];
  }

  const embeddings = await AiAnswerChunkEmbedding.find({
    chunkId: { $in: chunks.map(({ _id }) => _id) },
    model,
    representationVersion: INTERNAL_KNOWLEDGE_EMBEDDING_REPRESENTATION_VERSION,
    dimensions: state.dimensions,
  })
    .select("chunkId vector dimensions")
    .lean<
      {
        chunkId: Types.ObjectId;
        vector: number[];
        dimensions: number;
      }[]
    >();
  const embeddingsByChunkId = new Map(
    embeddings.map((embedding) => [String(embedding.chunkId), embedding]),
  );

  if (embeddingsByChunkId.size !== chunks.length) return [];

  const readyChunks: ReadyInternalKnowledgeChunk[] = [];

  for (const chunk of chunks) {
    const embedding = embeddingsByChunkId.get(String(chunk._id));
    if (
      !embedding ||
      embedding.vector.length !== state.dimensions ||
      !embedding.vector.every(Number.isFinite)
    ) {
      return [];
    }

    readyChunks.push({
      chunkId: chunk._id,
      chunkIndex: chunk.chunkIndex,
      text: chunk.text,
      headingPath: chunk.headingPath,
      ...(chunk.codeFragment ? { codeFragment: chunk.codeFragment } : {}),
      vector: embedding.vector,
      model,
      dimensions: embedding.dimensions,
    });
  }

  return readyChunks;
};

export { getReadyInternalKnowledgeChunks };
export type { ReadyInternalKnowledgeChunk };
