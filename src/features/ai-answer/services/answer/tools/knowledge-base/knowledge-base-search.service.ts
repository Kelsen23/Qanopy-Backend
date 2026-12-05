import { createHash } from "node:crypto";

import type {
  KnowledgeBaseSearchAdapterResult,
  KnowledgeBaseSearchEvidence,
  KnowledgeBaseSearchToolInput,
  KnowledgeBaseSearchToolExecutionResult,
} from "../../../../validations/knowledge-base-search.schema.js";
import type { KnowledgeBaseRetrievalCandidate } from "../../../../../knowledge-base/services/retrieval/retrieval.types.js";

import { searchKnowledgeBase } from "../../../../../knowledge-base/services/retrieval/knowledge-base-search.service.js";
import { KnowledgeBaseIndexUnavailableError } from "../../../../../knowledge-base/services/retrieval/knowledge-base-search.error.js";

import {
  parseKnowledgeBaseSearchInput,
  prepareKnowledgeBaseSearchCall,
} from "./knowledge-base-search.helper.js";

import {
  MAX_KNOWLEDGE_BASE_SEARCH_RESULTS,
  knowledgeBaseSearchAdapterResultSchema,
  knowledgeBaseSearchToolInputSchema,
  knowledgeBaseSearchToolExecutionResultSchema,
} from "../../../../validations/knowledge-base-search.schema.js";

type KnowledgeBaseEvidenceTokenCounter = (
  evidence: readonly KnowledgeBaseSearchEvidence[],
) => number;

const createKnowledgeBaseEvidenceId = (canonicalUrl: string, text: string) =>
  createHash("sha256")
    .update(`${canonicalUrl}\n${text}`)
    .digest("hex")
    .slice(0, 24);

