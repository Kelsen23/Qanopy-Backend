import mongoose from "mongoose";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { loadInternalKnowledgeAnswerCandidates } from "../../../../../../../../src/features/ai-answer/services/answer/tools/internal-knowledge/internal-knowledge-source.service.js";

const modelMocks = vi.hoisted(() => ({
  questionAggregate: vi.fn(),
  questionVersionExists: vi.fn(),
  questionVersionFind: vi.fn(),
  similarQuestionFind: vi.fn(),
  aiAnswerFind: vi.fn(),
}));

vi.mock(
  "../../../../../../../../src/features/question/models/question.model.js",
  () => ({
    default: { aggregate: modelMocks.questionAggregate },
  }),
);
vi.mock(
  "../../../../../../../../src/features/question/models/question-version.model.js",
  () => ({
    default: {
      exists: modelMocks.questionVersionExists,
      find: modelMocks.questionVersionFind,
    },
  }),
);
vi.mock(
  "../../../../../../../../src/features/question/models/similar-question.model.js",
  () => ({
    default: { find: modelMocks.similarQuestionFind },
  }),
);
vi.mock(
  "../../../../../../../../src/features/ai-answer/models/ai-answer.model.js",
  () => ({
    default: { find: modelMocks.aiAnswerFind },
  }),
);

const sourceQuestionId = "650000000000000000000001";
const candidateQuestionId = "650000000000000000000002";
const sourceQuestionObjectId = new mongoose.Types.ObjectId(sourceQuestionId);
const candidateQuestionObjectId = new mongoose.Types.ObjectId(
  candidateQuestionId,
);

const makeLeanQuery = (result: unknown[]) => {
  const query = {
    sort: vi.fn(() => query),
    limit: vi.fn(() => query),
    select: vi.fn(() => query),
    lean: vi.fn(async () => result),
  };

  return query;
};

describe("Internal Knowledge Mongo candidate resolution", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    modelMocks.questionAggregate.mockImplementation(
      async (pipeline: Array<Record<string, Record<string, unknown>>>) => {
        const match = pipeline[0]?.$match;

        if (String(match?._id) === sourceQuestionId) {
          return [{ _id: sourceQuestionObjectId }];
        }

        return [
          {
            _id: candidateQuestionObjectId,
            currentVersion: 2,
          },
        ];
      },
    );
    modelMocks.questionVersionExists.mockResolvedValue(true);
    modelMocks.questionVersionFind.mockReturnValue(
      makeLeanQuery([
        {
          questionId: candidateQuestionObjectId,
          version: 2,
        },
      ]),
    );
    modelMocks.similarQuestionFind.mockReturnValue(
      makeLeanQuery([
        {
          targetQuestionId: candidateQuestionObjectId,
          targetVersion: 1,
          rank: 1,
          score: 0.95,
        },
        {
          targetQuestionId: candidateQuestionObjectId,
          targetVersion: 2,
          rank: 2,
          score: 0.91,
        },
      ]),
    );
    modelMocks.aiAnswerFind.mockReturnValue(
      makeLeanQuery([
        {
          _id: "660000000000000000000003",
          questionId: candidateQuestionObjectId,
          questionVersion: 2,
          aiAnswerVersion: 3,
          body: "The latest indexed answer version has sufficient content.",
          meta: {},
        },
        {
          _id: "660000000000000000000002",
          questionId: candidateQuestionObjectId,
          questionVersion: 2,
          aiAnswerVersion: 2,
          body: "An older answer version is not selected here.",
          meta: {},
        },
      ]),
    );
  });

  it("keeps only the current eligible candidate and resolves its newest answer", async () => {
    const result = await loadInternalKnowledgeAnswerCandidates({
      sourceQuestionId,
      sourceQuestionVersion: 4,
      retrievalVersion: "dense-v1",
    });

    expect(result.status).toBe("READY");
    expect(result.candidates).toEqual([
      {
        question: {
          questionId: candidateQuestionId,
          questionVersion: 2,
          similarQuestionRank: 2,
          similarQuestionScore: 0.91,
        },
        answer: {
          id: "660000000000000000000003",
          questionId: candidateQuestionId,
          questionVersion: 2,
          aiAnswerVersion: 3,
          body: "The latest indexed answer version has sufficient content.",
          metadata: {},
        },
      },
    ]);

    expect(modelMocks.similarQuestionFind).toHaveBeenCalledWith({
      sourceQuestionId,
      sourceVersion: 4,
      retrievalVersion: "dense-v1",
      score: { $gte: 0.7 },
    });
    expect(modelMocks.questionVersionFind).toHaveBeenCalledWith({
      $or: [
        {
          questionId: candidateQuestionObjectId,
          version: 2,
          isActive: true,
          moderationStatus: { $in: ["APPROVED", "FLAGGED"] },
        },
      ],
    });
    expect(modelMocks.questionAggregate.mock.calls[0]?.[0]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          $match: expect.objectContaining({
            _id: sourceQuestionObjectId,
            currentVersion: 4,
            isActive: true,
            isDeleted: false,
          }),
        }),
      ]),
    );
    expect(modelMocks.questionAggregate.mock.calls[1]?.[0]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          $match: expect.objectContaining({
            "processingState.questionEligibilityStatus": "ALLOWED",
            "processingState.securityVerifierStatus": {
              $in: ["NOT_REQUIRED", "ALLOWED", "ALLOWED_WITH_CONSTRAINTS"],
            },
            "processingState.embeddingStatus": "READY",
          }),
        }),
      ]),
    );
    expect(modelMocks.aiAnswerFind).toHaveBeenCalledWith({
      $or: [
        {
          questionId: candidateQuestionObjectId,
          questionVersion: 2,
        },
      ],
    });
  });
});
