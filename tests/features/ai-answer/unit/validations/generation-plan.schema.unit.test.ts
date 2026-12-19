import { describe, expect, it } from "vitest";

import { generationPlanSchema } from "../../../../../src/features/ai-answer/validations/generation-plan.schema.js";

const generationPlan = {
  schemaVersion: "2",
  modelTier: "STANDARD",
  reasoningEffort: "MEDIUM",
  retrievalSources: [
    {
      type: "INTERNAL_KNOWLEDGE",
      objectives: ["Find relevant internal evidence"],
      maxCalls: 1,
      maxEvidenceTokens: 1000,
    },
  ],
  maxTotalToolCalls: 1,
  maxTotalEvidenceTokens: 1000,
  generationObjectives: ["Answer the user's question"],
};

describe("generation plan internal knowledge source", () => {
  it("accepts INTERNAL_KNOWLEDGE with its configured source limits", () => {
    expect(generationPlanSchema.parse(generationPlan)).toEqual(generationPlan);
  });

  it("rejects the previous source name", () => {
    expect(() =>
      generationPlanSchema.parse({
        ...generationPlan,
        retrievalSources: [
          {
            ...generationPlan.retrievalSources[0],
            type: "INTERNAL_AI_ANSWERS",
          },
        ],
      }),
    ).toThrow();
  });
});
