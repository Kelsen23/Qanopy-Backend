import { reconcilePendingKnowledgeBaseIndexJobs } from "./knowledgeBaseIndexHandoffReconciliation.service.js";

const reconciliationIntervalMs = 5 * 60 * 1000;

const startKnowledgeBaseIndexReconciliation = async () => {
  let reconciliationInProgress = false;

  const reconcilePendingJobs = async () => {
    if (reconciliationInProgress) return;

    reconciliationInProgress = true;

    try {
      const result = await reconcilePendingKnowledgeBaseIndexJobs();
      console.log("[knowledgeBaseIndex] Pending revisions reconciled:", result);
    } finally {
      reconciliationInProgress = false;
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
