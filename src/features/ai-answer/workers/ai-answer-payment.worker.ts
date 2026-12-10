import { Worker } from "bullmq";

import processAiAnswerPayment from "../services/payment/ai-answer-payment.service.js";

import connectMongoDB from "../../../infrastructure/database/mongodb.config.js";
import { redisMessagingClientConnection } from "../../../infrastructure/redis/redis.config.js";

import { createWorkerEventHandlers } from "../../../infrastructure/queues/utils/shared.js";

async function startWorker() {
  await connectMongoDB(process.env.MONGO_URI as string);

  const handlers = createWorkerEventHandlers("aiAnswerPayment");
  const worker = new Worker(
    "aiAnswerPayment",
    async (job) => {
      await processAiAnswerPayment(job.data);
    },
    { connection: redisMessagingClientConnection, concurrency: 2 },
  );

  worker.on("completed", handlers.completed);
  worker.on("failed", handlers.failed);
  worker.on("error", handlers.error);
}

startWorker().catch((error) => {
  console.error("Failed to start AI Answer payment worker:", error);
  process.exit(1);
});
