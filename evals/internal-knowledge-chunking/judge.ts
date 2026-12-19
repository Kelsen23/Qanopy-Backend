import llmGateway from "../../src/infrastructure/llm-gateway/services/llm-gateway.service.js";

import type {
  ChunkingJudgeCaseResult,
  ChunkingJudgeInput,
  ChunkingJudgeResult,
  PreparedChunkingJudgeCase,
} from "../shared/chunking-judge/schema.js";
import type { ChunkingJudgeExecution } from "../shared/chunking-judge/types.js";
import { chunkingJudgeResultSchema } from "../shared/chunking-judge/schema.js";
import { validateChunkingJudgeResult } from "../shared/chunking-judge/validate.js";
import { internalKnowledgeChunkingJudgePrompt } from "./judge.prompt.js";

const INTERNAL_KNOWLEDGE_CHUNKING_JUDGE_PROMPT_VERSION =
  "internal-knowledge-chunking-judge-v1";
const INTERNAL_KNOWLEDGE_CHUNKING_JUDGE_TEMPERATURE = 0;
const INTERNAL_KNOWLEDGE_CHUNKING_JUDGE_MAX_TOKENS = 3500;

const validateInternalKnowledgeChunkingJudgeResult = (
  result: ChunkingJudgeResult,
  input: ChunkingJudgeInput,
) => validateChunkingJudgeResult(result, input);

type InternalKnowledgeChunkingJudgeExecution = ChunkingJudgeExecution;

const judgeInternalKnowledgeChunkingCase = async ({
  judgeInput,
}: PreparedChunkingJudgeCase): Promise<InternalKnowledgeChunkingJudgeExecution> => {
  const response = await llmGateway.generate({
    feature: "chunkingEvalJudge",
    mode: "json",
    messages: [
      { role: "system", content: internalKnowledgeChunkingJudgePrompt },
      { role: "user", content: JSON.stringify(judgeInput) },
    ],
    temperature: INTERNAL_KNOWLEDGE_CHUNKING_JUDGE_TEMPERATURE,
    maxTokens: INTERNAL_KNOWLEDGE_CHUNKING_JUDGE_MAX_TOKENS,
    structuredOutput: { enabled: true, required: true },
    schema: chunkingJudgeResultSchema,
  });

  if (response.mode !== "json") {
    throw new Error("Internal knowledge chunking judge response was not JSON");
  }

  return {
    result: validateInternalKnowledgeChunkingJudgeResult(
      response.data,
      judgeInput,
    ),
    metadata: response.metadata,
  };
};

type InternalKnowledgeChunkingJudgeCaseResult = ChunkingJudgeCaseResult;

const judgeInternalKnowledgeChunkingCases = async (
  cases: PreparedChunkingJudgeCase[],
): Promise<InternalKnowledgeChunkingJudgeCaseResult[]> => {
  const results: InternalKnowledgeChunkingJudgeCaseResult[] = [];

  for (const evalCase of cases) {
    try {
      const execution = await judgeInternalKnowledgeChunkingCase(evalCase);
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
  INTERNAL_KNOWLEDGE_CHUNKING_JUDGE_PROMPT_VERSION,
  INTERNAL_KNOWLEDGE_CHUNKING_JUDGE_TEMPERATURE,
  INTERNAL_KNOWLEDGE_CHUNKING_JUDGE_MAX_TOKENS,
  judgeInternalKnowledgeChunkingCase,
  judgeInternalKnowledgeChunkingCases,
  validateInternalKnowledgeChunkingJudgeResult,
};
export type { InternalKnowledgeChunkingJudgeCaseResult };
