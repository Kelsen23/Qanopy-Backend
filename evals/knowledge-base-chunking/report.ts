import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import z from "zod";

import {
  chunkingJudgeCaseResultSchema,
  chunkingJudgeInputSchema,
  preparedChunkingJudgeCaseSchema,
} from "../shared/chunking-judge/schema.js";
import type { PreparedChunkingJudgeCase } from "../shared/chunking-judge/schema.js";
import type { KnowledgeBaseChunkingJudgeCaseResult } from "./judge.js";

const knowledgeBaseChunkingDatasetSchema = z.enum([
  "dev",
  "holdout",
  "regression",
]);
const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);
const knowledgeBaseChunkingJudgeInputSchema = chunkingJudgeInputSchema;

const knowledgeBaseChunkingPreparationSchema = z
  .object({
    metadata: z
      .object({
        preparationSchemaVersion: z.literal(1),
        createdAt: z.iso.datetime(),
        dataset: knowledgeBaseChunkingDatasetSchema,
        datasetSha256: sha256Schema,
        gitRevision: z.string().trim().min(1),
        nodeVersion: z.string().trim().min(1),
        tokenizer: z
          .object({
            provider: z.string().trim().min(1),
            model: z.string().trim().min(1),
          })
          .strict(),
        chunker: z
          .object({
            version: z.string().trim().min(1),
            targetTokens: z.number().int().min(128).max(8192),
            overlapTokens: z.number().int().nonnegative(),
          })
          .strict()
          .refine(
            ({ targetTokens, overlapTokens }) => overlapTokens < targetTokens,
            "Chunk overlap must be smaller than the chunk target",
          ),
      })
      .strict(),
    cases: z
      .array(preparedChunkingJudgeCaseSchema)
      .refine(
        (cases) =>
          new Set(cases.map(({ caseId }) => caseId)).size === cases.length,
        "Prepared case IDs must be unique",
      ),
  })
  .strict();

const knowledgeBaseChunkingJudgeCaseResultSchema =
  chunkingJudgeCaseResultSchema;

const knowledgeBaseChunkingEvaluationReportSchema = z
  .object({
    metadata: z
      .object({
        evaluationSchemaVersion: z.literal(1),
        createdAt: z.iso.datetime(),
        dataset: knowledgeBaseChunkingDatasetSchema,
        datasetSha256: sha256Schema,
        gitRevision: z.string().trim().min(1),
        nodeVersion: z.string().trim().min(1),
        tokenizer: z
          .object({
            provider: z.string().trim().min(1),
            model: z.string().trim().min(1),
          })
          .strict(),
        chunker: z
          .object({
            version: z.string().trim().min(1),
            targetTokens: z.number().int().min(128).max(8192),
            overlapTokens: z.number().int().nonnegative(),
          })
          .strict()
          .refine(
            ({ targetTokens, overlapTokens }) => overlapTokens < targetTokens,
            "Chunk overlap must be smaller than the chunk target",
          ),
        judge: z
          .object({
            promptVersion: z.string().trim().min(1),
            systemPromptSha256: sha256Schema,
            provider: z.enum(["openai", "anthropic", "openrouter", "voyage"]),
            model: z.string().trim().min(1),
            reasoningEffort: z
              .enum(["low", "medium", "high", "max"])
              .optional(),
            temperature: z.literal(0),
            maxTokens: z.number().int().positive(),
          })
          .strict(),
      })
      .strict(),
    results: z.array(knowledgeBaseChunkingJudgeCaseResultSchema),
  })
  .strict()
  .superRefine(({ results }, context) => {
    const caseIds = results.map(({ caseId }) => caseId);

    if (new Set(caseIds).size !== caseIds.length) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["results"],
        message: "Judged case IDs must be unique",
      });
    }
  });

type KnowledgeBaseChunkingPreparation = z.infer<
  typeof knowledgeBaseChunkingPreparationSchema
>;
type KnowledgeBaseChunkingEvaluationReport = z.infer<
  typeof knowledgeBaseChunkingEvaluationReportSchema
>;

const createKnowledgeBaseChunkingPreparation = ({
  dataset,
  datasetSha256,
  gitRevision,
  tokenizer,
  settings,
  chunkerVersion,
  cases,
  createdAt = new Date().toISOString(),
}: {
  dataset: z.infer<typeof knowledgeBaseChunkingDatasetSchema>;
  datasetSha256: string;
  gitRevision: string;
  tokenizer: { provider: string; model: string };
  settings: { chunkTargetTokens: number; chunkOverlapTokens: number };
  chunkerVersion: string;
  cases: PreparedChunkingJudgeCase[];
  createdAt?: string;
}): KnowledgeBaseChunkingPreparation =>
  knowledgeBaseChunkingPreparationSchema.parse({
    metadata: {
      preparationSchemaVersion: 1,
      createdAt,
      dataset,
      datasetSha256,
      gitRevision,
      nodeVersion: process.version,
      tokenizer,
      chunker: {
        version: chunkerVersion,
        targetTokens: settings.chunkTargetTokens,
        overlapTokens: settings.chunkOverlapTokens,
      },
    },
    cases,
  });

