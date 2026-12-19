import { mkdir, writeFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";

import type { KnowledgeBaseRetrievalQuery } from "../../../src/features/knowledge-base/services/retrieval/retrieval.types.js";

import { createKnowledgeBaseRetrievalSuite } from "../../../src/features/knowledge-base/services/retrieval/knowledge-base-retrieval-suite.service.js";
import { closeSparseEmbeddingWorker } from "../../../src/infrastructure/retrieval/splade/splade-embedding-worker.service.js";

import {
  loadKnowledgeBaseRetrievalCases,
  loadKnowledgeBaseRetrievalCorpus,
} from "./load.js";
import { prepareKnowledgeBaseRetrievalCorpus } from "../shared/prepare.js";
import {
  getCodeRevisionMetadata,
  getFileSha256,
} from "../../shared/reproducibility.js";
import type { RetrievalName } from "../shared/retrievals.js";

const createRetrievalDependencies = (retrievalName: RetrievalName) => {
  let preparedCorpus:
    | Awaited<ReturnType<typeof prepareKnowledgeBaseRetrievalCorpus>>
    | undefined;
  let retrievalSuite: ReturnType<typeof createKnowledgeBaseRetrievalSuite>;

  return {
    loadCases: loadKnowledgeBaseRetrievalCases,
    loadCorpus: async (filename: string) => {
      const corpus = await loadKnowledgeBaseRetrievalCorpus(filename);
      preparedCorpus = await prepareKnowledgeBaseRetrievalCorpus(
        corpus,
        retrievalName,
      );
      retrievalSuite = createKnowledgeBaseRetrievalSuite(
        preparedCorpus.retrievalCorpus,
      );

      return corpus;
    },
    retrieve: async (input: KnowledgeBaseRetrievalQuery) => {
      if (!preparedCorpus || !retrievalSuite) {
        throw new Error(
          "Knowledge Base retrieval corpus has not been prepared",
        );
      }

      const embeddings = await preparedCorpus.queryEmbedding(input.query);
      return retrievalSuite[retrievalName]({ ...input, ...embeddings });
    },
    getEmbeddingMetadata: () =>
      preparedCorpus
        ? {
            passageCount: preparedCorpus.embeddingInputCount,
            denseModel: preparedCorpus.retrievalCorpus.denseModel,
            denseRepresentationVersion:
              preparedCorpus.retrievalCorpus.denseRepresentationVersion,
            sparseModel: preparedCorpus.retrievalCorpus.sparseModel,
            sparseRepresentationVersion:
              preparedCorpus.retrievalCorpus.sparseRepresentationVersion,
            denseProviderCalls: preparedCorpus.embeddingMetadata,
            denseVectors: preparedCorpus.getDenseEmbeddingMetadata(),
          }
        : undefined,
    now: () => performance.now(),
    getTimestamp: () => new Date().toISOString(),
    getCodeRevisionMetadata,
    getFileSha256,
    createReportDirectory: async (directory: string) => {
      await mkdir(directory, { recursive: true });
    },
    writeReport: (filename: string, report: unknown) =>
      writeFile(filename, `${JSON.stringify(report, null, 2)}\n`, "utf8"),
    log: (...values: unknown[]) => console.log(...values),
  };
};

const closeRetrievalWorkers = async () => {
  await closeSparseEmbeddingWorker();
};

export { closeRetrievalWorkers, createRetrievalDependencies };
