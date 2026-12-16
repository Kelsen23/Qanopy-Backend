import { randomUUID } from "node:crypto";
import mongoose, { Types } from "mongoose";

import type { KnowledgeBaseIndexJobData } from "../../knowledge-base-index.type.js";

import {
  createDenseEmbeddingsForChunks,
  knowledgeBaseDenseRepresentationVersion,
} from "./knowledge-base-dense-embedding.service.js";
import { createKnowledgeBaseChunks } from "./knowledge-base-chunking.service.js";

import knowledgeBaseIndexConfig from "../../config/knowledge-base-index.config.js";
import { getLlmFeatureRoute } from "../../../../infrastructure/llm-gateway/llm-gateway.config.js";

import { loadEmbeddingTokenizer } from "../../../../infrastructure/llm-gateway/utils/embedding-tokenizer.util.js";

import KnowledgeChunk from "../../models/knowledge-chunk.model.js";
import KnowledgeChunkEmbedding from "../../models/knowledge-chunk-embedding.model.js";
import KnowledgeDocument from "../../models/knowledge-document.model.js";
import KnowledgeDocumentRevision from "../../models/knowledge-document-revision.model.js";

type IndexingRevision = {
  _id: Types.ObjectId;
  documentId: Types.ObjectId;
  sourceId: Types.ObjectId;
  canonicalUrl: string;
  title: string;
  publisher: string;
  sourceType: "OFFICIAL_DOCS" | "THIRD_PARTY";
  technology?: string;
  versions: string[];
  content: unknown;
  status: string;
};

const KNOWLEDGE_BASE_INDEX_LEASE_DURATION_MS = 5 * 60 * 1000;
const KNOWLEDGE_BASE_INDEX_LEASE_HEARTBEAT_MS = 30 * 1000;

