import { beforeEach, describe, expect, it, vi } from "vitest";

const { findRevisions, updateRevision, getJob, addJob, removeJob } = vi.hoisted(
  () => ({
    findRevisions: vi.fn(),
    updateRevision: vi.fn(),
    getJob: vi.fn(),
    addJob: vi.fn(),
    removeJob: vi.fn(),
  }),
);

vi.mock(
  "../../../../../../src/features/knowledge-base/models/knowledge-document-revision.model.js",
  () => ({ default: { find: findRevisions, updateOne: updateRevision } }),
);
vi.mock(
  "../../../../../../src/features/knowledge-base/queues/knowledge-base-index.queue.js",
  () => ({ default: { getJob, add: addJob } }),
);

import { reconcilePendingKnowledgeBaseIndexJobs } from "../../../../../../src/features/knowledge-base/services/indexing/knowledge-base-index-handoff-reconciliation.service.js";

describe("Knowledge Base index handoff reconciliation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    updateRevision.mockResolvedValue({ modifiedCount: 1 });
    addJob.mockResolvedValue(undefined);
    removeJob.mockResolvedValue(undefined);
  });

  it("reclaims expired indexing revisions and replaces their failed queue jobs", async () => {
    const revision = {
      _id: { toString: () => "revision-id" },
      documentId: { toString: () => "document-id" },
    };

    findRevisions
      .mockReturnValueOnce(createQuery([revision]))
      .mockReturnValueOnce(createQuery([revision]));

    getJob.mockResolvedValue({
      getState: vi.fn().mockResolvedValue("failed"),
      remove: removeJob,
    });

    const result = await reconcilePendingKnowledgeBaseIndexJobs();

    expect(updateRevision).toHaveBeenCalledWith(
      expect.objectContaining({
        _id: revision._id,
        status: "INDEXING",
      }),
      {
        $set: { status: "PENDING" },
        $unset: { indexingLeaseId: 1, indexingLeaseExpiresAt: 1 },
      },
    );

    expect(removeJob).toHaveBeenCalledOnce();
    expect(addJob).toHaveBeenCalledWith(
      "index-revision",
      { documentId: "document-id", revisionId: "revision-id" },
      { jobId: "knowledgeBaseIndex-revision-id", removeOnComplete: true },
    );

    expect(result).toEqual({
      pendingRevisions: 1,
      recoveredRevisions: 1,
      queuedJobs: 1,
    });
  });

  it("leaves a currently active queue job in place", async () => {
    const revision = {
      _id: { toString: () => "revision-id" },
      documentId: { toString: () => "document-id" },
    };

    findRevisions
      .mockReturnValueOnce(createQuery([]))
      .mockReturnValueOnce(createQuery([revision]));

    getJob.mockResolvedValue({
      getState: vi.fn().mockResolvedValue("active"),
      remove: removeJob,
    });

    const result = await reconcilePendingKnowledgeBaseIndexJobs();

    expect(removeJob).not.toHaveBeenCalled();
    expect(addJob).not.toHaveBeenCalled();
    expect(result.queuedJobs).toBe(0);
  });
});

const createQuery = (revisions: unknown[]) => ({
  select: () => ({ lean: async () => revisions }),
});