const writeKnowledgeBaseChunkingPreparation = async (
  preparation: KnowledgeBaseChunkingPreparation,
): Promise<string> => {
  const reportDirectory = fileURLToPath(
    new URL("../../.eval-results/knowledge-base-chunking/", import.meta.url),
  );
  const timestamp = preparation.metadata.createdAt.replace(/[.:]/g, "-");
  const reportPath = join(
    reportDirectory,
    preparation.metadata.dataset,
    "prepared",
    `run-${timestamp}.json`,
  );

  await mkdir(join(reportDirectory, preparation.metadata.dataset, "prepared"), {
    recursive: true,
  });
  await writeFile(reportPath, `${JSON.stringify(preparation, null, 2)}\n`, {
    encoding: "utf8",
    flag: "wx",
  });

  return reportPath;
};

const createKnowledgeBaseChunkingEvaluationReport = ({
  preparation,
  results,
  promptVersion,
  systemPromptSha256,
  judgeRoute,
  maxTokens,
  createdAt = new Date().toISOString(),
}: {
  preparation: KnowledgeBaseChunkingPreparation;
  results: KnowledgeBaseChunkingJudgeCaseResult[];
  promptVersion: string;
  systemPromptSha256: string;
  judgeRoute: {
    provider: "openai" | "anthropic" | "openrouter" | "voyage";
    model: string;
    reasoning?: { effort?: "low" | "medium" | "high" | "max" };
  };
  maxTokens: number;
  createdAt?: string;
}): KnowledgeBaseChunkingEvaluationReport => {
  const expectedCaseIds = new Set(
    preparation.cases.map(({ caseId }) => caseId),
  );
  const resultCaseIds = new Set(results.map(({ caseId }) => caseId));

  if (
    results.length !== preparation.cases.length ||
    resultCaseIds.size !== expectedCaseIds.size ||
    [...expectedCaseIds].some((caseId) => !resultCaseIds.has(caseId))
  ) {
    throw new Error(
      "Knowledge Base chunking evaluation must include exactly one result per prepared case",
    );
  }

  return knowledgeBaseChunkingEvaluationReportSchema.parse({
    metadata: {
      evaluationSchemaVersion: 1,
      createdAt,
      dataset: preparation.metadata.dataset,
      datasetSha256: preparation.metadata.datasetSha256,
      gitRevision: preparation.metadata.gitRevision,
      nodeVersion: preparation.metadata.nodeVersion,
      tokenizer: preparation.metadata.tokenizer,
      chunker: preparation.metadata.chunker,
      judge: {
        promptVersion,
        systemPromptSha256,
        provider: judgeRoute.provider,
        model: judgeRoute.model,
        reasoningEffort: judgeRoute.reasoning?.effort,
        temperature: 0,
        maxTokens,
      },
    },
    results,
  });
};

const writeKnowledgeBaseChunkingEvaluationReport = async (
  report: KnowledgeBaseChunkingEvaluationReport,
): Promise<string> => {
  const reportDirectory = fileURLToPath(
    new URL("../../.eval-results/knowledge-base-chunking/", import.meta.url),
  );
  const timestamp = report.metadata.createdAt.replace(/[.:]/g, "-");
  const reportPath = join(
    reportDirectory,
    report.metadata.dataset,
    `run-${timestamp}.json`,
  );

  await mkdir(join(reportDirectory, report.metadata.dataset), {
    recursive: true,
  });
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, {
    encoding: "utf8",
    flag: "wx",
  });

  return reportPath;
};

export {
  createKnowledgeBaseChunkingPreparation,
  createKnowledgeBaseChunkingEvaluationReport,
  knowledgeBaseChunkingJudgeInputSchema,
  knowledgeBaseChunkingDatasetSchema,
  knowledgeBaseChunkingPreparationSchema,
  knowledgeBaseChunkingEvaluationReportSchema,
  writeKnowledgeBaseChunkingPreparation,
  writeKnowledgeBaseChunkingEvaluationReport,
};
export type {
  KnowledgeBaseChunkingEvaluationReport,
  KnowledgeBaseChunkingPreparation,
};
