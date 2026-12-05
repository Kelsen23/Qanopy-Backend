import {
  knowledgeBaseSearchToolInputSchema,
  knowledgeBaseSearchToolResultSchema,
} from "../../../../validations/knowledge-base-search.schema.js";

import type {
  KnowledgeBaseSearchToolInput,
  KnowledgeBaseSearchToolResult,
} from "../../../../validations/knowledge-base-search.schema.js";

const prepareKnowledgeBaseSearchCall = ({
  input,
  callsUsed,
  callLimit,
  evidenceTokensUsed,
  evidenceTokenLimit,
}: {
  input: unknown;
  callsUsed: number;
  callLimit: number;
  evidenceTokensUsed: number;
  evidenceTokenLimit: number;
}): KnowledgeBaseSearchToolResult => {
  const parsedInput = knowledgeBaseSearchToolInputSchema.safeParse(input);

  if (!parsedInput.success) {
    return knowledgeBaseSearchToolResultSchema.parse({
      status: "INVALID_ARGUMENTS",
      message:
        "Invalid Knowledge Base search arguments. Provide a non-empty query up to 400 characters and supported content filters.",
    });
  }

  if (
    !Number.isSafeInteger(callsUsed) ||
    callsUsed < 0 ||
    !Number.isSafeInteger(callLimit) ||
    callLimit < 0 ||
    !Number.isSafeInteger(evidenceTokensUsed) ||
    evidenceTokensUsed < 0 ||
    !Number.isSafeInteger(evidenceTokenLimit) ||
    evidenceTokenLimit < 0
  ) {
    throw new Error(
      "Knowledge Base search usage and limits must be non-negative integers",
    );
  }

  const remainingCalls = callLimit - callsUsed;
  const remainingEvidenceTokens = evidenceTokenLimit - evidenceTokensUsed;
  const drainedLimits: Array<"calls" | "evidence_tokens"> = [];

  if (remainingCalls <= 0) drainedLimits.push("calls");
  if (remainingEvidenceTokens <= 0) drainedLimits.push("evidence_tokens");

  if (drainedLimits.length > 0) {
    return knowledgeBaseSearchToolResultSchema.parse({
      status: "LIMITS_DRAINED",
      drainedLimits,
      message: `Knowledge Base search ${drainedLimits.join(" and ")} limit reached. Continue without further Knowledge Base searches.`,
    });
  }

  return knowledgeBaseSearchToolResultSchema.parse({
    status: "READY",
    remainingCalls,
    remainingEvidenceTokens,
  });
};

const parseKnowledgeBaseSearchInput = (input: unknown) =>
  knowledgeBaseSearchToolInputSchema.parse(
    input,
  ) as KnowledgeBaseSearchToolInput;

export { parseKnowledgeBaseSearchInput, prepareKnowledgeBaseSearchCall };
