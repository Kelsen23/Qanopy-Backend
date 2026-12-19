import { describe, expect, it, vi } from "vitest";

import { executeInternalKnowledgeSearch } from "../../../../../../../../src/features/ai-answer/services/answer/tools/internal-knowledge/internal-knowledge-search.service.js";
import type {
  InternalKnowledgeAnswerCandidate,
  InternalKnowledgeEvidence,
  InternalKnowledgePassage,
} from "../../../../../../../../src/features/ai-answer/services/answer/tools/internal-knowledge/internal-knowledge.types.js";
import type { InternalKnowledgeSearchDependencies } from "../../../../../../../../src/features/ai-answer/services/answer/tools/internal-knowledge/internal-knowledge-search.service.js";

const candidate = (
  questionId: string,
  answerId: string,
  similarQuestionRank: number,
): InternalKnowledgeAnswerCandidate => ({
  question: {
    questionId,
    questionVersion: 3,
    similarQuestionRank,
    similarQuestionScore: 0.91,
  },
  answer: {
    id: answerId,
    questionId,
    questionVersion: 3,
    aiAnswerVersion: 2,
    body: `Complete answer for ${questionId}`,
  },
});

const passage = (
  chunkId: string,
  chunkIndex: number,
  text: string,
  vector?: number[],
): InternalKnowledgePassage => ({
  chunkId,
  chunkIndex,
  text,
  headingPath: ["Troubleshooting"],
  ...(vector
    ? { vector, model: "embedding-model-v1", dimensions: vector.length }
    : {}),
});

const input = {
  query: "How do I resolve the database deadlock?",
  sourceQuestionId: "source-question",
  sourceQuestionVersion: 1,
  retrievalVersion: "dense-v1",
  retrievalMethod: "bm25-v1" as const,
  relevanceThreshold: 0,
  remainingEvidenceTokens: 500,
  resultLimit: 1,
};

const makeDependencies = (
  candidates: InternalKnowledgeAnswerCandidate[],
  passages: InternalKnowledgePassage[],
) => ({
  loadCandidates: vi.fn<InternalKnowledgeSearchDependencies["loadCandidates"]>(
    async () => ({ status: "READY", candidates }),
  ),
  loadPassages: vi.fn(async () =>
    candidates.map((answerCandidate) => ({
      candidate: answerCandidate,
      passages,
    })),
  ),
  embedQuery: vi.fn(async () => ({
    embedding: [1, 0],
    model: "embedding-model-v1",
  })),
  rerank: vi.fn(async (pairs: Array<[string, string]>) =>
    pairs.map((_, index) => 1 - index * 0.1),
  ),
  countEvidenceTokens: vi.fn((evidence: readonly InternalKnowledgeEvidence[]) =>
    evidence.reduce((total, item) => total + item.text.split(/\s+/).length, 0),
  ),
});

