import { DelayedError, Worker } from "bullmq";

import {
  indexAiAnswer,
  type AiAnswerIndexJobData,
} from "../services/indexing/internal-knowledge-index.service.js";

import connectMongoDB from "../../../infrastructure/database/mongodb.config.js";
import { redisMessagingClientConnection } from "../../../infrastructure/redis/redis.config.js";
import { loadEmbeddingTokenizer } from "../../../infrastructure/llm-gateway/utils/embedding-tokenizer.util.js";
import { createWorkerEventHandlers } from "../../../infrastructure/queues/utils/shared.js";

const startWorker = async () => {
  await connectMongoDB(process.env.MONGO_URI as string);
  await loadEmbeddingTokenizer();

  const handlers = createWorkerEventHandlers("aiAnswerIndex");
  const worker = new Worker(
    "aiAnswerIndexQueue",
    async (job, token) => {
      const jobData = job.data as Partial<AiAnswerIndexJobData>;
      const {
        aiAnswerId,
        contentHash,
        chunkerVersion,
        model,
        representationVersion,
      } = jobData;

      if (
        typeof aiAnswerId !== "string" ||
        !aiAnswerId ||
        typeof contentHash !== "string" ||
        typeof chunkerVersion !== "string" ||
        typeof model !== "string" ||
        typeof representationVersion !== "string"
      ) {
        throw new Error("AI Answer index job has an invalid payload");
      }

      const identity = `${contentHash}:${chunkerVersion}:${model}:${representationVersion}`;
      const expectedJobId = `aiAnswerIndex-${aiAnswerId}-${Buffer.from(identity).toString("base64url")}`;
      if (job.id !== expectedJobId) {
        throw new Error("AI Answer index job has an invalid job ID");
      }

      const result = await indexAiAnswer(jobData as AiAnswerIndexJobData);

      if (result.status === "IN_PROGRESS") {
        if (!token) {
          throw new Error(
            "AI Answer index job cannot be delayed without a lock",
          );
        }

        await job.moveToDelayed(Date.now() + result.retryAfterMs, token);
        throw new DelayedError();
      }

      return result;
    },
    {
      connection: redisMessagingClientConnection,
      concurrency: 1,
    },
  );

  worker.on("completed", handlers.completed);
  worker.on("failed", handlers.failed);
  worker.on("error", handlers.error);
};

startWorker().catch((error) => {
  console.error("Failed to start AI Answer index worker:", error);
  process.exit(1);
});
