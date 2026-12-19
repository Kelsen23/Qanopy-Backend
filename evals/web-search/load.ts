import { loadJsonlCases } from "../shared/jsonl/load.js";

import type { WebSearchEvalCase } from "./schema.js";
import {
  webSearchEvalCaseSchema,
  webSearchEvalCaseSetSchema,
} from "./schema.js";

const loadWebSearchEvalCases = (filename: string): Promise<WebSearchEvalCase[]> =>
  loadJsonlCases(filename, webSearchEvalCaseSchema, "web search", {
    caseSetSchema: webSearchEvalCaseSetSchema,
  });

export { loadWebSearchEvalCases };
