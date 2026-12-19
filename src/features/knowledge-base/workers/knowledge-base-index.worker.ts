import { Worker } from "bullmq";

import type { KnowledgeBaseIndexJobData } from "../knowledge-base-index.type.js";

import { startKnowledgeBaseIndexReconciliation } from "../services/indexing/knowledge-base-index-reconciliation.service.js";
import { indexKnowledgeBaseRevision } from "../services/indexing/knowledge-base-index.service.js";

import connectMongoDB from "../../../infrastructure/database/mongodb.config.js";
import { redisMessagingClientConnection } from "../../../infrastructure/redis/redis.config.js";

import { loadEmbeddingTokenizer } from "../../../infrastructure/llm-gateway/utils/embedding-tokenizer.util.js";
import { createWorkerEventHandlers } from "../../../infrastructure/queues/utils/shared.js";

const startWorker = async () => {
  await connectMongoDB(process.env.MONGO_URI as string);
  await loadEmbeddingTokenizer();
  await startKnowledgeBaseIndexReconciliation();

  const handlers = createWorkerEventHandlers("knowledgeBaseIndex");
  const worker = new Worker(
    "knowledgeBaseIndexQueue",
    async (job) => {
      const { documentId, revisionId } =
        job.data as Partial<KnowledgeBaseIndexJobData>;

      if (
        typeof documentId !== "string" ||
        !documentId ||
        typeof revisionId !== "string" ||
        !revisionId
      ) {
        throw new Error(
          "Knowledge Base index job requires documentId and revisionId",
        );
      }

      if (job.id !== `knowledgeBaseIndex-${revisionId}`) {
        throw new Error("Knowledge Base index job has an invalid job ID");
      }

      return indexKnowledgeBaseRevision({ documentId, revisionId });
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
  console.error("Failed to start Knowledge Base index worker:", error);
  process.exit(1);
});
