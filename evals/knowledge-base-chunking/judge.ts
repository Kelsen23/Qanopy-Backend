import type { LLMMetadata } from "../../src/infrastructure/llm-gateway/services/llm-gateway.types.js";

import llmGateway from "../../src/infrastructure/llm-gateway/services/llm-gateway.service.js";

import type {
  KnowledgeBaseChunkingJudgeInput,
  KnowledgeBaseChunkingPreparedCase,
} from "./runner.js";
import {
  knowledgeBaseChunkingDimensionSchema,
  knowledgeBaseChunkingJudgeResultSchema,
} from "./schema.js";
import type { KnowledgeBaseChunkingJudgeResult } from "./schema.js";
import { knowledgeBaseChunkingJudgePrompt } from "./judge.prompt.js";

const KNOWLEDGE_BASE_CHUNKING_JUDGE_PROMPT_VERSION =
  "knowledge-base-chunking-judge-v1";
const KNOWLEDGE_BASE_CHUNKING_JUDGE_TEMPERATURE = 0;
const KNOWLEDGE_BASE_CHUNKING_JUDGE_MAX_TOKENS = 3500;

const validateKnowledgeBaseChunkingJudgeResult = (
  result: KnowledgeBaseChunkingJudgeResult,
  input: KnowledgeBaseChunkingJudgeInput,
) => {
  const sourceBlockIds = new Set(
    input.sourceDocument.blocks.map(({ blockId }) => blockId),
  );
  const chunkIndices = new Set(
    input.chunks.map(({ chunkIndex }) => chunkIndex),
  );
  const dimensions = knowledgeBaseChunkingDimensionSchema.options;

  for (const dimension of dimensions) {
    const judgment = result.dimensions[dimension];

    for (const chunkIndex of judgment.chunkIndices) {
      if (!chunkIndices.has(chunkIndex)) {
        throw new Error(
          `Chunking eval judge referenced unknown chunk ${chunkIndex} in ${dimension}`,
        );
      }
    }

    for (const sourceBlockId of judgment.sourceBlockIds) {
      if (!sourceBlockIds.has(sourceBlockId)) {
        throw new Error(
          `Chunking eval judge referenced unknown source block ${sourceBlockId} in ${dimension}`,
        );
      }
    }
  }

  const overlapScore = result.dimensions.overlapUsefulness.score;
  const hasMultipleChunks = input.chunks.length > 1;

  if (hasMultipleChunks && overlapScore === null) {
    throw new Error(
      "Chunking eval judge marked overlap usefulness not applicable for a multi-chunk document",
    );
  }

  if (!hasMultipleChunks && overlapScore !== null) {
    throw new Error(
      "Chunking eval judge must mark overlap usefulness not applicable for a document with at most one chunk",
    );
  }

  for (const failure of result.criticalFailures) {
    for (const chunkIndex of failure.chunkIndices) {
      if (!chunkIndices.has(chunkIndex)) {
        throw new Error(
          `Chunking eval judge critical failure referenced unknown chunk ${chunkIndex}`,
        );
      }
    }

    for (const sourceBlockId of failure.sourceBlockIds) {
      if (!sourceBlockIds.has(sourceBlockId)) {
        throw new Error(
          `Chunking eval judge critical failure referenced unknown source block ${sourceBlockId}`,
        );
      }
    }
  }

  const criticalFailureDimensions = new Set(
    result.criticalFailures.map(({ dimension }) => dimension),
  );

  for (const dimension of dimensions) {
    if (
      result.dimensions[dimension].score === 0 &&
      !criticalFailureDimensions.has(dimension)
    ) {
      throw new Error(
        `Chunking eval judge omitted a critical failure for zero-scored dimension ${dimension}`,
      );
    }
  }

  return result;
};

type KnowledgeBaseChunkingJudgeExecution = {
  result: KnowledgeBaseChunkingJudgeResult;
  metadata: LLMMetadata;
};

const judgeKnowledgeBaseChunkingCase = async ({
  judgeInput,
}: KnowledgeBaseChunkingPreparedCase): Promise<KnowledgeBaseChunkingJudgeExecution> => {
  const response = await llmGateway.generate({
    feature: "knowledgeBaseChunkingEvalJudge",
    mode: "json",
    messages: [
      { role: "system", content: knowledgeBaseChunkingJudgePrompt },
      { role: "user", content: JSON.stringify(judgeInput) },
    ],
    temperature: KNOWLEDGE_BASE_CHUNKING_JUDGE_TEMPERATURE,
    maxTokens: KNOWLEDGE_BASE_CHUNKING_JUDGE_MAX_TOKENS,
    structuredOutput: { enabled: true, required: true },
    schema: knowledgeBaseChunkingJudgeResultSchema,
  });

  if (response.mode !== "json") {
    throw new Error("Knowledge Base chunking judge response was not JSON");
  }

  return {
    result: validateKnowledgeBaseChunkingJudgeResult(response.data, judgeInput),
    metadata: response.metadata,
  };
};

type KnowledgeBaseChunkingJudgeCaseResult =
  | {
      caseId: string;
      status: "COMPLETED";
      result: KnowledgeBaseChunkingJudgeResult;
      metadata: LLMMetadata;
    }
  | { caseId: string; status: "FAILED"; error: string };

const judgeKnowledgeBaseChunkingCases = async (
  cases: KnowledgeBaseChunkingPreparedCase[],
): Promise<KnowledgeBaseChunkingJudgeCaseResult[]> => {
  const results: KnowledgeBaseChunkingJudgeCaseResult[] = [];

  for (const evalCase of cases) {
    try {
      const execution = await judgeKnowledgeBaseChunkingCase(evalCase);

      results.push({
        caseId: evalCase.caseId,
        status: "COMPLETED",
        ...execution,
      });
    } catch (error) {
      results.push({
        caseId: evalCase.caseId,
        status: "FAILED",
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return results;
};

export {
  KNOWLEDGE_BASE_CHUNKING_JUDGE_PROMPT_VERSION,
  KNOWLEDGE_BASE_CHUNKING_JUDGE_TEMPERATURE,
  KNOWLEDGE_BASE_CHUNKING_JUDGE_MAX_TOKENS,
  judgeKnowledgeBaseChunkingCase,
  judgeKnowledgeBaseChunkingCases,
  validateKnowledgeBaseChunkingJudgeResult,
};
export type {
  KnowledgeBaseChunkingJudgeCaseResult,
  KnowledgeBaseChunkingJudgeExecution,
};
