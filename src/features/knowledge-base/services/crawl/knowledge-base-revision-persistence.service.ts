import { createHash } from "node:crypto";
import mongoose, { Types, type ClientSession } from "mongoose";

import type { KnowledgeBaseCrawlSource } from "../../knowledge-base-crawl.type.js";

import { requeueKnowledgeBaseIndexJob } from "../indexing/knowledge-base-index-handoff-reconciliation.service.js";

import type { extractKnowledgeContent } from "../../utils/knowledge-base-content-extraction.util.js";

import KnowledgeChunk from "../../models/knowledge-chunk.model.js";
import KnowledgeDocument from "../../models/knowledge-document.model.js";
import KnowledgeDocumentRevision from "../../models/knowledge-document-revision.model.js";
import KnowledgeSource from "../../models/knowledge-source.model.js";

type ExtractedKnowledgePage = ReturnType<typeof extractKnowledgeContent>;

const persistExtractedPage = async (
  source: KnowledgeBaseCrawlSource,
  canonicalUrl: string,
  extracted: ExtractedKnowledgePage,
  leaseToken: string,
) => {
  const sourceId = source._id.toString();
  const urlHash = hash(canonicalUrl);
  const session = await mongoose.startSession();

  let transactionResult:
    | {
        changed: boolean;
        document: InstanceType<typeof KnowledgeDocument>;
        revisionId?: string;
      }
    | undefined;

  try {
    transactionResult = await session.withTransaction(async () => {
      await fenceCrawlLease(sourceId, leaseToken, session);

      let document = await KnowledgeDocument.findOne({
        sourceId,
        urlHash,
      }).session(session);

      if (!document) {
        document = new KnowledgeDocument({
          sourceId,
          canonicalUrl,
          urlHash,
          title: extracted.title,
          publisher: source.publisher,
          sourceType: source.sourceType,
          technology: source.technology,
          versions: source.versions,
          status: "DISABLED",
        });
        await document.save({ session });
      }

      const status = getRestoredDocumentStatus(
        document.status,
        document.activeRevisionId,
      );

      Object.assign(document, {
        canonicalUrl,
        status,
        title: extracted.title,
        publisher: source.publisher,
        sourceType: source.sourceType,
        technology: source.technology,
        versions: source.versions,
        lastSeenAt: new Date(),
        lastCrawledAt: new Date(),
        missingSince: undefined,
        missingConfirmationCount: 0,
        lastMissingRunId: undefined,
      });

      const existingRevision = await KnowledgeDocumentRevision.findOne({
        documentId: document._id,
        contentHash: extracted.contentHash,
      }).session(session);

      if (existingRevision) {
        Object.assign(existingRevision, {
          canonicalUrl,
          title: extracted.title,
          publisher: source.publisher,
          sourceType: source.sourceType,
          technology: source.technology,
          versions: source.versions,
        });
        await existingRevision.save({ session });

        await KnowledgeChunk.updateMany(
          { revisionId: existingRevision._id },
          {
            $set: {
              canonicalUrl,
              title: extracted.title,
              publisher: source.publisher,
              sourceType: source.sourceType,
              technology: source.technology,
              versions: source.versions,
            },
          },
          { session },
        );

        document.desiredRevisionId = existingRevision._id;

        const isActiveRevision =
          String(document.activeRevisionId) === String(existingRevision._id);

        if (isActiveRevision) {
          document.status = "ACTIVE";
          await document.save({ session });
          return { changed: false, document };
        }

        if (existingRevision.status === "FAILED") {
          existingRevision.status = "PENDING";
          existingRevision.indexingError = undefined;
          await existingRevision.save({ session });
        } else if (
          !["PENDING", "INDEXING"].includes(existingRevision.status as string)
        ) {
          existingRevision.status = "PENDING";
          await existingRevision.save({ session });
        }

        await document.save({ session });
        return {
          changed: true,
          document,
          revisionId: existingRevision._id.toString(),
        };
      }

      const revision = await createPendingRevision(
        source,
        new Types.ObjectId(String(document._id)),
        sourceId,
        canonicalUrl,
        extracted,
        session,
      );

      const revisionId = revision._id.toString();
      document.desiredRevisionId = new Types.ObjectId(revisionId);
      await document.save({ session });

      return { changed: true, document, revisionId };
    });
  } finally {
    await session.endSession();
  }

  if (!transactionResult) {
    throw new Error(
      "Knowledge Base page persistence transaction did not complete",
    );
  }

  if (transactionResult.revisionId) {
    await enqueueRevisionIndexing(
      transactionResult.document._id.toString(),
      transactionResult.revisionId,
    );
  }

  return {
    changed: transactionResult.changed,
    document: transactionResult.document,
  };
};

