import { Worker } from "bullmq";
import { fileURLToPath } from "node:url";

import { cleanupAllExpiredUnverifiedUsers } from "../services/unverified-account-cleanup.service.js";

import { redisMessagingClientConnection } from "../../../infrastructure/redis/redis.config.js";

import { createWorkerEventHandlers } from "../../../infrastructure/queues/utils/shared.js";

import unverifiedAccountCleanupQueue from "../queues/unverified-account-cleanup.queue.js";

const CLEANUP_JOB_NAME = "CLEANUP_EXPIRED_UNVERIFIED_ACCOUNTS";
const CLEANUP_REPEAT_EVERY_MS = 60 * 60 * 1000;

const workerFilePath = fileURLToPath(import.meta.url);
const handlers = createWorkerEventHandlers("unverifiedAccountCleanup");

async function startUnverifiedAccountCleanupWorker() {
  const initialCleanedCount = await cleanupAllExpiredUnverifiedUsers();
  console.log("[unverifiedAccountCleanup:init]", { initialCleanedCount });

  await unverifiedAccountCleanupQueue.add(
    CLEANUP_JOB_NAME,
    {},
    {
      repeat: { every: CLEANUP_REPEAT_EVERY_MS },
      removeOnComplete: true,
      removeOnFail: false,
      jobId: "cleanup-expired-unverified-accounts",
    },
  );

  console.log("Starting unverified account cleanup worker...");

  const worker = new Worker(
    "unverifiedAccountCleanupQueue",
    async (job) => {
      if (job.name !== CLEANUP_JOB_NAME) {
        return;
      }

      const cleanedCount = await cleanupAllExpiredUnverifiedUsers();

      console.log("[unverifiedAccountCleanup]", { cleanedCount });

      return cleanedCount;
    },
    {
      connection: redisMessagingClientConnection,
      concurrency: 1,
      limiter: {
        max: 1,
        duration: 1000,
      },
    },
  );

  worker.on("completed", handlers.completed);
  worker.on("failed", handlers.failed);
  worker.on("error", handlers.error);

  return worker;
}

const isDirectRun = process.argv[1] === workerFilePath;

if (isDirectRun) {
  void startUnverifiedAccountCleanupWorker().catch((error) => {
    console.error("Failed to start unverified account cleanup worker:", error);
    process.exit(1);
  });
}

export {
  CLEANUP_JOB_NAME,
  CLEANUP_REPEAT_EVERY_MS,
  startUnverifiedAccountCleanupWorker,
};
