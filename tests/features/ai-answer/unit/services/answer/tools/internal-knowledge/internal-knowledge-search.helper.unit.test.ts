import { describe, expect, it } from "vitest";

import {
  parseInternalKnowledgeSearchInput,
  prepareInternalKnowledgeSearchCall,
} from "../../../../../../../../src/features/ai-answer/services/answer/tools/internal-knowledge/internal-knowledge-search.helper.js";

const usage = {
  callsUsed: 0,
  callLimit: 2,
  evidenceTokensUsed: 0,
  evidenceTokenLimit: 4000,
};

describe("internal knowledge search call preparation", () => {
  it("accepts only a targeted query", () => {
    expect(
      parseInternalKnowledgeSearchInput({ query: "  targeted query  " }),
    ).toEqual({
      query: "targeted query",
    });
    expect(
      prepareInternalKnowledgeSearchCall({
        input: { query: "targeted query", sourceQuestionId: "untrusted" },
        ...usage,
      }),
    ).toMatchObject({ status: "INVALID_ARGUMENTS" });
  });

  it("returns the remaining per-tool call and evidence-token budgets", () => {
    expect(
      prepareInternalKnowledgeSearchCall({
        input: { query: "targeted query" },
        ...usage,
        callsUsed: 1,
        evidenceTokensUsed: 1250,
      }),
    ).toEqual({
      status: "READY",
      remainingCalls: 1,
      remainingEvidenceTokens: 2750,
    });
  });

  it.each([
    {
      callsUsed: 2,
      evidenceTokensUsed: 0,
      drainedLimits: ["calls"],
    },
    {
      callsUsed: 0,
      evidenceTokensUsed: 4000,
      drainedLimits: ["evidence_tokens"],
    },
    {
      callsUsed: 2,
      evidenceTokensUsed: 4000,
      drainedLimits: ["calls", "evidence_tokens"],
    },
  ])(
    "blocks a call when its budgets are exhausted: $drainedLimits",
    (testCase) => {
      expect(
        prepareInternalKnowledgeSearchCall({
          input: { query: "targeted query" },
          ...usage,
          callsUsed: testCase.callsUsed,
          evidenceTokensUsed: testCase.evidenceTokensUsed,
        }),
      ).toMatchObject({
        status: "LIMITS_DRAINED",
        drainedLimits: testCase.drainedLimits,
      });
    },
  );

  it("rejects invalid budget counters", () => {
    expect(() =>
      prepareInternalKnowledgeSearchCall({
        input: { query: "targeted query" },
        ...usage,
        callsUsed: Number.NaN,
      }),
    ).toThrow("usage and limits must be non-negative integers");
  });
});
