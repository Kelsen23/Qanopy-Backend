import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";

import type { ZodType } from "zod";

import type { CorpusPassage, RetrievalCase } from "./schema.js";
import {
  corpusPassageSchema,
  corpusSchema,
  retrievalCaseSchema,
  retrievalCasesSchema,
} from "./schema.js";

const readJsonl = async <T>(filename: string, schema: ZodType<T>) => {
  const rows: T[] = [];
  const lines = createInterface({
    input: createReadStream(filename),
    crlfDelay: Infinity,
  });

  let lineNumber = 0;

  for await (const line of lines) {
    lineNumber += 1;

    if (!line.trim()) continue;

    let value: unknown;

    try {
      value = JSON.parse(line);
    } catch (error) {
      throw new Error(
        `${filename}:${lineNumber}: invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    const result = schema.safeParse(value);

    if (!result.success) {
      throw new Error(`${filename}:${lineNumber}: ${result.error.message}`);
    }
    rows.push(result.data);
  }

  return rows;
};

const loadKnowledgeBaseRetrievalCorpus = async (filename: string) => {
  const passages = await readJsonl<CorpusPassage>(
    filename,
    corpusPassageSchema,
  );
  const result = corpusSchema.safeParse(passages);
  if (!result.success) {
    throw new Error(`${filename}: invalid corpus: ${result.error.message}`);
  }

  return result.data;
};

const loadKnowledgeBaseRetrievalCases = async (filename: string) => {
  const cases = await readJsonl<RetrievalCase>(filename, retrievalCaseSchema);
  const result = retrievalCasesSchema.safeParse(cases);
  if (!result.success) {
    throw new Error(`${filename}: invalid cases: ${result.error.message}`);
  }

  return result.data;
};

export { loadKnowledgeBaseRetrievalCases, loadKnowledgeBaseRetrievalCorpus };
