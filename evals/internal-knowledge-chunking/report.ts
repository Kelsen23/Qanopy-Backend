import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import z from "zod";

import { internalKnowledgeChunkingDatasetSchema } from "./schema.js";
import {
  chunkingJudgeCaseResultSchema,
  preparedChunkingJudgeCaseSchema,
} from "../shared/chunking-judge/schema.js";
import type { PreparedChunkingJudgeCase } from "../shared/chunking-judge/schema.js";
import type { InternalKnowledgeChunkingJudgeCaseResult } from "./judge.js";

const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);

const internalKnowledgeChunkingPreparationSchema = z
  .object({
    metadata: z
      .object({
        preparationSchemaVersion: z.literal(1),
        createdAt: z.iso.datetime(),
        dataset: internalKnowledgeChunkingDatasetSchema,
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

const internalKnowledgeChunkingJudgeCaseResultSchema =
  chunkingJudgeCaseResultSchema;

const internalKnowledgeChunkingEvaluationReportSchema = z
  .object({
    metadata: z
      .object({
        evaluationSchemaVersion: z.literal(1),
        createdAt: z.iso.datetime(),
        dataset: internalKnowledgeChunkingDatasetSchema,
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
    results: z.array(internalKnowledgeChunkingJudgeCaseResultSchema),
  })
  .strict()
  .superRefine(({ results }, context) => {
    const caseIds = results.map(({ caseId }) => caseId);
    if (new Set(caseIds).size !== caseIds.length) {
      context.addIssue({
        code: "custom",
        path: ["results"],
        message: "Judged case IDs must be unique",
      });
    }
  });

type InternalKnowledgeChunkingPreparation = z.infer<
  typeof internalKnowledgeChunkingPreparationSchema
>;
type InternalKnowledgeChunkingEvaluationReport = z.infer<
  typeof internalKnowledgeChunkingEvaluationReportSchema
>;

const createInternalKnowledgeChunkingPreparation = ({
  dataset,
  datasetSha256,
  gitRevision,
  tokenizer,
  settings,
  chunkerVersion,
  cases,
  createdAt = new Date().toISOString(),
}: {
  dataset: z.infer<typeof internalKnowledgeChunkingDatasetSchema>;
  datasetSha256: string;
  gitRevision: string;
  tokenizer: { provider: string; model: string };
  settings: { chunkTargetTokens: number; chunkOverlapTokens: number };
  chunkerVersion: string;
  cases: PreparedChunkingJudgeCase[];
  createdAt?: string;
}): InternalKnowledgeChunkingPreparation =>
  internalKnowledgeChunkingPreparationSchema.parse({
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

const createInternalKnowledgeChunkingEvaluationReport = ({
  preparation,
  results,
  promptVersion,
  systemPromptSha256,
  judgeRoute,
  maxTokens,
  createdAt = new Date().toISOString(),
}: {
  preparation: InternalKnowledgeChunkingPreparation;
  results: InternalKnowledgeChunkingJudgeCaseResult[];
  promptVersion: string;
  systemPromptSha256: string;
  judgeRoute: {
    provider: "openai" | "anthropic" | "openrouter" | "voyage";
    model: string;
    reasoning?: { effort?: "low" | "medium" | "high" | "max" };
  };
  maxTokens: number;
  createdAt?: string;
}): InternalKnowledgeChunkingEvaluationReport => {
  const expectedIds = new Set(preparation.cases.map(({ caseId }) => caseId));
  const resultIds = new Set(results.map(({ caseId }) => caseId));
  if (
    results.length !== preparation.cases.length ||
    resultIds.size !== expectedIds.size ||
    [...expectedIds].some((caseId) => !resultIds.has(caseId))
  ) {
    throw new Error(
      "Internal knowledge chunking evaluation must include one result per prepared case",
    );
  }

  return internalKnowledgeChunkingEvaluationReportSchema.parse({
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

const writeInternalKnowledgeChunkingPreparation = async (
  preparation: InternalKnowledgeChunkingPreparation,
) => {
  const directory = fileURLToPath(
    new URL(
      "../../.eval-results/internal-knowledge-chunking/",
      import.meta.url,
    ),
  );
  const timestamp = preparation.metadata.createdAt.replace(/[.:]/g, "-");
  const targetDirectory = join(
    directory,
    preparation.metadata.dataset,
    "prepared",
  );
  const path = join(targetDirectory, `run-${timestamp}.json`);

  await mkdir(targetDirectory, { recursive: true });
  await writeFile(path, `${JSON.stringify(preparation, null, 2)}\n`, {
    encoding: "utf8",
    flag: "wx",
  });
  return path;
};

const writeInternalKnowledgeChunkingEvaluationReport = async (
  report: InternalKnowledgeChunkingEvaluationReport,
) => {
  const directory = fileURLToPath(
    new URL(
      "../../.eval-results/internal-knowledge-chunking/",
      import.meta.url,
    ),
  );
  const targetDirectory = join(directory, report.metadata.dataset);
  const timestamp = report.metadata.createdAt.replace(/[.:]/g, "-");
  const path = join(targetDirectory, `run-${timestamp}.json`);

  await mkdir(targetDirectory, { recursive: true });
  await writeFile(path, `${JSON.stringify(report, null, 2)}\n`, {
    encoding: "utf8",
    flag: "wx",
  });
  return path;
};

export {
  createInternalKnowledgeChunkingPreparation,
  createInternalKnowledgeChunkingEvaluationReport,
  writeInternalKnowledgeChunkingPreparation,
  writeInternalKnowledgeChunkingEvaluationReport,
};
export type {
  InternalKnowledgeChunkingPreparation,
  InternalKnowledgeChunkingEvaluationReport,
};
