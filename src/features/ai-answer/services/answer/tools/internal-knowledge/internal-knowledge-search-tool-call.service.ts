import type { InternalKnowledgeEvidence } from "./internal-knowledge.types.js";
import {
  executeInternalKnowledgeSearch,
  type InternalKnowledgeSearchDependencies,
} from "./internal-knowledge-search.service.js";

import {
  internalKnowledgeSearchToolExecutionResultSchema,
  MAX_INTERNAL_KNOWLEDGE_SEARCH_RESULTS,
  type InternalKnowledgeSearchToolExecutionResult,
} from "../../../../validations/internal-knowledge-search.schema.js";

import {
  parseInternalKnowledgeSearchInput,
  prepareInternalKnowledgeSearchCall,
} from "./internal-knowledge-search.helper.js";

import { similarQuestionsRetrievalVersion } from "../../../../../question/services/similar-questions/similar-questions.shared.js";

import aiAnswerRetrievalLimits from "../../../../config/ai-answer-retrieval.config.js";

type InternalKnowledgeEvidenceTokenCounter = (
  evidence: readonly InternalKnowledgeEvidence[],
) => number;

type InternalKnowledgeSearchToolCallInput = {
  input: unknown;
  context: {
    sourceQuestionId: string;
    sourceQuestionVersion: number;
  };
  callsUsed: number;
  callLimit: number;
  evidenceTokensUsed: number;
  evidenceTokenLimit: number;
  countEvidenceTokens: InternalKnowledgeEvidenceTokenCounter;
};

type InternalKnowledgeSearchToolCallDependencies = Partial<
  Omit<InternalKnowledgeSearchDependencies, "countEvidenceTokens">
>;

const executeInternalKnowledgeSearchToolCall = async (
  {
    input,
    context,
    callsUsed,
    callLimit,
    evidenceTokensUsed,
    evidenceTokenLimit,
    countEvidenceTokens,
  }: InternalKnowledgeSearchToolCallInput,
  dependencies: InternalKnowledgeSearchToolCallDependencies = {},
): Promise<InternalKnowledgeSearchToolExecutionResult> => {
  const sourceLimits = aiAnswerRetrievalLimits.sources.INTERNAL_KNOWLEDGE;
  const budgetResult = prepareInternalKnowledgeSearchCall({
    input,
    callsUsed,
    callLimit: Math.min(callLimit, sourceLimits.maxCalls),
    evidenceTokensUsed,
    evidenceTokenLimit: Math.min(
      evidenceTokenLimit,
      sourceLimits.maxEvidenceTokens,
    ),
  });

  if (budgetResult.status !== "READY") {
    return internalKnowledgeSearchToolExecutionResultSchema.parse(budgetResult);
  }

  const parsedInput = parseInternalKnowledgeSearchInput(input);

  const searchResult = await executeInternalKnowledgeSearch(
    {
      query: parsedInput.query,
      sourceQuestionId: context.sourceQuestionId,
      sourceQuestionVersion: context.sourceQuestionVersion,
      retrievalVersion: similarQuestionsRetrievalVersion,
      retrievalMethod: "dense-v1",
      relevanceThreshold:
        aiAnswerRetrievalLimits.internalKnowledgeDenseRelevanceThreshold,
      remainingEvidenceTokens: budgetResult.remainingEvidenceTokens,
      resultLimit: MAX_INTERNAL_KNOWLEDGE_SEARCH_RESULTS,
    },
    {
      ...dependencies,
      countEvidenceTokens,
    },
  );

  return internalKnowledgeSearchToolExecutionResultSchema.parse(searchResult);
};

export { executeInternalKnowledgeSearchToolCall };
export type {
  InternalKnowledgeEvidenceTokenCounter,
  InternalKnowledgeSearchToolCallDependencies,
  InternalKnowledgeSearchToolCallInput,
};
