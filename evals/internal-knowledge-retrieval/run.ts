import { closeRerankerWorker } from "../../src/infrastructure/retrieval/reranker/reranker-worker.service.js";
import { runInternalKnowledgeRetrievalEval } from "./runner.js";

const run = async () => {
  try {
    await runInternalKnowledgeRetrievalEval();
  } finally {
    await closeRerankerWorker();
  }
};

void run().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
