import { Worker } from "bullmq";

import processNotificationJob from "../services/worker/notification.service.js";

import connectMongoDB from "../../../infrastructure/database/mongodb.config.js";
import { redisMessagingClientConnection } from "../../../infrastructure/redis/redis.config.js";

import { createWorkerEventHandlers } from "../../../infrastructure/queues/utils/shared.js";

async function startWorker() {
  await connectMongoDB(process.env.MONGO_URI as string);
  console.log("Mongo connected, starting notification worker...");

  const handlers = createWorkerEventHandlers("notification");

  const worker = new Worker(
    "notificationQueue",
    async (job) => {
      await processNotificationJob(job.data);
    },
    {
      connection: redisMessagingClientConnection,
      concurrency: 15,
      limiter: { max: 15, duration: 1000 },
    },
  );

  worker.on("completed", handlers.completed);
  worker.on("failed", handlers.failed);
  worker.on("error", handlers.error);
}

startWorker().catch((error) => {
  console.error("Failed to start notification worker:", error);
  process.exit(1);
});
