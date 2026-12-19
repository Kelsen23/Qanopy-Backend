import { loadJsonlCases } from "../shared/jsonl/load.js";

import type { InternalKnowledgeChunkingEvalCase } from "./schema.js";
import {
  internalKnowledgeChunkingEvalCaseSchema,
  internalKnowledgeChunkingEvalCaseSetSchema,
} from "./schema.js";

const loadInternalKnowledgeChunkingEvalCases = (
  filename: string,
): Promise<InternalKnowledgeChunkingEvalCase[]> =>
  loadJsonlCases(
    filename,
    internalKnowledgeChunkingEvalCaseSchema,
    "internal knowledge chunking",
    {
      caseSetLabel: "internal knowledge chunking eval case set",
      caseSetSchema: internalKnowledgeChunkingEvalCaseSetSchema,
    },
  );

export { loadInternalKnowledgeChunkingEvalCases };
