import type { KnowledgeBaseRetrievalName } from "../../../src/features/knowledge-base/services/retrieval/retrieval.types.js";

import {
  KNOWLEDGE_BASE_HNSW_EF_CONSTRUCTION,
  KNOWLEDGE_BASE_HNSW_EF_SEARCH,
  KNOWLEDGE_BASE_HNSW_M,
  KNOWLEDGE_BASE_HNSW_RANDOM_SEED,
} from "../../../src/features/knowledge-base/services/retrieval/dense/knowledge-base-dense-hnsw-retrieval.service.js";
import {
  knowledgeBaseBm25B,
  knowledgeBaseBm25K1,
} from "../../../src/features/knowledge-base/services/retrieval/bm25/knowledge-base-bm25-retrieval.service.js";
import { knowledgeBaseRrfK } from "../../../src/features/knowledge-base/services/retrieval/knowledge-base-retrieval.shared.js";

type RetrievalName = KnowledgeBaseRetrievalName;
type DatasetName = "dev" | "holdout" | "regression";

const retrievalNames: RetrievalName[] = [
  "dense-exact-v1",
  "dense-hnsw-v1",
  "bm25-v1",
  "splade-v1",
  "dense-bm25-rrf-v1",
  "dense-splade-rrf-v1",
  "bm25-splade-rrf-v1",
];

const parseDatasetName = (args: string[]): DatasetName => {
  const argumentIndex = args.findIndex((argument) => argument === "--dataset");
  const separateValue =
    argumentIndex >= 0 ? args[argumentIndex + 1] : undefined;
  const inlineValue = args
    .find((argument) => argument.startsWith("--dataset="))
    ?.slice("--dataset=".length);
  const value = separateValue ?? inlineValue ?? "dev";

  if (!value || value.startsWith("--")) {
    throw new Error(
      "Missing value for --dataset. Expected dev, holdout, or regression.",
    );
  }
  if (value === "dev" || value === "holdout" || value === "regression") {
    return value;
  }

  throw new Error(`Unsupported Knowledge Base retrieval dataset: ${value}`);
};

const parseRetrievalName = (args: string[]): RetrievalName => {
  const argument = args.find(
    (value) => value === "--retrieval" || value.startsWith("--retrieval="),
  );
  const index = argument ? args.indexOf(argument) : -1;
  const value =
    argument === "--retrieval"
      ? args[index + 1]
      : argument?.slice("--retrieval=".length);
  const retrievalName = value ?? "dense-hnsw-v1";

  if (!retrievalName || retrievalName.startsWith("--")) {
    throw new Error(
      "Missing value for --retrieval. Expected a supported retrieval name.",
    );
  }
  if (retrievalNames.includes(retrievalName as RetrievalName)) {
    return retrievalName as RetrievalName;
  }

  throw new Error(
    `Unsupported retrieval: ${retrievalName}. Supported retrievals: ${retrievalNames.join(", ")}`,
  );
};

const getRetrievalMetadata = (retrievalName: RetrievalName) => ({
  retrievalVersion: retrievalName,
  retrievalCandidateLimit: 100,
  metricCutoffs: [5, 10, 15],
  ...(["dense-hnsw-v1", "dense-bm25-rrf-v1", "dense-splade-rrf-v1"].includes(
    retrievalName,
  )
    ? {
        hnsw: {
          m: KNOWLEDGE_BASE_HNSW_M,
          efConstruction: KNOWLEDGE_BASE_HNSW_EF_CONSTRUCTION,
          efSearch: KNOWLEDGE_BASE_HNSW_EF_SEARCH,
          randomSeed: KNOWLEDGE_BASE_HNSW_RANDOM_SEED,
        },
      }
    : {}),
  ...(retrievalName.includes("bm25")
    ? { bm25: { k1: knowledgeBaseBm25K1, b: knowledgeBaseBm25B } }
    : {}),
  ...(retrievalName.includes("rrf")
    ? { fusion: "reciprocal-rank-fusion", rrfK: knowledgeBaseRrfK }
    : {}),
});

export { getRetrievalMetadata, parseDatasetName, parseRetrievalName };
export type { DatasetName, RetrievalName };
