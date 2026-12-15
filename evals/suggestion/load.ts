import { loadJsonlCases } from "../shared/jsonl/load.js";

import type { SuggestionEvalCase } from "./schema.js";
import { suggestionEvalCaseSchema } from "./schema.js";

const loadSuggestionEvalCases = (filename: string): Promise<SuggestionEvalCase[]> =>
  loadJsonlCases(filename, suggestionEvalCaseSchema, "suggestion", {
    getCaseId: ({ id }) => id,
  });

export { loadSuggestionEvalCases };
