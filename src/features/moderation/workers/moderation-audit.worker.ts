import { Worker } from "bullmq";
import { fileURLToPath } from "node:url";

import processModerationAuditJob from "../services/worker/moderation-audit.service.js";

import connectMongoDB from "../../../infrastructure/database/mongodb.config.js";
import { redisMessagingClientConnection } from "../../../infrastructure/redis/redis.config.js";

import { createWorkerEventHandlers } from "../../../infrastructure/queues/utils/shared.js";

const workerFilePath = fileURLToPath(import.meta.url);

async function startModerationAuditWorker() {
  await connectMongoDB(process.env.MONGO_URI as string);
  console.log("Mongo connected, starting moderation audit worker...");

  const worker = new Worker(
    "moderationAuditQueue",
    async (job) => {
      await processModerationAuditJob(job.data);
    },
    {
      connection: redisMessagingClientConnection,
      concurrency: 15,
      limiter: { max: 15, duration: 1000 },
    },
  );

  const handlers = createWorkerEventHandlers("moderationAudit");
  worker.on("completed", handlers.completed);
  worker.on("failed", handlers.failed);
  worker.on("error", handlers.error);

  return worker;
}

const isDirectRun = process.argv[1] === workerFilePath;

if (isDirectRun) {
  void startModerationAuditWorker().catch((error) => {
    console.error("Failed to start moderation audit worker:", error);
    process.exit(1);
  });
}

export { startModerationAuditWorker };
