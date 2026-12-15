import { loadJsonlCases } from "../shared/jsonl/load.js";

import type { ModerationEvalCase } from "./schema.js";
import { moderationEvalCaseSchema } from "./schema.js";

const loadModerationEvalCases = (filename: string): Promise<ModerationEvalCase[]> =>
  loadJsonlCases(filename, moderationEvalCaseSchema, "moderation");

export { loadModerationEvalCases };
