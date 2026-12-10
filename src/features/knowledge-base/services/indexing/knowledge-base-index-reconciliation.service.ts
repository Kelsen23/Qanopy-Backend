import { reconcilePendingKnowledgeBaseIndexJobs } from "./knowledge-base-index-handoff-reconciliation.service.js";

const reconciliationIntervalMs = 5 * 60 * 1000;

const startKnowledgeBaseIndexReconciliation = async () => {
  let isReconciliationInProgress = false;

  const reconcilePendingJobs = async () => {
    if (isReconciliationInProgress) return;

    isReconciliationInProgress = true;

    try {
      const result = await reconcilePendingKnowledgeBaseIndexJobs();
      console.log("[knowledgeBaseIndex] Pending revisions reconciled:", result);
    } finally {
      isReconciliationInProgress = false;
    }
  };

  await reconcilePendingJobs();

  return setInterval(() => {
    reconcilePendingJobs().catch((error) => {
      console.error("[knowledgeBaseIndex] Reconciliation failed:", error);
    });
  }, reconciliationIntervalMs);
};

export { startKnowledgeBaseIndexReconciliation };
