import { Worker } from "bullmq";

import processAiAnswerPlannerJob from "../services/planner/ai-answer-planner.service.js";

import connectMongoDB from "../../../infrastructure/database/mongodb.config.js";
import { redisMessagingClientConnection } from "../../../infrastructure/redis/redis.config.js";

import { createWorkerEventHandlers } from "../../../infrastructure/queues/utils/shared.js";

async function startWorker() {
  await connectMongoDB(process.env.MONGO_URI as string);

  const handlers = createWorkerEventHandlers("aiAnswerPlanner");

  const worker = new Worker(
    "aiAnswerPlanner",
    async (job) => {
      await processAiAnswerPlannerJob(job.data);
    },
    { connection: redisMessagingClientConnection, concurrency: 2 },
  );

  worker.on("completed", handlers.completed);
  worker.on("failed", handlers.failed);
  worker.on("error", handlers.error);
}

startWorker().catch((error) => {
  console.error("Failed to start AI Answer Planner worker:", error);
  process.exit(1);
});
