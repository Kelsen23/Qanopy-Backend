import { describe, expect, it, vi } from "vitest";

import { executeInternalKnowledgeSearchToolCall } from "../../../../../../../../src/features/ai-answer/services/answer/tools/internal-knowledge/internal-knowledge-search-tool-call.service.js";
import type { InternalKnowledgeAnswerCandidate } from "../../../../../../../../src/features/ai-answer/services/answer/tools/internal-knowledge/internal-knowledge.types.js";
import type { InternalKnowledgeSearchToolCallDependencies } from "../../../../../../../../src/features/ai-answer/services/answer/tools/internal-knowledge/internal-knowledge-search-tool-call.service.js";

const candidate: InternalKnowledgeAnswerCandidate = {
  question: {
    questionId: "candidate-question",
    questionVersion: 2,
    similarQuestionRank: 1,
    similarQuestionScore: 0.89,
  },
  answer: {
    id: "candidate-answer",
    questionId: "candidate-question",
    questionVersion: 2,
    aiAnswerVersion: 3,
    body: "The answer contains the relevant database guidance.",
  },
};

const makeCallInput = () => ({
  input: { query: "How should I resolve a database deadlock?" },
  context: {
    sourceQuestionId: "source-question",
    sourceQuestionVersion: 4,
  },
  callsUsed: 0,
  callLimit: 2,
  evidenceTokensUsed: 0,
  evidenceTokenLimit: 100,
  countEvidenceTokens: vi.fn(() => 8),
});

const makeDependencies = (): InternalKnowledgeSearchToolCallDependencies => ({
  loadCandidates: vi.fn(async () => ({
    status: "READY",
    candidates: [candidate],
  })),
  loadPassages: vi.fn(async () => [
    {
      candidate,
      passages: [
        {
          chunkId: "answer-chunk-0",
          chunkIndex: 0,
          text: "Retry the transaction with bounded backoff.",
          headingPath: ["Deadlocks"],
          vector: [1, 0],
          model: "embedding-model-v1",
          dimensions: 2,
        },
      ],
    },
  ]),
  embedQuery: vi.fn(async () => ({
    embedding: [1, 0],
    model: "embedding-model-v1",
  })),
});

describe("internal knowledge search tool call service", () => {
  it("uses Dense v1 and trusted source context", async () => {
    const input = makeCallInput();
    const dependencies = makeDependencies();

    const result = await executeInternalKnowledgeSearchToolCall(
      input,
      dependencies,
    );

    expect(result).toMatchObject({
      status: "SEARCH_COMPLETE",
      retrievalMethod: "dense-v1",
      evidence: [
        {
          questionId: "candidate-question",
          questionVersion: 2,
          aiAnswerId: "candidate-answer",
          aiAnswerVersion: 3,
          chunkId: "answer-chunk-0",
        },
      ],
    });
    expect(dependencies.loadCandidates).toHaveBeenCalledWith({
      sourceQuestionId: input.context.sourceQuestionId,
      sourceQuestionVersion: input.context.sourceQuestionVersion,
      retrievalVersion: "dense-v1",
    });
    expect(dependencies.embedQuery).toHaveBeenCalledOnce();
  });

  it("rejects retrieval controls supplied as model arguments", async () => {
    const input = makeCallInput();
    input.input = {
      query: "How should I resolve a database deadlock?",
      retrievalMethod: "full-answer-v1",
    };
    const dependencies = makeDependencies();

    const result = await executeInternalKnowledgeSearchToolCall(
      input,
      dependencies,
    );

    expect(result).toMatchObject({ status: "INVALID_ARGUMENTS" });
    expect(dependencies.loadCandidates).not.toHaveBeenCalled();
  });

  it("stops when a per-tool limit is exhausted", async () => {
    const input = {
      ...makeCallInput(),
      callsUsed: 2,
      callLimit: 100,
    };
    const dependencies = makeDependencies();

    const result = await executeInternalKnowledgeSearchToolCall(
      input,
      dependencies,
    );

    expect(result).toMatchObject({
      status: "LIMITS_DRAINED",
      drainedLimits: ["calls"],
    });
    expect(dependencies.loadCandidates).not.toHaveBeenCalled();
  });

  it("stops when the configured evidence-token allowance is exhausted", async () => {
    const input = {
      ...makeCallInput(),
      evidenceTokensUsed: 4000,
      evidenceTokenLimit: 12000,
    };
    const dependencies = makeDependencies();

    const result = await executeInternalKnowledgeSearchToolCall(
      input,
      dependencies,
    );

    expect(result).toMatchObject({
      status: "LIMITS_DRAINED",
      drainedLimits: ["evidence_tokens"],
    });
    expect(dependencies.loadCandidates).not.toHaveBeenCalled();
  });

  it("does not exceed the configured per-tool evidence-token ceiling", async () => {
    const input = {
      ...makeCallInput(),
      evidenceTokenLimit: 12000,
      countEvidenceTokens: vi.fn(() => 4001),
    };
    const dependencies = makeDependencies();

    const result = await executeInternalKnowledgeSearchToolCall(
      input,
      dependencies,
    );

    expect(result).toMatchObject({ status: "NO_RESULTS" });
  });
});
