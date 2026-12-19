import type { LLMMetadata } from "../../../src/infrastructure/llm-gateway/services/llm-gateway.types.js";

import type { ChunkingJudgeResult } from "./schema.js";

type ChunkingJudgeExecution = {
  result: ChunkingJudgeResult;
  metadata: LLMMetadata;
};

export type { ChunkingJudgeExecution };
