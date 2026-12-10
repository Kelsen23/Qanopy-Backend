import { Worker } from "bullmq";

import { scheduleStaleSimilarQuestions } from "../services/similar-questions/similar-questions-scheduler.service.js";

import connectMongoDB from "../../../infrastructure/database/mongodb.config.js";
import { redisMessagingClientConnection } from "../../../infrastructure/redis/redis.config.js";

import { createWorkerEventHandlers } from "../../../infrastructure/queues/utils/shared.js";

import similarQuestionsSchedulerQueue from "../queues/similar-questions-scheduler.queue.js";

const schedulerIntervalMs = 15 * 60 * 1000;
const schedulerId = "similarQuestionsScheduler";
const schedulerJobName = "schedule-stale-similar-questions";

const startWorker = async () => {
  await connectMongoDB(process.env.MONGO_URI as string);

  await similarQuestionsSchedulerQueue.upsertJobScheduler(
    schedulerId,
    { every: schedulerIntervalMs },
    {
      name: schedulerJobName,
      data: {},
      opts: {
        removeOnComplete: 100,
        removeOnFail: 100,
      },
    },
  );

  const handlers = createWorkerEventHandlers("similarQuestionsScheduler");
  const worker = new Worker(
    "similarQuestionsSchedulerQueue",
    async (job) => {
      if (job.name !== schedulerJobName) {
        throw new Error(
          `Unexpected similar questions scheduler job: ${job.name}`,
        );
      }

      const result = await scheduleStaleSimilarQuestions();
      console.log("[similarQuestionsScheduler]", result);

      return result;
    },
    { connection: redisMessagingClientConnection },
  );

  worker.on("completed", handlers.completed);
  worker.on("failed", handlers.failed);
  worker.on("error", handlers.error);

  let isShuttingDown = false;
  const shutdown = async () => {
    if (isShuttingDown) return;
    isShuttingDown = true;

    try {
      await worker.close();
      await similarQuestionsSchedulerQueue.close();
    } catch (error) {
      console.error("Failed to stop similar questions scheduler:", error);
      process.exitCode = 1;
    }
  };

  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());
};

startWorker().catch((error) => {
  console.error("Failed to start similar questions scheduler:", error);
  process.exit(1);
});
