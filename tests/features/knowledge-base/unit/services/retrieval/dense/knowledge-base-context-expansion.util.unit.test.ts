import { describe, expect, it } from "vitest";

import { attachKnowledgeBaseContextChunks } from "../../../../../../../src/features/knowledge-base/services/retrieval/dense/knowledge-base-context-expansion.util.js";
import type { KnowledgeBaseRetrievalCandidate } from "../../../../../../../src/features/knowledge-base/services/retrieval/retrieval.types.js";

const candidate: KnowledgeBaseRetrievalCandidate = {
  chunkId: "anchor",
  chunkIndex: 10,
  documentId: "document",
  revisionId: "revision",
  text: "matched passage",
  headingPath: ["Sessions", "Expiration"],
  contentType: "PROSE",
  canonicalUrl: "https://docs.example.test/sessions",
  title: "Sessions",
  publisher: "Example",
  sourceType: "OFFICIAL_DOCS",
  versions: [],
  score: 0.9,
  contextChunks: [],
  retrievalVersion: "dense-hnsw-v2",
  model: "test-model",
  representationVersion: "dense-v1",
};

describe("attachKnowledgeBaseContextChunks", () => {
  it("attaches only nearby chunks from the same document, revision, and section", () => {
    const candidates = attachKnowledgeBaseContextChunks(
      [candidate],
      [
        {
          chunkId: "following",
          documentId: "document",
          revisionId: "revision",
          chunkIndex: 12,
          headingPath: ["Sessions", "Expiration"],
          text: "Version qualifier",
        },
        {
          chunkId: "preceding",
          documentId: "document",
          revisionId: "revision",
          chunkIndex: 9,
          headingPath: ["Sessions", "Expiration"],
          text: "Earlier passage",
        },
        {
          chunkId: "too-distant",
          documentId: "document",
          revisionId: "revision",
          chunkIndex: 7,
          headingPath: ["Sessions", "Expiration"],
          text: "Distant passage",
        },
        {
          chunkId: "other-section",
          documentId: "document",
          revisionId: "revision",
          chunkIndex: 11,
          headingPath: ["Sessions", "Refresh"],
          text: "Other section",
        },
        {
          chunkId: "other-revision",
          documentId: "document",
          revisionId: "old-revision",
          chunkIndex: 11,
          headingPath: ["Sessions", "Expiration"],
          text: "Stale passage",
        },
      ],
      2,
    );

    expect(candidates[0].contextChunks).toEqual([
      {
        chunkId: "preceding",
        chunkIndex: 9,
        text: "Earlier passage",
      },
      {
        chunkId: "following",
        chunkIndex: 12,
        text: "Version qualifier",
      },
    ]);
  });
});
