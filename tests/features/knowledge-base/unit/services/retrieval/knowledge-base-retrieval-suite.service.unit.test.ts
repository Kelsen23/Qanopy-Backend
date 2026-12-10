import { describe, expect, it } from "vitest";

import type {
  KnowledgeBaseRetrievalCandidate,
  KnowledgeBaseRetrievalCorpus,
  KnowledgeBaseRetrievalDocument,
} from "../../../../../../src/features/knowledge-base/services/retrieval/retrieval.types.js";

import { findKnowledgeBaseDenseExactCandidates } from "../../../../../../src/features/knowledge-base/services/retrieval/dense/knowledge-base-dense-exact-retrieval.service.js";
import { fuseKnowledgeBaseCandidatesByRrf } from "../../../../../../src/features/knowledge-base/services/retrieval/hybrid/knowledge-base-rrf-retrieval.service.js";
import { createKnowledgeBaseRetrievalSuite } from "../../../../../../src/features/knowledge-base/services/retrieval/knowledge-base-retrieval-suite.service.js";
import { findKnowledgeBaseSpladeCandidates } from "../../../../../../src/features/knowledge-base/services/retrieval/splade/knowledge-base-splade-retrieval.service.js";

import {
  attachKnowledgeBaseContextChunks,
  knowledgeBaseContextChunkRadius,
} from "../../../../../../src/features/knowledge-base/utils/knowledge-base-context-expansion.util.js";

const createDocument = (
  chunkId: string,
  input: Partial<KnowledgeBaseRetrievalDocument> = {},
): KnowledgeBaseRetrievalDocument => ({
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
  denseVector: [1, 0],
  ...input,
});

const createCorpus = (
  documents: KnowledgeBaseRetrievalDocument[],
): KnowledgeBaseRetrievalCorpus => ({
  documents,
  denseModel: "dense-test-model",
  denseRepresentationVersion: "knowledge-dense-v1",
  sparseModel: "splade-test-model",
  sparseRepresentationVersion: "knowledge-splade-v1",
});

describe("Knowledge Base retrieval suite", () => {
  it("ranks dense candidates by exact cosine similarity and applies filters", async () => {
    const corpus = createCorpus([
      createDocument("first", { denseVector: [1, 0] }),
      createDocument("second", {
        denseVector: [0.7, 0.7],
        sourceType: "THIRD_PARTY",
      }),
      createDocument("third", { denseVector: [0, 1] }),
    ]);

    const candidates = await findKnowledgeBaseDenseExactCandidates({
      query: "find a topic",
      denseVector: [1, 0],
      corpus,
      limit: 2,
      filters: { sourceType: "OFFICIAL_DOCS" },
    });

    expect(candidates.map(({ chunkId }) => chunkId)).toEqual([
      "first",
      "third",
    ]);
    expect(candidates[0]?.score).toBe(1);
    expect(candidates[0]?.diagnostics?.dense?.rank).toBe(1);
  });

  it("scores SPLADE candidates by sparse dot product", async () => {
    const corpus = createCorpus([
      createDocument("match", {
        sparseVector: { indices: [1, 4], values: [0.5, 0.5] },
      }),
      createDocument("miss", {
        sparseVector: { indices: [2], values: [0.9] },
      }),
    ]);

    const candidates = await findKnowledgeBaseSpladeCandidates({
      query: "query",
      sparseVector: { indices: [1, 4], values: [1, 1] },
      corpus,
      limit: 5,
    });

    expect(candidates.map(({ chunkId }) => chunkId)).toEqual(["match"]);
    expect(candidates[0]?.score).toBe(1);
  });

  it("applies neighboring context separately from candidate retrieval", async () => {
    const corpus = createCorpus([
      createDocument("previous", {
        chunkIndex: 1,
        documentId: "shared-document",
        revisionId: "shared-revision",
        headingPath: ["Setup"],
      }),
      createDocument("match", {
        chunkIndex: 2,
        documentId: "shared-document",
        revisionId: "shared-revision",
        headingPath: ["Setup"],
      }),
      createDocument("other-section", {
        chunkIndex: 3,
        documentId: "shared-document",
        revisionId: "shared-revision",
        headingPath: ["Troubleshooting"],
      }),
    ]);
    const suite = createKnowledgeBaseRetrievalSuite(corpus);
    const candidates = await suite["dense-exact-v1"]({
      query: "setup",
      denseVector: [1, 0],
      limit: 1,
    });

    expect(candidates[0]?.contextChunks).toEqual([]);
    expect(
      attachKnowledgeBaseContextChunks(
        candidates,
        corpus.documents,
        knowledgeBaseContextChunkRadius,
      )[0]?.contextChunks.map(({ chunkId }) => chunkId),
    ).toEqual(["previous"]);
  });

  it("exposes all seven retrieval strategies and runs all hybrids", async () => {
    const corpus = createCorpus([
      createDocument("dense", {
        text: "configure dense vector search",
        title: "Vector search",
        denseVector: [1, 0],
        sparseVector: { indices: [1], values: [0.9] },
      }),
      createDocument("lexical", {
        text: "configure bm25 lexical retrieval",
        title: "Lexical retrieval",
        denseVector: [0.8, 0.2],
        sparseVector: { indices: [2], values: [0.8] },
      }),
    ]);
    const suite = createKnowledgeBaseRetrievalSuite(corpus);
    const input = {
      query: "configure lexical retrieval",
      denseVector: [1, 0],
      sparseVector: { indices: [2], values: [1] },
      limit: 2,
    };

    expect(Object.keys(suite).sort()).toEqual([
      "bm25-splade-rrf-v1",
      "bm25-v1",
      "dense-bm25-rrf-v1",
      "dense-exact-v1",
      "dense-hnsw-v1",
      "dense-splade-rrf-v1",
      "splade-v1",
    ]);

    expect(await suite["dense-exact-v1"](input)).toHaveLength(2);
    expect(await suite["dense-hnsw-v1"](input)).toHaveLength(2);
    expect(
      (await suite["bm25-v1"](input)).map(({ chunkId }) => chunkId)[0],
    ).toBe("lexical");
    expect(await suite["splade-v1"](input)).toHaveLength(1);
    expect(await suite["dense-bm25-rrf-v1"](input)).toHaveLength(2);
    expect(await suite["dense-splade-rrf-v1"](input)).toHaveLength(2);
    expect(await suite["bm25-splade-rrf-v1"](input)).toHaveLength(2);
  });

  it("fuses duplicate chunks by equal-weight reciprocal rank and sorts ties by id", () => {
    const candidate = (chunkId: string): KnowledgeBaseRetrievalCandidate => ({
      ...createDocument(chunkId),
      score: 1,
      contextChunks: [],
      retrievalVersion: "dense-hnsw-v1",
      model: "dense-test-model",
      representationVersion: "knowledge-dense-v1",
    });
    const fused = fuseKnowledgeBaseCandidatesByRrf({
      branches: [
        { name: "dense", candidates: [candidate("shared"), candidate("z")] },
        { name: "bm25", candidates: [candidate("shared"), candidate("a")] },
      ],
      limit: 3,
      retrievalVersion: "dense-bm25-rrf-v1",
    });

    expect(fused.map(({ chunkId }) => chunkId)).toEqual(["shared", "a", "z"]);
    expect(fused[0]?.diagnostics?.rrf).toEqual({
      k: 60,
      weights: { dense: 1, bm25: 1 },
    });
  });
});
