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
import { knowledgeBaseChunkingJudgePrompt } from "./judge.prompt.js";

const KNOWLEDGE_BASE_CHUNKING_JUDGE_PROMPT_VERSION =
  "knowledge-base-chunking-judge-v1";
const KNOWLEDGE_BASE_CHUNKING_JUDGE_TEMPERATURE = 0;
const KNOWLEDGE_BASE_CHUNKING_JUDGE_MAX_TOKENS = 3500;

const validateKnowledgeBaseChunkingJudgeResult = (
  result: ChunkingJudgeResult,
  input: ChunkingJudgeInput,
) => validateChunkingJudgeResult(result, input);

type KnowledgeBaseChunkingJudgeExecution = ChunkingJudgeExecution;

const judgeKnowledgeBaseChunkingCase = async ({
  judgeInput,
}: PreparedChunkingJudgeCase): Promise<KnowledgeBaseChunkingJudgeExecution> => {
  const response = await llmGateway.generate({
    feature: "chunkingEvalJudge",
    mode: "json",
    messages: [
      { role: "system", content: knowledgeBaseChunkingJudgePrompt },
      { role: "user", content: JSON.stringify(judgeInput) },
    ],
    temperature: KNOWLEDGE_BASE_CHUNKING_JUDGE_TEMPERATURE,
    maxTokens: KNOWLEDGE_BASE_CHUNKING_JUDGE_MAX_TOKENS,
    structuredOutput: { enabled: true, required: true },
    schema: chunkingJudgeResultSchema,
  });

  if (response.mode !== "json") {
    throw new Error("Knowledge Base chunking judge response was not JSON");
  }

  return {
    result: validateKnowledgeBaseChunkingJudgeResult(response.data, judgeInput),
    metadata: response.metadata,
  };
};

type KnowledgeBaseChunkingJudgeCaseResult = ChunkingJudgeCaseResult;

const judgeKnowledgeBaseChunkingCases = async (
  cases: PreparedChunkingJudgeCase[],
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
