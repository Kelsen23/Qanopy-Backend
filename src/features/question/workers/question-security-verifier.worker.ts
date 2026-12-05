import { Worker } from "bullmq";

import processQuestionSecurityVerifierJob from "../services/worker/question-security-verifier.service.js";

import connectMongoDB from "../../../infrastructure/database/mongodb.config.js";
import { redisMessagingClientConnection } from "../../../infrastructure/redis/redis.config.js";

import { createWorkerEventHandlers } from "../../../infrastructure/queues/utils/shared.js";

async function startWorker() {
  await connectMongoDB(process.env.MONGO_URI as string);
  console.log("Mongo connected, starting question security verifier worker...");

  const handlers = createWorkerEventHandlers("questionSecurityVerifier");

  const worker = new Worker(
    "questionSecurityVerifierQueue",
    async (job) => {
      await processQuestionSecurityVerifierJob(job.data);
    },
    {
      connection: redisMessagingClientConnection,
      concurrency: 5,
      limiter: { max: 5, duration: 1000 },
    },
  );

  worker.on("completed", handlers.completed);
  worker.on("failed", handlers.failed);
  worker.on("error", handlers.error);
}

startWorker().catch((error) => {
  console.error("Failed to start question security verifier worker:", error);
  process.exit(1);
});
