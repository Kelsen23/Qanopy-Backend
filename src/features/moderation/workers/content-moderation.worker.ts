import { Worker } from "bullmq";
import { fileURLToPath } from "node:url";

import processContent from "../services/ai/process-content.service.js";

import connectMongoDB from "../../../infrastructure/database/mongodb.config.js";
import { redisMessagingClientConnection } from "../../../infrastructure/redis/redis.config.js";

import {
  assertContentModerationJobName,
  getModerationRevisionFromJob,
} from "../utils/shared.js";
import { createWorkerEventHandlers } from "../../../infrastructure/queues/utils/shared.js";

const workerFilePath = fileURLToPath(import.meta.url);

async function startContentModerationWorker() {
  await connectMongoDB(process.env.MONGO_URI as string);
  console.log("Mongo connected, starting content moderation worker...");

  const worker = new Worker(
    "contentModerationQueue",
    async (job) => {
      try {
        const contentType = assertContentModerationJobName(job.name);
        const { contentId, version, moderationRevision } = job.data;

        await processContent(
          contentId,
          contentType,
          getModerationRevisionFromJob(contentType, {
            version,
            moderationRevision,
          }),
        );
      } catch (error) {
        console.error("Error processing moderation report:", error);
        throw error;
      }
    },
    {
      connection: redisMessagingClientConnection,
      concurrency: 3,
      limiter: { max: 7, duration: 1000 },
    },
  );

  const handlers = createWorkerEventHandlers("contentModeration");
  worker.on("completed", handlers.completed);
  worker.on("failed", handlers.failed);
  worker.on("error", handlers.error);

  return worker;
}

const isDirectRun = process.argv[1] === workerFilePath;

if (isDirectRun) {
  void startContentModerationWorker().catch((error) => {
    console.error("Failed to start moderation worker:", error);
    process.exit(1);
  });
}

export { startContentModerationWorker };
