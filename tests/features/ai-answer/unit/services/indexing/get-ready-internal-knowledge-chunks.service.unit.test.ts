import mongoose from "mongoose";
import { beforeEach, describe, expect, it, vi } from "vitest";

const modelMocks = vi.hoisted(() => ({
  aiAnswerFindById: vi.fn(),
  questionVersionFindOne: vi.fn(),
  indexStateFindOne: vi.fn(),
  chunkFind: vi.fn(),
  embeddingFind: vi.fn(),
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
    default: { findOne: modelMocks.indexStateFindOne },
  }),
);
vi.mock(
  "../../../../../../src/features/ai-answer/models/ai-answer-chunk.model.js",
  () => ({
    default: { find: modelMocks.chunkFind },
  }),
);
vi.mock(
  "../../../../../../src/features/ai-answer/models/ai-answer-chunk-embedding.model.js",
  () => ({
    default: { find: modelMocks.embeddingFind },
  }),
);

import { getLlmFeatureRoute } from "../../../../../../src/infrastructure/llm-gateway/llm-gateway.config.js";
import { getReadyInternalKnowledgeChunks } from "../../../../../../src/features/ai-answer/services/indexing/get-ready-internal-knowledge-chunks.service.js";
import { INTERNAL_KNOWLEDGE_EMBEDDING_REPRESENTATION_VERSION } from "../../../../../../src/features/ai-answer/services/indexing/internal-knowledge-embedding.service.js";

const answerId = "650000000000000000000001";
const questionId = new mongoose.Types.ObjectId("650000000000000000000002");
const chunkId = new mongoose.Types.ObjectId("650000000000000000000003");
const model = getLlmFeatureRoute("embeddings").primary.model;

const makeQuery = (result: unknown) => {
  const query = {
    select: vi.fn(() => query),
    sort: vi.fn(() => query),
    lean: vi.fn(async () => result),
  };

  return query;
};

describe("ready Internal Knowledge chunks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    modelMocks.aiAnswerFindById.mockReturnValue(
      makeQuery({
        _id: new mongoose.Types.ObjectId(answerId),
        questionId,
        questionVersion: 2,
        body: "A persisted answer with enough source text.",
      }),
    );
    modelMocks.questionVersionFindOne.mockReturnValue(
      makeQuery({ title: "How to resolve a database deadlock" }),
    );
    modelMocks.indexStateFindOne.mockReturnValue(
      makeQuery({ chunkCount: 1, dimensions: 2 }),
    );
    modelMocks.chunkFind.mockReturnValue(
      makeQuery([
        {
          _id: chunkId,
          chunkIndex: 0,
          text: "Retry the transaction with bounded backoff.",
          headingPath: ["Deadlocks"],
        },
      ]),
    );
    modelMocks.embeddingFind.mockReturnValue(
      makeQuery([
        {
          chunkId,
          vector: [0.75, 0.25],
          dimensions: 2,
        },
      ]),
    );
  });

  it("does not expose chunks before their index is ready", async () => {
    modelMocks.indexStateFindOne.mockReturnValue(makeQuery(null));

    await expect(getReadyInternalKnowledgeChunks(answerId)).resolves.toEqual(
      [],
    );
    expect(modelMocks.chunkFind).not.toHaveBeenCalled();
  });

  it("rejects incomplete chunk sets for a ready index state", async () => {
    modelMocks.indexStateFindOne.mockReturnValue(
      makeQuery({ chunkCount: 2, dimensions: 2 }),
    );

    await expect(getReadyInternalKnowledgeChunks(answerId)).resolves.toEqual(
      [],
    );
    expect(modelMocks.embeddingFind).not.toHaveBeenCalled();
  });

  it("rejects a ready index with missing chunk embeddings", async () => {
    modelMocks.embeddingFind.mockReturnValue(makeQuery([]));

    await expect(getReadyInternalKnowledgeChunks(answerId)).resolves.toEqual(
      [],
    );
  });

  it("returns chunks only when every indexed vector is present and valid", async () => {
    await expect(getReadyInternalKnowledgeChunks(answerId)).resolves.toEqual([
      {
        chunkId,
        chunkIndex: 0,
        text: "Retry the transaction with bounded backoff.",
        headingPath: ["Deadlocks"],
        vector: [0.75, 0.25],
        model,
        dimensions: 2,
      },
    ]);

    expect(modelMocks.indexStateFindOne).toHaveBeenCalledWith(
      expect.objectContaining({
        answerId: new mongoose.Types.ObjectId(answerId),
        model,
        representationVersion:
          INTERNAL_KNOWLEDGE_EMBEDDING_REPRESENTATION_VERSION,
        status: "READY",
      }),
    );
  });
});