const executeKnowledgeBaseSearch = async ({
  query,
  filters,
  remainingEvidenceTokens,
  countEvidenceTokens,
}: KnowledgeBaseSearchToolInput & {
  remainingEvidenceTokens: number;
  countEvidenceTokens: KnowledgeBaseEvidenceTokenCounter;
}): Promise<KnowledgeBaseSearchAdapterResult> => {
  const parsedInput = knowledgeBaseSearchToolInputSchema.safeParse({
    query,
    filters,
  });

  if (!parsedInput.success) {
    return knowledgeBaseSearchAdapterResultSchema.parse({
      status: "INVALID_ARGUMENTS",
      message:
        "Invalid Knowledge Base search arguments. Correct the query or content filters and try again.",
    });
  }

  if (
    !Number.isSafeInteger(remainingEvidenceTokens) ||
    remainingEvidenceTokens < 1
  ) {
    return knowledgeBaseSearchAdapterResultSchema.parse({
      status: "BUDGET_EXHAUSTED",
      message:
        "The Knowledge Base evidence-token budget is exhausted. Continue without further Knowledge Base evidence.",
    });
  }

  let candidates: KnowledgeBaseRetrievalCandidate[];

  try {
    candidates = await searchKnowledgeBase({
      query: parsedInput.data.query,
      filters: parsedInput.data.filters,
      limit: MAX_KNOWLEDGE_BASE_SEARCH_RESULTS,
    });
  } catch (error) {
    console.error("[Knowledge Base search] Retrieval failed:", error);

    if (error instanceof KnowledgeBaseIndexUnavailableError) {
      return knowledgeBaseSearchAdapterResultSchema.parse({
        status: "INDEX_UNAVAILABLE",
        message:
          "Knowledge Base content is not indexed yet. Continue without Knowledge Base evidence.",
        retryable: false,
      });
    }

    return knowledgeBaseSearchAdapterResultSchema.parse({
      status: "RETRIEVAL_UNAVAILABLE",
      message:
        "Knowledge Base search could not be completed. Continue without Knowledge Base evidence.",
    });
  }

  if (candidates.length === 0) {
    return knowledgeBaseSearchAdapterResultSchema.parse({
      status: "NO_RESULTS",
      message:
        "Knowledge Base search found no eligible evidence for this query and filter combination.",
    });
  }

  const retrievedAt = new Date().toISOString();
  const evidence: KnowledgeBaseSearchEvidence[] = [];
  const seenEvidenceIds = new Set<string>();
  let evidenceTokensUsed = 0;

  for (const candidate of candidates) {
    const text = candidate.text.trim();
    if (!text) continue;

    const evidenceId = createKnowledgeBaseEvidenceId(
      candidate.canonicalUrl,
      text,
    );
    if (seenEvidenceIds.has(evidenceId)) continue;

    const candidateEvidence: KnowledgeBaseSearchEvidence = {
      evidenceId,
      chunkId: candidate.chunkId,
      text,
      title: candidate.title,
      canonicalUrl: candidate.canonicalUrl,
      publisher: candidate.publisher,
      sourceType: candidate.sourceType,
      ...(candidate.technology ? { technology: candidate.technology } : {}),
      versions: candidate.versions,
      headingPath: candidate.headingPath,
    };
    const nextEvidence = [...evidence, candidateEvidence];
    let nextEvidenceTokensUsed: number;

    try {
      nextEvidenceTokensUsed = countEvidenceTokens(nextEvidence);
    } catch (error) {
      console.error(
        "[Knowledge Base search] Evidence token counting failed:",
        error,
      );

      return knowledgeBaseSearchAdapterResultSchema.parse({
        status: "TOKENIZATION_UNAVAILABLE",
        message:
          "Knowledge Base evidence could not be safely counted for the selected answer model. Continue without Knowledge Base evidence.",
      });
    }

    if (
      !Number.isSafeInteger(nextEvidenceTokensUsed) ||
      nextEvidenceTokensUsed < 1
    ) {
      return knowledgeBaseSearchAdapterResultSchema.parse({
        status: "TOKENIZATION_UNAVAILABLE",
        message:
          "Knowledge Base evidence token counting returned an invalid count. Continue without Knowledge Base evidence.",
      });
    }

    if (nextEvidenceTokensUsed > remainingEvidenceTokens) continue;

    seenEvidenceIds.add(evidenceId);
    evidence.push(candidateEvidence);
    evidenceTokensUsed = nextEvidenceTokensUsed;

    if (evidence.length >= MAX_KNOWLEDGE_BASE_SEARCH_RESULTS) break;
  }

  if (evidence.length === 0) {
    return knowledgeBaseSearchAdapterResultSchema.parse({
      status: "NO_RESULTS",
      message:
        "Knowledge Base returned no passages that fit the remaining evidence-token budget.",
    });
  }

  return knowledgeBaseSearchAdapterResultSchema.parse({
    status: "SEARCH_COMPLETE",
    evidence,
    evidenceTokensUsed,
    retrievedAt,
  });
};

const executeKnowledgeBaseSearchToolCall = async ({
  input,
  callsUsed,
  callLimit,
  evidenceTokensUsed,
  evidenceTokenLimit,
  countEvidenceTokens,
}: {
  input: unknown;
  callsUsed: number;
  callLimit: number;
  evidenceTokensUsed: number;
  evidenceTokenLimit: number;
  countEvidenceTokens: KnowledgeBaseEvidenceTokenCounter;
}): Promise<KnowledgeBaseSearchToolExecutionResult> => {
  const budgetResult = prepareKnowledgeBaseSearchCall({
    input,
    callsUsed,
    callLimit,
    evidenceTokensUsed,
    evidenceTokenLimit,
  });

  if (budgetResult.status !== "READY") {
    return knowledgeBaseSearchToolExecutionResultSchema.parse(budgetResult);
  }

  const parsedInput = parseKnowledgeBaseSearchInput(input);
  const result = await executeKnowledgeBaseSearch({
    ...parsedInput,
    remainingEvidenceTokens: budgetResult.remainingEvidenceTokens,
    countEvidenceTokens,
  });

  return knowledgeBaseSearchToolExecutionResultSchema.parse(result);
};

export { executeKnowledgeBaseSearch, executeKnowledgeBaseSearchToolCall };
export type { KnowledgeBaseEvidenceTokenCounter };
