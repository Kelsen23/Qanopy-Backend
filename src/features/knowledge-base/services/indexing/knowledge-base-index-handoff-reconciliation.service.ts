import KnowledgeDocumentRevision from "../../models/knowledge-document-revision.model.js";
import knowledgeBaseIndexQueue from "../../queues/knowledge-base-index.queue.js";

const reconcilePendingKnowledgeBaseIndexJobs = async () => {
  const pendingRevisions = await KnowledgeDocumentRevision.find({
    status: "PENDING",
  })
    .select("_id documentId")
    .lean();

  for (const revision of pendingRevisions) {
    const documentId = revision.documentId.toString();
    const revisionId = revision._id.toString();

    await knowledgeBaseIndexQueue.add(
      "index-revision",
      { documentId, revisionId },
      {
        jobId: `knowledgeBaseIndex-${revisionId}`,
        removeOnComplete: true,
      },
    );
  }

  return {
    pendingRevisions: pendingRevisions.length,
    queuedJobs: pendingRevisions.length,
  };
};

export { reconcilePendingKnowledgeBaseIndexJobs };
