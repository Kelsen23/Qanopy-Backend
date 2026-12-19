import { createHash, randomUUID } from "node:crypto";

import { Types } from "mongoose";

import {
  createInternalKnowledgeEmbeddings,
  INTERNAL_KNOWLEDGE_EMBEDDING_REPRESENTATION_VERSION,
} from "./internal-knowledge-embedding.service.js";
import {
  createInternalKnowledgeStructureAwareChunks,
  getInternalKnowledgeChunkerVersion,
} from "./internal-knowledge-chunking.service.js";

import internalKnowledgeIndexConfig from "../../config/internal-knowledge-index.config.js";
import { getLlmFeatureRoute } from "../../../../infrastructure/llm-gateway/llm-gateway.config.js";
import { loadEmbeddingTokenizer } from "../../../../infrastructure/llm-gateway/utils/embedding-tokenizer.util.js";

import AiAnswer from "../../models/ai-answer.model.js";
import AiAnswerChunk from "../../models/ai-answer-chunk.model.js";
import AiAnswerChunkEmbedding from "../../models/ai-answer-chunk-embedding.model.js";
import AiAnswerIndexState from "../../models/ai-answer-index-state.model.js";
import QuestionVersion from "../../../question/models/question-version.model.js";

type AiAnswerIndexJobData = {
  aiAnswerId: string;
  contentHash: string;
  chunkerVersion: string;
  model: string;
  representationVersion: string;
};

type AiAnswerIndexResult =
  | { status: "READY"; chunkCount?: number; model?: string }
  | { status: "STALE" }
  | { status: "IN_PROGRESS"; retryAfterMs: number };

const AI_ANSWER_INDEX_LEASE_MS = 5 * 60 * 1000;
const AI_ANSWER_INDEX_HEARTBEAT_MS = 30 * 1000;
const AI_ANSWER_INDEX_MIN_RETRY_DELAY_MS = 1 * 1000;

const getIndexRetryDelayMs = (leaseExpiresAt?: Date) => {
  if (!leaseExpiresAt) return AI_ANSWER_INDEX_HEARTBEAT_MS;

  const remainingLeaseMs = leaseExpiresAt.getTime() - Date.now();

  return Math.max(
    AI_ANSWER_INDEX_MIN_RETRY_DELAY_MS,
    Math.min(remainingLeaseMs, AI_ANSWER_INDEX_HEARTBEAT_MS),
  );
};

const createContentHash = (title: string, body: string) =>
  createHash("sha256").update(`${title}\0${body}`).digest("hex");

const createAiAnswerIndexJobData = async (
  aiAnswerId: string,
): Promise<AiAnswerIndexJobData> => {
  const answer = await AiAnswer.findById(aiAnswerId)
    .select("questionId questionVersion body")
    .lean<{
      _id: Types.ObjectId;
      questionId: Types.ObjectId;
      questionVersion: number;
      body: string;
    }>();
  if (!answer) {
    throw new Error("Cannot enqueue an unknown AI Answer");
  }

  const questionVersion = await QuestionVersion.findOne({
    questionId: answer.questionId,
    version: answer.questionVersion,
  })
    .select("title")
    .lean<{ title: string }>();
  if (!questionVersion) {
    throw new Error("AI Answer question version was not found");
  }

  return {
    aiAnswerId,
    contentHash: createContentHash(questionVersion.title, answer.body),
    chunkerVersion: getInternalKnowledgeChunkerVersion({
      chunkTargetTokens: internalKnowledgeIndexConfig.chunkTargetTokens,
      chunkOverlapTokens: internalKnowledgeIndexConfig.chunkOverlapTokens,
    }),
    model: getLlmFeatureRoute("embeddings").primary.model,
    representationVersion: INTERNAL_KNOWLEDGE_EMBEDDING_REPRESENTATION_VERSION,
  };
};