const fenceCrawlLease = async (
  sourceId: string,
  leaseToken: string,
  session: ClientSession,
) => {
  const result = await KnowledgeSource.updateOne(
    {
      _id: sourceId,
      "crawlExecution.leaseToken": leaseToken,
      "crawlExecution.leaseExpiresAt": { $gt: new Date() },
    },
    { $inc: { "crawlExecution.fenceVersion": 1 } },
    { session },
  );

  if (result.matchedCount !== 1) {
    throw new Error(`Crawl lease lost for Knowledge Source ${sourceId}`);
  }
};

const markKnowledgeDocumentsVerificationAttempted = async (
  sourceId: string,
  documentIds: string[],
  leaseToken: string,
) => {
  if (documentIds.length === 0) {
    return;
  }

  const session = await mongoose.startSession();

  try {
    await session.withTransaction(async () => {
      await fenceCrawlLease(sourceId, leaseToken, session);

      await KnowledgeDocument.updateMany(
        {
          _id: { $in: documentIds },
          sourceId,
          status: { $in: ["ACTIVE", "MISSING_PENDING_VERIFICATION"] },
        },
        { $set: { lastCrawledAt: new Date() } },
        { session },
      );
    });
  } finally {
    await session.endSession();
  }
};

const getRestoredDocumentStatus = (
  status: unknown,
  activeRevisionId: unknown,
) => {
  if (status !== "MISSING_PENDING_VERIFICATION" && status !== "REMOVED") {
    return status;
  }

  return activeRevisionId ? "ACTIVE" : "DISABLED";
};

const createPendingRevision = async (
  source: KnowledgeBaseCrawlSource,
  documentId: Types.ObjectId,
  sourceId: string,
  canonicalUrl: string,
  extracted: ExtractedKnowledgePage,
  session: ClientSession,
): Promise<{ _id: Types.ObjectId }> => {
  const latestRevision = await KnowledgeDocumentRevision.findOne({ documentId })
    .sort({ revisionNumber: -1 })
    .select("revisionNumber")
    .session(session)
    .lean();

  const revisionNumber = (latestRevision?.revisionNumber ?? 0) + 1;

  const revision = new KnowledgeDocumentRevision({
    documentId,
    sourceId,
    revisionNumber,
    canonicalUrl,
    title: extracted.title,
    publisher: source.publisher,
    sourceType: source.sourceType,
    technology: source.technology,
    versions: source.versions,
    retrievedAt: new Date(),
    contentHash: extracted.contentHash,
    extractionVersion: "html-blocks-v2",
    content: extracted.blocks,
    plainText: extracted.plainText,
    status: "PENDING",
  });

  await revision.save({ session });

  return revision;
};

const enqueueRevisionIndexing = async (
  documentId: string,
  revisionId: string,
) => requeueKnowledgeBaseIndexJob(documentId, revisionId);

const markKnowledgeDocumentMissing = async (
  sourceId: string,
  url: string,
  runId: string,
  leaseToken: string,
) => {
  const session = await mongoose.startSession();

  try {
    await session.withTransaction(async () => {
      await fenceCrawlLease(sourceId, leaseToken, session);

      const document = await KnowledgeDocument.findOne({
        sourceId,
        urlHash: hash(url),
      }).session(session);

      if (!document || document.status === "REMOVED") {
        return;
      }

      if (document.lastMissingRunId !== runId) {
        document.missingConfirmationCount =
          Number(document.missingConfirmationCount ?? 0) + 1;
        document.lastMissingRunId = runId;
      }

      document.missingSince ??= new Date();

      document.status =
        Number(document.missingConfirmationCount) >= 2
          ? "REMOVED"
          : "MISSING_PENDING_VERIFICATION";
      document.lastCrawledAt = new Date();
      await document.save({ session });
    });
  } finally {
    await session.endSession();
  }
};

const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");

export {
  markKnowledgeDocumentMissing,
  markKnowledgeDocumentsVerificationAttempted,
  persistExtractedPage,
};
