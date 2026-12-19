import type { InternalKnowledgeRetrievalMethod } from "../../src/features/ai-answer/services/answer/tools/internal-knowledge/internal-knowledge-search.service.js";

const retrievalMethods: InternalKnowledgeRetrievalMethod[] = [
  "bm25-v1",
  "dense-v1",
  "dense-bm25-rrf-v1",
  "cross-encoder-v1",
  "full-answer-v1",
];

const datasets = ["dev", "holdout", "regression"] as const;
type Dataset = (typeof datasets)[number];

const getCaseFilename = (dataset: Dataset) =>
  `cases.${dataset === "holdout" ? "holdout.v1" : dataset}.jsonl`;

export { datasets, getCaseFilename, retrievalMethods };
export type { Dataset };
