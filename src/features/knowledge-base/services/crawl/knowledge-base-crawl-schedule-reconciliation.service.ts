import { reconcileKnowledgeBaseCrawlSchedules } from "./knowledge-base-crawl-scheduler.service.js";
import { reconcilePendingKnowledgeBaseCrawlRuns } from "./knowledge-base-pending-crawl-reconciliation.service.js";

const scheduleReconciliationIntervalMs = 5 * 60 * 1000;

const startKnowledgeBaseCrawlScheduleReconciliation = async () => {
  let isReconciliationInProgress = false;

  const reconcileSchedules = async () => {
    if (isReconciliationInProgress) {
      return;
    }

    isReconciliationInProgress = true;

    try {
      const result = await reconcileKnowledgeBaseCrawlSchedules();
      const pendingCrawls = await reconcilePendingKnowledgeBaseCrawlRuns();

      console.log(
        "[knowledgeBaseCrawl] Crawl schedules and pending jobs reconciled:",
        { ...result, pendingCrawls },
      );
    } finally {
      isReconciliationInProgress = false;
    }
  };

  await reconcileSchedules();

  return setInterval(() => {
    reconcileSchedules().catch((error) => {
      console.error(
        "[knowledgeBaseCrawl] Schedule reconciliation failed:",
        error,
      );
    });
  }, scheduleReconciliationIntervalMs);
};

export { startKnowledgeBaseCrawlScheduleReconciliation };