describe("internal knowledge search service", () => {
  it("returns distinct Similar Questions unavailable status", async () => {
    const dependencies = makeDependencies([], []);
    dependencies.loadCandidates.mockResolvedValue({
      status: "SIMILAR_QUESTIONS_UNAVAILABLE",
      candidates: [],
    });

    await expect(
      executeInternalKnowledgeSearch(input, dependencies),
    ).resolves.toMatchObject({ status: "SIMILAR_QUESTIONS_UNAVAILABLE" });
  });

  it("ranks passages globally and returns full provenance", async () => {
    const candidates = [candidate("question-a", "answer-a", 1)];
    const passages = [
      passage("chunk-a", 0, "Deadlock retries should use bounded backoff."),
      passage("chunk-b", 1, "Database indexes improve lookup performance."),
    ];
    const dependencies = makeDependencies(candidates, passages);

    const result = await executeInternalKnowledgeSearch(
      { ...input, query: "deadlock retries bounded backoff" },
      dependencies,
    );

    expect(result).toMatchObject({
      status: "SEARCH_COMPLETE",
      evidence: [
        {
          questionId: "question-a",
          questionVersion: 3,
          aiAnswerId: "answer-a",
          aiAnswerVersion: 2,
          chunkId: "chunk-a",
          chunkIndex: 0,
          headingPath: ["Troubleshooting"],
          similarQuestionRank: 1,
          similarQuestionScore: 0.91,
        },
      ],
    });
  });

  it("uses query embeddings and cosine similarity for dense retrieval", async () => {
    const candidates = [candidate("question-a", "answer-a", 1)];
    const dependencies = makeDependencies(candidates, [
      passage("chunk-a", 0, "Database deadlock resolution", [1, 0]),
      passage("chunk-b", 1, "Database migration guide", [0, 1]),
    ]);

    const result = await executeInternalKnowledgeSearch(
      { ...input, retrievalMethod: "dense-v1" },
      dependencies,
    );

    expect(dependencies.embedQuery).toHaveBeenCalledWith(input.query);
    expect(result).toMatchObject({
      status: "SEARCH_COMPLETE",
      evidence: [{ chunkId: "chunk-a" }],
    });
  });

  it("combines dense and BM25 ranks with reciprocal rank fusion", async () => {
    const candidates = [candidate("question-a", "answer-a", 1)];
    const dependencies = makeDependencies(candidates, [
      passage("chunk-a", 0, "Database deadlock recovery", [1, 0]),
      passage("chunk-b", 1, "Deadlock retry backoff", [0.8, 0.2]),
    ]);

    const result = await executeInternalKnowledgeSearch(
      {
        ...input,
        query: "deadlock retry backoff",
        retrievalMethod: "dense-bm25-rrf-v1",
        resultLimit: 2,
      },
      dependencies,
    );

    expect(dependencies.embedQuery).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ status: "SEARCH_COMPLETE" });
    if (result.status === "SEARCH_COMPLETE") {
      expect(result.evidence.map(({ chunkId }) => chunkId)).toEqual([
        "chunk-a",
        "chunk-b",
      ]);
    }
  });

  it("loads passages without accepting a chunker choice", async () => {
    const candidates = [candidate("question-a", "answer-a", 1)];
    const dependencies = makeDependencies(candidates, [
      passage(
        "fixed-0",
        0,
        "The migration lock is held by a long transaction.",
      ),
    ]);

    const result = await executeInternalKnowledgeSearch(
      { ...input, retrievalMethod: "cross-encoder-v1" },
      dependencies,
    );

    expect(dependencies.loadPassages).toHaveBeenCalledWith(candidates);
    expect(result).toMatchObject({ status: "SEARCH_COMPLETE" });
  });

  it("uses the cross-encoder for passages and the full-answer control", async () => {
    const candidates = [candidate("question-a", "answer-a", 1)];
    const dependencies = makeDependencies(candidates, [
      passage("chunk-a", 0, "Deadlock resolution steps"),
    ]);

    await executeInternalKnowledgeSearch(
      { ...input, retrievalMethod: "cross-encoder-v1" },
      dependencies,
    );
    const fullAnswer = await executeInternalKnowledgeSearch(
      { ...input, retrievalMethod: "full-answer-v1" },
      dependencies,
    );

    expect(dependencies.rerank).toHaveBeenCalledTimes(2);
    expect(fullAnswer).toMatchObject({
      status: "SEARCH_COMPLETE",
      evidence: [{ chunkId: "answer:answer-a", chunkIndex: 0 }],
    });
    expect(dependencies.loadPassages).toHaveBeenCalledTimes(1);
  });

  it("does not return evidence exceeding the remaining token budget", async () => {
    const candidates = [candidate("question-a", "answer-a", 1)];
    const dependencies = makeDependencies(candidates, [
      passage("chunk-a", 0, "This passage exceeds the available token budget."),
    ]);

    const result = await executeInternalKnowledgeSearch(
      { ...input, remainingEvidenceTokens: 1 },
      dependencies,
    );

    expect(result).toMatchObject({ status: "NO_RESULTS" });
  });

  it("expands retrieved code fragments with exact adjacent source context", async () => {
    const candidates = [candidate("question-a", "answer-a", 1)];
    const first = {
      ...passage("fragment-a", 0, "const users = handler"),
      codeFragment: {
        blockId: "routes",
        startOffset: 0,
        endOffset: 21,
        fragmentIndex: 1,
        fragmentCount: 2,
      },
    };
    const second = {
      ...passage("fragment-b", 1, "= handler\nconst posts = handler"),
      codeFragment: {
        blockId: "routes",
        startOffset: 12,
        endOffset: 43,
        fragmentIndex: 2,
        fragmentCount: 2,
      },
    };
    const dependencies = makeDependencies(candidates, [first, second]);

    const result = await executeInternalKnowledgeSearch(
      { ...input, query: "posts handler" },
      dependencies,
    );

    expect(result).toMatchObject({
      status: "SEARCH_COMPLETE",
      evidence: [
        {
          chunkId: "fragment-b",
          contextChunkIds: ["fragment-a"],
          text: "const users = handler\nconst posts = handler",
        },
      ],
    });
  });

  it("fails safely when token counting is unavailable", async () => {
    const candidates = [candidate("question-a", "answer-a", 1)];
    const dependencies = makeDependencies(candidates, [
      passage("chunk-a", 0, "A useful database deadlock passage."),
    ]);
    dependencies.countEvidenceTokens.mockImplementation(() => {
      throw new Error("tokenizer unavailable");
    });

    const result = await executeInternalKnowledgeSearch(input, dependencies);

    expect(result).toMatchObject({ status: "TOKENIZATION_UNAVAILABLE" });
  });
});
