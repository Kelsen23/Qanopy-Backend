import mongoose from "mongoose";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createAiAnswerIndexJobData,
  indexAiAnswer,
} from "../../../../../../src/features/ai-answer/services/indexing/internal-knowledge-index.service.js";

const modelMocks = vi.hoisted(() => ({
  aiAnswerFindById: vi.fn(),
  questionVersionFindOne: vi.fn(),
  indexStateFindOne: vi.fn(),
  indexStateClaim: vi.fn(),
  chunkBulkWrite: vi.fn(),
  embeddingBulkWrite: vi.fn(),
}));

vi.mock(
  "../../../../../../src/features/ai-answer/models/ai-answer.model.js",
  () => ({
    default: { findById: modelMocks.aiAnswerFindById },
  }),
);
vi.mock(
  "../../../../../../src/features/question/models/question-version.model.js",
  () => ({
    default: { findOne: modelMocks.questionVersionFindOne },
  }),
);
vi.mock(
  "../../../../../../src/features/ai-answer/models/ai-answer-index-state.model.js",
  () => ({
    default: {
      findOne: modelMocks.indexStateFindOne,
      findOneAndUpdate: modelMocks.indexStateClaim,
    },
  }),
);
vi.mock(
  "../../../../../../src/features/ai-answer/models/ai-answer-chunk.model.js",
  () => ({
    default: { bulkWrite: modelMocks.chunkBulkWrite },
  }),
);
vi.mock(
  "../../../../../../src/features/ai-answer/models/ai-answer-chunk-embedding.model.js",
  () => ({
    default: { bulkWrite: modelMocks.embeddingBulkWrite },
  }),
);

const answerId = "650000000000000000000001";
const questionId = new mongoose.Types.ObjectId("650000000000000000000002");
const answer = {
  _id: new mongoose.Types.ObjectId(answerId),
  questionId,
  questionVersion: 2,
  aiAnswerVersion: 3,
  body: "A persisted AI Answer with enough source text.",
};

const makeQuery = (result: unknown) => {
  const query = {
    select: vi.fn(() => query),
    lean: vi.fn(async () => result),
  };

  return query;
};

describe("Internal Knowledge answer indexing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    modelMocks.aiAnswerFindById.mockReturnValue(makeQuery(answer));
    modelMocks.questionVersionFindOne.mockReturnValue(
      makeQuery({ title: "How to resolve a database deadlock" }),
    );
    modelMocks.indexStateFindOne.mockReturnValue(
      makeQuery({ status: "READY" }),
    );
  });

  it("treats retrying an already ready answer index as idempotent", async () => {
    const jobData = await createAiAnswerIndexJobData(answerId);

    await expect(indexAiAnswer(jobData)).resolves.toEqual({ status: "READY" });
    await expect(indexAiAnswer(jobData)).resolves.toEqual({ status: "READY" });

    expect(modelMocks.indexStateFindOne).toHaveBeenCalledTimes(2);
    expect(modelMocks.indexStateClaim).not.toHaveBeenCalled();
    expect(modelMocks.chunkBulkWrite).not.toHaveBeenCalled();
    expect(modelMocks.embeddingBulkWrite).not.toHaveBeenCalled();
  });
});
