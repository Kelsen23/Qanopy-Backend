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
import aiAnswerRetrievalLimits from "../../../../config/ai-answer-retrieval.config.js";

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
  const coveredChunkIds = new Set<string>();
  let evidenceTokensUsed = 0;

  for (const candidate of candidates) {
    const text = candidate.text.trim();
    if (!text) continue;
    if (coveredChunkIds.has(candidate.chunkId)) continue;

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
    let selectedEvidence = candidateEvidence;
    let selectedEvidenceTokens: number;

    try {
      selectedEvidenceTokens = countEvidenceTokens([
        ...evidence,
        selectedEvidence,
      ]);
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
      !Number.isSafeInteger(selectedEvidenceTokens) ||
      selectedEvidenceTokens < 1
    ) {
      return knowledgeBaseSearchAdapterResultSchema.parse({
        status: "TOKENIZATION_UNAVAILABLE",
        message:
          "Knowledge Base evidence token counting returned an invalid count. Continue without Knowledge Base evidence.",
      });
    }

    if (selectedEvidenceTokens > remainingEvidenceTokens) continue;

    const includedContextChunkIds: string[] = [];
    const contextChunks = [...candidate.contextChunks].sort(
      (left, right) =>
        Math.abs(left.chunkIndex - candidate.chunkIndex) -
          Math.abs(right.chunkIndex - candidate.chunkIndex) ||
        left.chunkIndex - right.chunkIndex,
    );

    for (const contextChunk of contextChunks) {
      if (
        coveredChunkIds.has(contextChunk.chunkId) ||
        includedContextChunkIds.includes(contextChunk.chunkId)
      ) {
        continue;
      }

      const contextEvidenceText = [
        {
          chunkId: candidate.chunkId,
          chunkIndex: candidate.chunkIndex,
          text,
        },
        ...includedContextChunkIds.map((chunkId) => {
          const includedChunk = contextChunks.find(
            (candidateChunk) => candidateChunk.chunkId === chunkId,
          );

          if (!includedChunk) {
            throw new Error("Knowledge Base context chunk was not found");
          }

          return includedChunk;
        }),
        contextChunk,
      ]
        .sort((left, right) => left.chunkIndex - right.chunkIndex)
        .map((chunk) =>
          chunk.chunkId === candidate.chunkId
            ? `[Retrieved passage]\n${chunk.text}`
            : `[Adjacent section context]\n${chunk.text}`,
        )
        .join("\n\n");
      const expandedEvidence = {
        ...candidateEvidence,
        evidenceId: createKnowledgeBaseEvidenceId(
          candidate.canonicalUrl,
          contextEvidenceText,
        ),
        text: contextEvidenceText,
      };
      let expandedEvidenceTokens: number;

      try {
        expandedEvidenceTokens = countEvidenceTokens([
          ...evidence,
          expandedEvidence,
        ]);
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
        !Number.isSafeInteger(expandedEvidenceTokens) ||
        expandedEvidenceTokens < 1
      ) {
        return knowledgeBaseSearchAdapterResultSchema.parse({
          status: "TOKENIZATION_UNAVAILABLE",
          message:
            "Knowledge Base evidence token counting returned an invalid count. Continue without Knowledge Base evidence.",
        });
      }

      if (expandedEvidenceTokens > remainingEvidenceTokens) continue;

      selectedEvidence = expandedEvidence;
      selectedEvidenceTokens = expandedEvidenceTokens;
      includedContextChunkIds.push(contextChunk.chunkId);
    }

    if (seenEvidenceIds.has(selectedEvidence.evidenceId)) continue;

    seenEvidenceIds.add(selectedEvidence.evidenceId);
    seenEvidenceIds.add(evidenceId);
    coveredChunkIds.add(candidate.chunkId);
    includedContextChunkIds.forEach((chunkId) => coveredChunkIds.add(chunkId));
    evidence.push(selectedEvidence);
    evidenceTokensUsed = selectedEvidenceTokens;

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
  const sourceLimits = aiAnswerRetrievalLimits.sources.KNOWLEDGE_BASE;
  const budgetResult = prepareKnowledgeBaseSearchCall({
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
