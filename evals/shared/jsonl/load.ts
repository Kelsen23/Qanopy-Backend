import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";

import type { ZodError, ZodType } from "zod";

type JsonlLoadOptions<T> = {
  caseSetLabel?: string;
  caseSetSchema?: ZodType<T[]>;
  getCaseId?: (value: T) => string;
};

const formatValidationIssues = (error: ZodError) =>
  error.issues
    .map(({ path, message }) => {
      const issuePath = path.length > 0 ? `.${path.join(".")}` : "";

      return `${issuePath} ${message}`;
    })
    .join("; ");

const loadJsonlCases = async <T>(
  filename: string,
  schema: ZodType<T>,
  caseLabel: string,
  options: JsonlLoadOptions<T> = {},
): Promise<T[]> => {
  const cases: T[] = [];
  const caseIds = new Set<string>();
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

      const result = schema.safeParse(parsedLine);

      if (!result.success) {
        throw new Error(
          `${filename}:${lineNumber}: invalid ${caseLabel} eval case: ${formatValidationIssues(result.error)}`,
        );
      }

      const caseId = options.getCaseId?.(result.data);

      if (caseId !== undefined && caseIds.has(caseId)) {
        throw new Error(
          `${filename}:${lineNumber}: duplicate ${caseLabel} eval case ID: ${caseId}`,
        );
      }

      if (caseId !== undefined) caseIds.add(caseId);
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

  if (options.caseSetSchema === undefined) return cases;

  const result = options.caseSetSchema.safeParse(cases);

  if (!result.success) {
    throw new Error(
      `${filename}: invalid ${options.caseSetLabel ?? `${caseLabel} eval dataset`}: ${formatValidationIssues(result.error)}`,
    );
  }

  return result.data;
};

export { loadJsonlCases };
