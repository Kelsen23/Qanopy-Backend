import { loadJsonlCases } from "../shared/jsonl/load.js";

import type { QuestionEligibilityEvalCase } from "./schema.js";
import { questionEligibilityEvalCaseSchema } from "./schema.js";

const loadQuestionEligibilityEvalCases = (
  filename: string,
): Promise<QuestionEligibilityEvalCase[]> =>
  loadJsonlCases(filename, questionEligibilityEvalCaseSchema, "question eligibility");

export { loadQuestionEligibilityEvalCases };
