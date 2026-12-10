import KnowledgeDocumentRevision from "../../models/knowledge-document-revision.model.js";
import knowledgeBaseIndexQueue from "../../queues/knowledge-base-index.queue.js";

const requeueKnowledgeBaseIndexJob = async (
  documentId: string,
  revisionId: string,
) => {
  const jobId = `knowledgeBaseIndex-${revisionId}`;
  const existingJob = await knowledgeBaseIndexQueue.getJob(jobId);

  if (existingJob) {
    const state = await existingJob.getState();
    if (state === "failed" || state === "completed") {
      await existingJob.remove();
    } else {
      return false;
    }
  }

  await knowledgeBaseIndexQueue.add(
    "index-revision",
    { documentId, revisionId },
    { jobId, removeOnComplete: true },
  );

  return true;
};

const reconcilePendingKnowledgeBaseIndexJobs = async () => {
  const now = new Date();
  const expiredIndexingFilter = {
    status: "INDEXING",
    $or: [
      { indexingLeaseExpiresAt: { $lte: now } },
      { indexingLeaseExpiresAt: { $exists: false } },
    ],
  };
  const expiredIndexingRevisions = await KnowledgeDocumentRevision.find(
    expiredIndexingFilter,
  )
    .select("_id documentId indexingLeaseExpiresAt")
    .lean();
  let recoveredRevisions = 0;

  for (const revision of expiredIndexingRevisions) {
    const result = await KnowledgeDocumentRevision.updateOne(
      {
        _id: revision._id,
        status: "INDEXING",
        $or: [
          { indexingLeaseExpiresAt: { $lte: now } },
          { indexingLeaseExpiresAt: { $exists: false } },
        ],
      },
      {
        $set: { status: "PENDING" },
        $unset: { indexingLeaseId: 1, indexingLeaseExpiresAt: 1 },
      },
    );

    if (result.modifiedCount === 1) recoveredRevisions += 1;
  }

  const pendingRevisions = await KnowledgeDocumentRevision.find({
    status: "PENDING",
  })
    .select("_id documentId")
    .lean();

  let queuedJobs = 0;
  for (const revision of pendingRevisions) {
    const documentId = revision.documentId.toString();
    const revisionId = revision._id.toString();

    if (await requeueKnowledgeBaseIndexJob(documentId, revisionId)) {
      queuedJobs += 1;
    }
  }

  return {
    pendingRevisions: pendingRevisions.length,
    recoveredRevisions,
    queuedJobs,
  };
};

export { reconcilePendingKnowledgeBaseIndexJobs, requeueKnowledgeBaseIndexJob };
