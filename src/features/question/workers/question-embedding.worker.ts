import { Worker } from "bullmq";

import processQuestionEmbeddingJob from "../services/worker/question-embedding.service.js";

import connectMongoDB from "../../../infrastructure/database/mongodb.config.js";
import { redisMessagingClientConnection } from "../../../infrastructure/redis/redis.config.js";

import { createWorkerEventHandlers } from "../../../infrastructure/queues/utils/shared.js";

async function startWorker() {
  await connectMongoDB(process.env.MONGO_URI as string);

  const handlers = createWorkerEventHandlers("questionEmbedding");

  const worker = new Worker(
    "questionEmbeddingQueue",
    async (job) => {
      await processQuestionEmbeddingJob(job.data);
    },
    {
      connection: redisMessagingClientConnection,
      concurrency: 10,
      limiter: { max: 20, duration: 1000 },
    },
  );

  worker.on("completed", handlers.completed);
  worker.on("failed", handlers.failed);
  worker.on("error", handlers.error);
}

startWorker().catch((err) => {
  console.error("Failed to start embedding worker:", err);
  process.exit(1);
});
