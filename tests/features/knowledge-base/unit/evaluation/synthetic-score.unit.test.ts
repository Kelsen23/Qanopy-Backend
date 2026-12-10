import { describe, expect, it } from "vitest";

import type { KnowledgeBaseRetrievalCandidate } from "../../../../../src/features/knowledge-base/services/retrieval/retrieval.types.js";

import { scoreKnowledgeBaseRetrievalCase } from "../../../../../evals/knowledge-base-retrieval/synthetic/score.js";
import type { RetrievalCase } from "../../../../../evals/knowledge-base-retrieval/synthetic/schema.js";

const createCandidate = (chunkId: string): KnowledgeBaseRetrievalCandidate => ({
  chunkId,
  chunkIndex: 0,
  documentId: `document-${chunkId}`,
  revisionId: `revision-${chunkId}`,
  text: `Text for ${chunkId}`,
  headingPath: [],
  contentType: "PROSE",
  canonicalUrl: `https://example.com/${chunkId}`,
  title: `Title ${chunkId}`,
  publisher: "Example",
  sourceType: "OFFICIAL_DOCS",
  versions: [],
  score: 1,
  contextChunks: [],
  retrievalVersion: "test-v1",
  model: "test-model",
  representationVersion: "test-v1",
});

const createCase = (): RetrievalCase => ({
  id: "case-1",
  description: "Explicit negative and unjudged passages remain distinct.",
  query: "a query",
  filters: {},
  relevant: [
    { chunkId: "negative", grade: 0 },
    { chunkId: "positive", grade: 2 },
  ],
  tags: ["test"],
});

describe("scoreKnowledgeBaseRetrievalCase", () => {
  it("distinguishes authored grade zero from an unjudged candidate", () => {
    const result = scoreKnowledgeBaseRetrievalCase(createCase(), [
      createCandidate("negative"),
      createCandidate("unjudged"),
      createCandidate("positive"),
    ]);

    expect(result.actual.map(({ relevanceGrade }) => relevanceGrade)).toEqual([
      0,
      null,
      2,
    ]);
    expect(result.unjudgedRetrieved.map(({ chunkId }) => chunkId)).toEqual([
      "unjudged",
    ]);
    expect(result.metrics.recallAt5).toBe(1);
    expect(result.metrics.nDCGAt5).toBe(0.5);
    expect(result.metrics.judgmentCoverageAt5).toBe(2 / 3);
    expect(result.metrics.unjudgedRetrievedAt5).toBe(1);
  });
});
