import {
  internalKnowledgeSearchToolInputSchema,
  internalKnowledgeSearchToolResultSchema,
} from "../../../../validations/internal-knowledge-search.schema.js";

import type {
  InternalKnowledgeSearchToolInput,
  InternalKnowledgeSearchToolResult,
} from "../../../../validations/internal-knowledge-search.schema.js";

const prepareInternalKnowledgeSearchCall = ({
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
}): InternalKnowledgeSearchToolResult => {
  const parsedInput = internalKnowledgeSearchToolInputSchema.safeParse(input);

  if (!parsedInput.success) {
    return internalKnowledgeSearchToolResultSchema.parse({
      status: "INVALID_ARGUMENTS",
      message:
        "Invalid internal knowledge search arguments. Provide a non-empty query up to 400 characters.",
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
      "Internal knowledge search usage and limits must be non-negative integers",
    );
  }

  const remainingCalls = callLimit - callsUsed;
  const remainingEvidenceTokens = evidenceTokenLimit - evidenceTokensUsed;
  const drainedLimits: Array<"calls" | "evidence_tokens"> = [];

  if (remainingCalls <= 0) drainedLimits.push("calls");
  if (remainingEvidenceTokens <= 0) drainedLimits.push("evidence_tokens");

  if (drainedLimits.length > 0) {
    return internalKnowledgeSearchToolResultSchema.parse({
      status: "LIMITS_DRAINED",
      drainedLimits,
      message: `Internal knowledge search ${drainedLimits.join(" and ")} limit reached. Continue without further internal knowledge searches.`,
    });
  }

  return internalKnowledgeSearchToolResultSchema.parse({
    status: "READY",
    remainingCalls,
    remainingEvidenceTokens,
  });
};

const parseInternalKnowledgeSearchInput = (input: unknown) =>
  internalKnowledgeSearchToolInputSchema.parse(
    input,
  ) as InternalKnowledgeSearchToolInput;

export {
  parseInternalKnowledgeSearchInput,
  prepareInternalKnowledgeSearchCall,
};
