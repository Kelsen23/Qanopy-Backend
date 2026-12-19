import { loadJsonlCases } from "../shared/jsonl/load.js";

import type { SecurityEvalCase } from "./schema.js";
import { securityEvalCaseSchema } from "./schema.js";

const loadSecurityEvalCases = (filename: string): Promise<SecurityEvalCase[]> =>
  loadJsonlCases(filename, securityEvalCaseSchema, "security");

export { loadSecurityEvalCases };
