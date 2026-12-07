import { describe, expect, it } from "vitest";

import { getRetrievalMetadata } from "../../../../../evals/knowledge-base-retrieval/shared/retrievals.js";

describe("getRetrievalMetadata", () => {
  it("records HNSW and BM25 parameters used by a dense-BM25 hybrid", () => {
    expect(getRetrievalMetadata("dense-bm25-rrf-v1")).toMatchObject({
      retrievalCandidateLimit: 100,
      metricCutoffs: [5, 10, 15],
      hnsw: {
        m: 16,
        efConstruction: 200,
        efSearch: 800,
        randomSeed: 100,
      },
      bm25: { k1: 1.2, b: 0.75 },
      fusion: "reciprocal-rank-fusion",
      rrfK: 60,
    });
  });

  it("does not report HNSW settings for exact dense retrieval", () => {
    expect(getRetrievalMetadata("dense-exact-v1")).not.toHaveProperty("hnsw");
  });
});
