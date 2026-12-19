import { describe, expect, it } from "vitest";

import {
  aiAnswerRetrievalConfigSchema,
  aiAnswerRetrievalEnvSchema,
} from "../../../../../../src/features/ai-answer/validations/config/ai-answer-retrieval.schema.js";

const denseThresholdEnvName =
  "AI_ANSWER_RETRIEVAL_INTERNAL_KNOWLEDGE_DENSE_RELEVANCE_THRESHOLD";

describe("AI Answer retrieval configuration", () => {
  it("defaults the Dense relevance threshold to the calibrated value", () => {
    const config = aiAnswerRetrievalConfigSchema.parse({});

    expect(config.internalKnowledgeDenseRelevanceThreshold).toBe(
      0.4112530383409658,
    );
  });

  it("accepts a server-side Dense threshold override within cosine bounds", () => {
    const config = aiAnswerRetrievalEnvSchema.parse({
      [denseThresholdEnvName]: "0.5",
    });

    expect(
      config.AI_ANSWER_RETRIEVAL_INTERNAL_KNOWLEDGE_DENSE_RELEVANCE_THRESHOLD,
    ).toBe(0.5);
  });

  it.each(["-0.1", "1.1", "not-a-number"])(
    "rejects an invalid Dense threshold: %s",
    (value) => {
      expect(
        aiAnswerRetrievalEnvSchema.safeParse({
          [denseThresholdEnvName]: value,
        }).success,
      ).toBe(false);
    },
  );
});
