import { describe, expect, it } from "vitest";

import { calculateFactNdcgAtK } from "../../../../../../evals/knowledge-base-retrieval/source-grounded/metrics.js";

describe("calculateFactNdcgAtK", () => {
  const createCandidate = (chunkId: string) => ({ chunkId });

  it("ranks a fact at the latest rank needed to retrieve all its evidence groups", () => {
    const evalCase = {
      requiredFacts: [
        {
          factId: "combined-fact",
          description: "Two source blocks are required.",
          critical: false,
          evidenceGroups: [["a"], ["b"]],
        },
      ],
    };
    const result = calculateFactNdcgAtK(
      evalCase,
      [createCandidate("first"), createCandidate("second")],
      new Map([
        ["first", ["a"]],
        ["second", ["b"]],
      ]),
      5,
    );

    expect(result).toEqual({
      score: 1 / Math.log2(3),
      factRanks: [{ factId: "combined-fact", rank: 2 }],
    });
  });

  it("treats evidence IDs inside a group as alternatives and ignores adjacent context", () => {
    const evalCase = {
      requiredFacts: [
        {
          factId: "fact",
          description: "Either source block establishes the fact.",
          critical: false,
          evidenceGroups: [["alternative-a", "alternative-b"]],
        },
      ],
    };
    const candidate = {
      ...createCandidate("retrieved"),
      contextChunks: [{ chunkId: "context" }],
    };
    const result = calculateFactNdcgAtK(
      evalCase,
      [candidate],
      new Map([
        ["retrieved", ["irrelevant"]],
        ["context", ["alternative-a"]],
      ]),
      5,
    );

    expect(result.factRanks).toEqual([{ factId: "fact", rank: null }]);
    expect(result.score).toBe(0);
  });

  it("normalizes ideal fact gain to one and respects the requested cutoff", () => {
    const evalCase = {
      requiredFacts: [
        {
          factId: "first",
          description: "First fact.",
          critical: false,
          evidenceGroups: [["a"]],
        },
        {
          factId: "second",
          description: "Second fact.",
          critical: false,
          evidenceGroups: [["b"]],
        },
      ],
    };
    const result = calculateFactNdcgAtK(
      evalCase,
      [createCandidate("one"), createCandidate("two")],
      new Map([
        ["one", ["a", "b"]],
        ["two", ["b"]],
      ]),
      1,
    );

    expect(result.score).toBe(1);
    expect(result.factRanks).toEqual([
      { factId: "first", rank: 1 },
      { factId: "second", rank: 1 },
    ]);
  });
});
