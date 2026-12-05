import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";

import type { ZodError } from "zod";

import type { KnowledgeBaseChunkingEvalCase } from "./schema.js";
import {
  knowledgeBaseChunkingEvalCaseSchema,
  knowledgeBaseChunkingEvalCaseSetSchema,
} from "./schema.js";

const formatValidationIssues = (error: ZodError) =>
  error.issues
    .map(({ path, message }) => {
      const issuePath = path.length > 0 ? `.${path.join(".")}` : "";

      return `${issuePath} ${message}`;
    })
    .join("; ");

const loadKnowledgeBaseChunkingEvalCases = async (
  filename: string,
): Promise<KnowledgeBaseChunkingEvalCase[]> => {
  const cases: KnowledgeBaseChunkingEvalCase[] = [];
  const lines = createInterface({
    input: createReadStream(filename),
    crlfDelay: Infinity,
  });

  let lineNumber = 0;

  try {
    for await (const line of lines) {
      lineNumber += 1;

      if (line.trim().length === 0) continue;

      let parsedLine: unknown;

      try {
        parsedLine = JSON.parse(line);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);

        throw new Error(`${filename}:${lineNumber}: invalid JSON: ${message}`);
      }

      const result = knowledgeBaseChunkingEvalCaseSchema.safeParse(parsedLine);

      if (!result.success) {
        throw new Error(
          `${filename}:${lineNumber}: invalid Knowledge Base chunking eval case: ${formatValidationIssues(result.error)}`,
        );
      }

      cases.push(result.data);
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes(`${filename}:`)) {
      throw error;
    }

    const message = error instanceof Error ? error.message : String(error);

    throw new Error(`${filename}: unable to read JSONL file: ${message}`);
  } finally {
    lines.close();
  }

  const caseSetResult = knowledgeBaseChunkingEvalCaseSetSchema.safeParse(cases);

  if (!caseSetResult.success) {
    throw new Error(
      `${filename}: invalid Knowledge Base chunking eval case set: ${formatValidationIssues(caseSetResult.error)}`,
    );
  }

  return caseSetResult.data;
};

export { loadKnowledgeBaseChunkingEvalCases };