const indexAiAnswer = async (
  jobData: AiAnswerIndexJobData,
): Promise<AiAnswerIndexResult> => {
  const { aiAnswerId } = jobData;
  if (!Types.ObjectId.isValid(aiAnswerId)) {
    throw new Error("AI Answer index job requires a valid aiAnswerId");
  }

  const answer = await AiAnswer.findById(aiAnswerId)
    .select("questionId questionVersion aiAnswerVersion body")
    .lean<{
      _id: Types.ObjectId;
      questionId: Types.ObjectId;
      questionVersion: number;
      aiAnswerVersion: number;
      body: string;
    }>();

  if (!answer)
    throw new Error("AI Answer index job references an unknown answer");

  const questionVersion = await QuestionVersion.findOne({
    questionId: answer.questionId,
    version: answer.questionVersion,
  })
    .select("title")
    .lean<{ title: string }>();

  if (!questionVersion) {
    throw new Error(
      "AI Answer index job references an unknown question version",
    );
  }

  const contentHash = createContentHash(questionVersion.title, answer.body);
  const chunkerVersion = getInternalKnowledgeChunkerVersion({
    chunkTargetTokens: internalKnowledgeIndexConfig.chunkTargetTokens,
    chunkOverlapTokens: internalKnowledgeIndexConfig.chunkOverlapTokens,
  });
  const model = getLlmFeatureRoute("embeddings").primary.model;

  if (
    contentHash !== jobData.contentHash ||
    chunkerVersion !== jobData.chunkerVersion ||
    model !== jobData.model ||
    INTERNAL_KNOWLEDGE_EMBEDDING_REPRESENTATION_VERSION !==
      jobData.representationVersion
  ) {
    return { status: "STALE" };
  }

  const stateIdentity = {
    answerId: answer._id,
    contentHash,
    chunkerVersion,
    model,
    representationVersion: INTERNAL_KNOWLEDGE_EMBEDDING_REPRESENTATION_VERSION,
  };
  const existingState = await AiAnswerIndexState.findOne(stateIdentity)
    .select("status indexingLeaseExpiresAt")
    .lean<{ status: string; indexingLeaseExpiresAt?: Date }>();

  if (existingState?.status === "READY") return { status: "READY" };

  if (
    existingState?.status === "PROCESSING" &&
    existingState.indexingLeaseExpiresAt &&
    existingState.indexingLeaseExpiresAt > new Date()
  ) {
    return {
      status: "IN_PROGRESS",
      retryAfterMs: getIndexRetryDelayMs(existingState.indexingLeaseExpiresAt),
    };
  }

  const leaseId = randomUUID();
  const now = new Date();
  const claimedState = await AiAnswerIndexState.findOneAndUpdate(
    {
      ...stateIdentity,
      $or: [
        { status: { $in: ["PENDING", "FAILED"] } },
        { status: "PROCESSING", indexingLeaseExpiresAt: { $lte: now } },
        { status: "PROCESSING", indexingLeaseExpiresAt: { $exists: false } },
      ],
    },
    {
      $set: {
        status: "PROCESSING",
        indexingLeaseId: leaseId,
        indexingLeaseExpiresAt: new Date(
          now.getTime() + AI_ANSWER_INDEX_LEASE_MS,
        ),
      },
      $unset: { indexingError: 1 },
      $setOnInsert: stateIdentity,
    },
    { upsert: !existingState, returnDocument: "after" },
  );

  if (!claimedState) {
    const currentState = await AiAnswerIndexState.findOne(stateIdentity)
      .select("status indexingLeaseExpiresAt")
      .lean<{ status: string; indexingLeaseExpiresAt?: Date }>();

    if (currentState?.status === "READY") return { status: "READY" };

    return {
      status: "IN_PROGRESS",
      retryAfterMs: getIndexRetryDelayMs(currentState?.indexingLeaseExpiresAt),
    };
  }

  const renewLease = async () => {
    const result = await AiAnswerIndexState.updateOne(
      { _id: claimedState._id, status: "PROCESSING", indexingLeaseId: leaseId },
      {
        $set: {
          indexingLeaseExpiresAt: new Date(
            Date.now() + AI_ANSWER_INDEX_LEASE_MS,
          ),
        },
      },
    );

    if (result.matchedCount !== 1) {
      throw new Error("AI Answer index lease was lost");
    }
  };
  const heartbeat = setInterval(() => {
    renewLease().catch((error: unknown) => {
      console.error("AI Answer index lease renewal failed:", error);
    });
  }, AI_ANSWER_INDEX_HEARTBEAT_MS);
  heartbeat.unref();

  try {
    const tokenizer = await loadEmbeddingTokenizer();
    const chunkInput = {
      questionTitle: questionVersion.title,
      answerBody: answer.body,
      tokenizer,
      settings: {
        chunkTargetTokens: internalKnowledgeIndexConfig.chunkTargetTokens,
        chunkOverlapTokens: internalKnowledgeIndexConfig.chunkOverlapTokens,
      },
    };
    const chunks = createInternalKnowledgeStructureAwareChunks(chunkInput);

    if (chunks.length === 0) {
      throw new Error("AI Answer produced no indexable chunks");
    }

    await renewLease();
    await AiAnswerChunk.bulkWrite(
      chunks.map((chunk) => ({
        updateOne: {
          filter: {
            answerId: answer._id,
            contentHash,
            chunkerVersion,
            chunkIndex: chunk.chunkIndex,
          },
          update: {
            $set: {
              questionId: answer.questionId,
              questionVersion: answer.questionVersion,
              aiAnswerVersion: answer.aiAnswerVersion,
              text: chunk.text,
              embeddingInput: chunk.embeddingInput,
              headingPath: chunk.headingPath,
              ...(chunk.codeFragment
                ? { codeFragment: chunk.codeFragment }
                : {}),
            },
            $setOnInsert: {
              answerId: answer._id,
              contentHash,
              chunkerVersion,
              chunkIndex: chunk.chunkIndex,
            },
            ...(chunk.codeFragment
              ? {}
              : { $unset: { codeFragment: 1 as const } }),
          },
          upsert: true,
        },
      })),
      { ordered: false },
    );

    const persistedChunks = await AiAnswerChunk.find({
      answerId: answer._id,
      contentHash,
      chunkerVersion,
      chunkIndex: { $lt: chunks.length },
    })
      .select("_id chunkIndex")
      .sort({ chunkIndex: 1 })
      .lean<{ _id: Types.ObjectId; chunkIndex: number }[]>();

    if (
      persistedChunks.length !== chunks.length ||
      persistedChunks.some(({ chunkIndex }, index) => chunkIndex !== index)
    ) {
      throw new Error("AI Answer chunk persistence was incomplete");
    }

    const embeddingResult = await createInternalKnowledgeEmbeddings(
      persistedChunks.map(({ _id, chunkIndex }) => ({
        ...chunks[chunkIndex],
        chunkId: String(_id),
      })),
      { assertLease: renewLease },
    );
    await renewLease();

    const chunkIds = persistedChunks.map(({ _id }) => _id);
    const embeddingCount = await AiAnswerChunkEmbedding.countDocuments({
      chunkId: { $in: chunkIds },
      model,
      representationVersion:
        INTERNAL_KNOWLEDGE_EMBEDDING_REPRESENTATION_VERSION,
    });

    if (embeddingCount !== chunks.length || !embeddingResult.dimensions) {
      throw new Error("AI Answer embedding persistence was incomplete");
    }

    const completion = await AiAnswerIndexState.updateOne(
      { _id: claimedState._id, status: "PROCESSING", indexingLeaseId: leaseId },
      {
        $set: {
          status: "READY",
          chunkCount: chunks.length,
          dimensions: embeddingResult.dimensions,
          indexedAt: new Date(),
        },
        $unset: {
          indexingLeaseId: 1,
          indexingLeaseExpiresAt: 1,
          indexingError: 1,
        },
      },
    );

    if (completion.matchedCount !== 1) {
      throw new Error("AI Answer index lease was lost");
    }

    return { status: "READY", chunkCount: chunks.length, model };
  } catch (error) {
    await AiAnswerIndexState.updateOne(
      { _id: claimedState._id, status: "PROCESSING", indexingLeaseId: leaseId },
      {
        $set: {
          status: "FAILED",
          indexingError: error instanceof Error ? error.message : String(error),
        },
        $unset: { indexingLeaseId: 1, indexingLeaseExpiresAt: 1 },
      },
    );
    throw error;
  } finally {
    clearInterval(heartbeat);
  }
};

export { createAiAnswerIndexJobData, indexAiAnswer };
export type { AiAnswerIndexJobData };
