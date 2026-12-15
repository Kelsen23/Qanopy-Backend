import { loadJsonlCases } from "../shared/jsonl/load.js";

import type { KnowledgeBaseChunkingEvalCase } from "./schema.js";
import {
  knowledgeBaseChunkingEvalCaseSchema,
  knowledgeBaseChunkingEvalCaseSetSchema,
} from "./schema.js";

const loadKnowledgeBaseChunkingEvalCases = (
  filename: string,
): Promise<KnowledgeBaseChunkingEvalCase[]> =>
  loadJsonlCases(
    filename,
    knowledgeBaseChunkingEvalCaseSchema,
    "Knowledge Base chunking",
    {
      caseSetLabel: "Knowledge Base chunking eval case set",
      caseSetSchema: knowledgeBaseChunkingEvalCaseSetSchema,
    },
  );

export { loadKnowledgeBaseChunkingEvalCases };
