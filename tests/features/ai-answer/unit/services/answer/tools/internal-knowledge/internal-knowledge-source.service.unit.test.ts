import { describe, expect, it, vi } from "vitest";

import { loadInternalKnowledgeAnswerCandidates } from "../../../../../../../../src/features/ai-answer/services/answer/tools/internal-knowledge/internal-knowledge-source.service.js";
import type {
  InternalKnowledgeAnswerSnapshot,
  InternalKnowledgeQuestionVersion,
  InternalKnowledgeSimilarQuestionEdge,
} from "../../../../../../../../src/features/ai-answer/services/answer/tools/internal-knowledge/internal-knowledge.types.js";

const source = {
  sourceQuestionId: "source-id",
  sourceQuestionVersion: 1,
  retrievalVersion: "dense-v1",
};

const answer = (
  questionId: string,
  questionVersion: number,
): InternalKnowledgeAnswerSnapshot => ({
  id: `answer-${questionId}`,
  questionId,
  questionVersion,
  aiAnswerVersion: 2,
  body: `Answer for ${questionId}`,
});

const edge = (
  questionId: string,
  questionVersion: number,
  rank: number,
  score = 0.8,
): InternalKnowledgeSimilarQuestionEdge => ({
  questionId,
  questionVersion,
  rank,
  score,
});

describe("internal knowledge answer candidate source", () => {
  it("reports unavailable when the source question has no ready Similar Questions", async () => {
    const loadEligibleCurrentCandidateVersions = vi.fn();

    await expect(
      loadInternalKnowledgeAnswerCandidates(source, {
        loadReadySimilarQuestionEdges: async () => null,
        loadEligibleCurrentCandidateVersions,
        loadLatestPublishedAiAnswers: async () => [],
      }),
    ).resolves.toEqual({
      status: "SIMILAR_QUESTIONS_UNAVAILABLE",
      candidates: [],
    });
    expect(loadEligibleCurrentCandidateVersions).not.toHaveBeenCalled();
  });

  it("keeps ranked, eligible current answers and drops stale or missing candidates", async () => {
    const edges = [
      edge("candidate-b", 2, 2),
      edge("candidate-a", 3, 1),
      edge("source-id", 1, 3),
      edge("candidate-low-score", 1, 4, 0.69),
      edge("candidate-a", 2, 5),
    ];
    const currentVersions: InternalKnowledgeQuestionVersion[] = [
      { questionId: "candidate-a", questionVersion: 3 },
      { questionId: "candidate-b", questionVersion: 2 },
    ];
    const answers = [answer("candidate-a", 3), answer("candidate-b", 2)];
    const loadLatestPublishedAiAnswers = vi.fn(async () => answers);

    const result = await loadInternalKnowledgeAnswerCandidates(source, {
      loadReadySimilarQuestionEdges: async () => edges,
      loadEligibleCurrentCandidateVersions: async () => currentVersions,
      loadLatestPublishedAiAnswers,
    });

    expect(result.status).toBe("READY");
    expect(result.candidates).toEqual([
      {
        question: {
          questionId: "candidate-a",
          questionVersion: 3,
          similarQuestionRank: 1,
          similarQuestionScore: 0.8,
        },
        answer: answers[0],
      },
      {
        question: {
          questionId: "candidate-b",
          questionVersion: 2,
          similarQuestionRank: 2,
          similarQuestionScore: 0.8,
        },
        answer: answers[1],
      },
    ]);
    expect(loadLatestPublishedAiAnswers).toHaveBeenCalledWith([
      { questionId: "candidate-a", questionVersion: 3 },
      { questionId: "candidate-b", questionVersion: 2 },
    ]);
  });

  it("caps source candidates at the Similar Questions result limit", async () => {
    const edges = Array.from({ length: 10 }, (_, index) =>
      edge(`candidate-${index}`, 1, index + 1),
    );
    let requested: InternalKnowledgeQuestionVersion[] = [];

    await loadInternalKnowledgeAnswerCandidates(source, {
      loadReadySimilarQuestionEdges: async () => edges,
      loadEligibleCurrentCandidateVersions: async (references) => {
        requested = references;
        return references;
      },
      loadLatestPublishedAiAnswers: async () => [],
    });

    expect(requested).toHaveLength(8);
    expect(requested[0]?.questionId).toBe("candidate-0");
    expect(requested[7]?.questionId).toBe("candidate-7");
  });
});