const indexKnowledgeBaseRevision = async ({
  documentId,
  revisionId,
}: KnowledgeBaseIndexJobData) => {
  const indexingLeaseId = randomUUID();
  const now = new Date();
  const revision = await KnowledgeDocumentRevision.findOneAndUpdate(
    {
      _id: revisionId,
      documentId,
      $or: [
        { status: { $in: ["PENDING", "FAILED"] } },
        {
          status: "INDEXING",
          indexingLeaseExpiresAt: { $lte: now },
        },
        { status: "INDEXING", indexingLeaseExpiresAt: { $exists: false } },
      ],
    },
    {
      $set: {
        status: "INDEXING",
        indexingLeaseId,
        indexingLeaseExpiresAt: new Date(
          now.getTime() + KNOWLEDGE_BASE_INDEX_LEASE_DURATION_MS,
        ),
      },
      $unset: { indexingError: 1 },
    },
    { returnDocument: "after" },
  )
    .select(
      "_id documentId sourceId canonicalUrl title publisher sourceType technology versions content status",
    )
    .lean<IndexingRevision>();

  if (!revision) {
    const existingRevision = await KnowledgeDocumentRevision.findOne({
      _id: revisionId,
      documentId,
    })
      .select("status indexingLeaseExpiresAt")
      .lean<{ status: string }>();

    if (!existingRevision) {
      throw new Error(
        "Knowledge Base index job references an unknown revision",
      );
    }

    return {
      status:
        existingRevision.status === "INDEXING"
          ? "IN_PROGRESS"
          : existingRevision.status,
    };
  }

  let leaseError: Error | undefined;
  const renewIndexingLease = async () => {
    if (leaseError) throw leaseError;

    const result = await KnowledgeDocumentRevision.updateOne(
      { _id: revisionId, status: "INDEXING", indexingLeaseId },
      {
        $set: {
          indexingLeaseExpiresAt: new Date(
            Date.now() + KNOWLEDGE_BASE_INDEX_LEASE_DURATION_MS,
          ),
        },
      },
    );

    if (result.matchedCount !== 1) {
      leaseError = new Error("Knowledge Base index lease was lost");
      throw leaseError;
    }
  };
  const heartbeat = setInterval(() => {
    renewIndexingLease().catch((error) => {
      leaseError = error instanceof Error ? error : new Error(String(error));
    });
  }, KNOWLEDGE_BASE_INDEX_LEASE_HEARTBEAT_MS);
  heartbeat.unref();

  try {
    const document = await KnowledgeDocument.findOne({
      _id: documentId,
      desiredRevisionId: revisionId,
      status: { $ne: "REMOVED" },
    })
      .select("_id")
      .lean();

    if (!document) {
      await KnowledgeDocumentRevision.updateOne(
        { _id: revisionId, status: "INDEXING", indexingLeaseId },
        {
          $set: { status: "SUPERSEDED" },
          $unset: { indexingLeaseId: 1, indexingLeaseExpiresAt: 1 },
        },
      );

      return { status: "SUPERSEDED" };
    }

    const tokenizer = await loadEmbeddingTokenizer();
    const chunks = createKnowledgeBaseChunks({
      title: revision.title,
      content: revision.content,
      tokenizer,
    });

    if (chunks.length === 0) {
      throw new Error("Knowledge Base revision produced no indexable chunks");
    }

    await renewIndexingLease();

    const chunkOperations = chunks.map((chunk) => ({
      updateOne: {
        filter: {
          revisionId: new Types.ObjectId(revisionId),
          chunkerVersion: chunk.chunkerVersion,
          chunkIndex: chunk.chunkIndex,
        },
        update: {
          $set: {
            documentId: revision.documentId,
            sourceId: revision.sourceId,
            chunkHash: chunk.chunkHash,
            text: chunk.text,
            headingPath: chunk.headingPath,
            contentType: chunk.contentType,
            ...(chunk.codeFragment ? { codeFragment: chunk.codeFragment } : {}),
            canonicalUrl: revision.canonicalUrl,
            title: revision.title,
            publisher: revision.publisher,
            sourceType: revision.sourceType,
            technology: revision.technology,
            versions: revision.versions,
          },
          $setOnInsert: {
            revisionId: new Types.ObjectId(revisionId),
            chunkIndex: chunk.chunkIndex,
            chunkerVersion: chunk.chunkerVersion,
          },
          ...(chunk.codeFragment
            ? {}
            : { $unset: { codeFragment: 1 as const } }),
        },
        upsert: true,
      },
    }));

    await KnowledgeChunk.bulkWrite(chunkOperations, { ordered: false });
    await renewIndexingLease();

    const persistedChunks = await KnowledgeChunk.find({
      revisionId,
      chunkerVersion: chunks[0].chunkerVersion,
      chunkIndex: { $lt: chunks.length },
    })
      .select("_id chunkIndex")
      .sort({ chunkIndex: 1 })
      .lean<{ _id: Types.ObjectId; chunkIndex: number }[]>();

    if (
      persistedChunks.length !== chunks.length ||
      persistedChunks.some((chunk, index) => chunk.chunkIndex !== index)
    ) {
      throw new Error("Knowledge Base chunk persistence was incomplete");
    }

    const chunkDrafts = persistedChunks.map((persistedChunk) => ({
      ...chunks[persistedChunk.chunkIndex],
      chunkId: String(persistedChunk._id),
    }));
    const embeddingResult = await createDenseEmbeddingsForChunks(
      chunkDrafts,
      knowledgeBaseIndexConfig.embeddingBatchSize,
    );
    await renewIndexingLease();
    const embeddingCount = await countDenseEmbeddings(chunkDrafts);

    if (embeddingCount !== chunks.length) {
      throw new Error(
        "Knowledge Base dense embedding persistence was incomplete",
      );
    }

    const activation = await activateRevision(revision, indexingLeaseId);

    return {
      ...activation,
      chunks: chunks.length,
      embeddingsGenerated: embeddingResult.generated,
      embeddingsReused: embeddingResult.reused,
      model: embeddingResult.model,
    };
  } catch (error) {
    await KnowledgeDocumentRevision.updateOne(
      { _id: revisionId, status: "INDEXING", indexingLeaseId },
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

const countDenseEmbeddings = async (chunks: Array<{ chunkId: string }>) =>
  KnowledgeChunkEmbedding.countDocuments({
    chunkId: { $in: chunks.map(({ chunkId }) => chunkId) },
    model: getLlmFeatureRoute("embeddings").primary.model,
    representationVersion: knowledgeBaseDenseRepresentationVersion,
  });

const activateRevision = async (
  revision: IndexingRevision,
  indexingLeaseId: string,
) => {
  const session = await mongoose.startSession();

  try {
    const result = await session.withTransaction(async () => {
      const document = await KnowledgeDocument.findOne({
        _id: revision.documentId,
        desiredRevisionId: revision._id,
        status: { $ne: "REMOVED" },
      }).session(session);

      const currentRevision = await KnowledgeDocumentRevision.findOne({
        _id: revision._id,
        status: "INDEXING",
        indexingLeaseId,
      }).session(session);

      if (!currentRevision) return { status: "SKIPPED" };

      if (!document) {
        currentRevision.status = "SUPERSEDED";
        currentRevision.indexedAt = new Date();
        await currentRevision.save({ session });

        return { status: "SUPERSEDED" };
      }

      const previousRevisionId =
        document.activeRevisionId as Types.ObjectId | null;

      if (
        previousRevisionId &&
        String(previousRevisionId) !== String(revision._id)
      ) {
        await KnowledgeDocumentRevision.updateOne(
          { _id: previousRevisionId, status: "ACTIVE" },
          { $set: { status: "SUPERSEDED" } },
          { session },
        );
      }

      currentRevision.status = "ACTIVE";
      currentRevision.indexedAt = new Date();
      currentRevision.indexingError = undefined;
      currentRevision.indexingLeaseId = undefined;
      currentRevision.indexingLeaseExpiresAt = undefined;
      await currentRevision.save({ session });

      document.activeRevisionId = revision._id;
      document.status = "ACTIVE";
      await document.save({ session });

      return { status: "ACTIVE" };
    });

    return result ?? { status: "SKIPPED" };
  } finally {
    await session.endSession();
  }
};

export { indexKnowledgeBaseRevision };
