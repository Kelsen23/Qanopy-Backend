import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import internalKnowledgeIndexConfig from "../../src/features/ai-answer/config/internal-knowledge-index.config.js";
import { getLlmFeatureRoute } from "../../src/infrastructure/llm-gateway/llm-gateway.config.js";
import { loadEmbeddingTokenizer } from "../../src/infrastructure/llm-gateway/utils/embedding-tokenizer.util.js";

import {
  INTERNAL_KNOWLEDGE_CHUNKING_JUDGE_MAX_TOKENS,
  INTERNAL_KNOWLEDGE_CHUNKING_JUDGE_PROMPT_VERSION,
  judgeInternalKnowledgeChunkingCases,
} from "./judge.js";
import { internalKnowledgeChunkingJudgePrompt } from "./judge.prompt.js";
import { loadInternalKnowledgeChunkingEvalCases } from "./load.js";
import {
  createInternalKnowledgeChunkingEvaluationReport,
  createInternalKnowledgeChunkingPreparation,
  writeInternalKnowledgeChunkingEvaluationReport,
  writeInternalKnowledgeChunkingPreparation,
} from "./report.js";
import { prepareInternalKnowledgeChunkingDataset } from "./runner.js";
import { internalKnowledgeChunkingDatasetSchema } from "./schema.js";

const datasetFiles = {
  dev: "./cases.dev.jsonl",
  holdout: "./cases.holdout.v1.jsonl",
  regression: "./cases.regression.jsonl",
} as const;

const usage = `Usage: npm run eval:internal-knowledge-chunking -- [options]

Options:
  --dataset <name>                 Dataset: dev, holdout, regression (default: dev)
  --chunk-target-tokens <integer>  Chunk target (default: ${internalKnowledgeIndexConfig.chunkTargetTokens})
  --chunk-overlap-tokens <integer> Chunk overlap (default: ${internalKnowledgeIndexConfig.chunkOverlapTokens})
  --prepare-only                   Prepare inputs without calling the LLM judge
  --help                           Show this help`;

type RunOptions = {
  dataset: keyof typeof datasetFiles;
  chunkTargetTokens: number;
  chunkOverlapTokens: number;
  prepareOnly: boolean;
};

const parseInteger = (value: string, option: string, minimum: number) => {
  const parsedValue = Number(value);
  if (!Number.isSafeInteger(parsedValue) || parsedValue < minimum) {
    throw new Error(
      `${option} must be an integer greater than or equal to ${minimum}`,
    );
  }
  return parsedValue;
};

const parseRunOptions = (args: string[]): RunOptions => {
  const defaultSettings = {
    chunkTargetTokens: internalKnowledgeIndexConfig.chunkTargetTokens,
    chunkOverlapTokens: internalKnowledgeIndexConfig.chunkOverlapTokens,
  };
  const options: RunOptions = {
    dataset: "dev",
    ...defaultSettings,
    prepareOnly: false,
  };
  const optionNames = {
    "--dataset": "dataset",
    "--chunk-target-tokens": "chunkTargetTokens",
    "--chunk-overlap-tokens": "chunkOverlapTokens",
  } as const;

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--prepare-only") {
      options.prepareOnly = true;
      continue;
    }

    const [option, inlineValue] = argument.split(/=(.*)/s, 2);
    const optionName = optionNames[option as keyof typeof optionNames];
    if (!optionName) throw new Error(`Unknown option: ${option}`);

    const value = inlineValue ?? args[index + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`Missing value for ${option}`);
    }
    if (inlineValue === undefined) index += 1;

    if (optionName === "dataset") {
      const result = internalKnowledgeChunkingDatasetSchema.safeParse(value);
      if (!result.success) {
        throw new Error("--dataset must be dev, holdout, or regression");
      }
      options.dataset = result.data;
    } else if (optionName === "chunkTargetTokens") {
      options.chunkTargetTokens = parseInteger(value, option, 128);
      if (options.chunkTargetTokens > 8192) {
        throw new Error("--chunk-target-tokens must not exceed 8192");
      }
    } else {
      options.chunkOverlapTokens = parseInteger(value, option, 0);
    }
  }

  if (options.chunkOverlapTokens >= options.chunkTargetTokens) {
    throw new Error("Chunk overlap must be smaller than the chunk target");
  }

  return options;
};

const run = async () => {
  const args = process.argv.slice(2);
  if (args.includes("--help")) {
    console.log(usage);
    return;
  }

  const options = parseRunOptions(args);
  const datasetPath = fileURLToPath(
    new URL(datasetFiles[options.dataset], import.meta.url),
  );
  const [datasetContents, cases] = await Promise.all([
    readFile(datasetPath, "utf8"),
    loadInternalKnowledgeChunkingEvalCases(datasetPath),
  ]);
  const embeddingRoute = getLlmFeatureRoute("embeddings").primary;
  const judgeRoute = getLlmFeatureRoute("chunkingEvalJudge").primary;
  const settings = {
    chunkTargetTokens: options.chunkTargetTokens,
    chunkOverlapTokens: options.chunkOverlapTokens,
  };
  const tokenizer = await loadEmbeddingTokenizer();
  const preparedDataset = prepareInternalKnowledgeChunkingDataset({
    cases,
    tokenizer,
    settings,
  });
  const preparation = createInternalKnowledgeChunkingPreparation({
    dataset: options.dataset,
    datasetSha256: createHash("sha256").update(datasetContents).digest("hex"),
    gitRevision:
      process.env.GIT_REVISION ??
      execFileSync("git", ["rev-parse", "HEAD"], {
        encoding: "utf8",
      }).trim(),
    tokenizer: {
      provider: embeddingRoute.provider,
      model: embeddingRoute.model,
    },
    settings,
    chunkerVersion: preparedDataset.chunkerVersion,
    cases: preparedDataset.cases,
  });
  const preparationPath =
    await writeInternalKnowledgeChunkingPreparation(preparation);

  if (options.prepareOnly) {
    console.log("Internal knowledge chunking judge inputs prepared");
    console.log(JSON.stringify({ preparation: preparationPath }, null, 2));
    return;
  }

  const results = await judgeInternalKnowledgeChunkingCases(preparation.cases);
  const evaluationReport = createInternalKnowledgeChunkingEvaluationReport({
    preparation,
    results,
    promptVersion: INTERNAL_KNOWLEDGE_CHUNKING_JUDGE_PROMPT_VERSION,
    systemPromptSha256: createHash("sha256")
      .update(internalKnowledgeChunkingJudgePrompt)
      .digest("hex"),
    judgeRoute,
    maxTokens: INTERNAL_KNOWLEDGE_CHUNKING_JUDGE_MAX_TOKENS,
  });
  const evaluationPath =
    await writeInternalKnowledgeChunkingEvaluationReport(evaluationReport);
  const completed = results.filter((result) => result.status === "COMPLETED");
  const failed = results.filter((result) => result.status === "FAILED");
  const sumUsage = (key: "inputTokens" | "outputTokens" | "totalTokens") =>
    completed.reduce(
      (total, result) =>
        total +
        (result.status === "COMPLETED" ? (result.metadata.usage[key] ?? 0) : 0),
      0,
    );
  const sumCost = (key: "providerReportedUsd" | "estimatedUsd") => {
    const costs = completed.flatMap((result) =>
      result.status === "COMPLETED" && result.metadata.cost[key] !== undefined
        ? [result.metadata.cost[key]]
        : [],
    );
    return costs.length > 0
      ? costs.reduce((total, cost) => total + cost, 0)
      : null;
  };

  console.log("Internal knowledge chunking judge run completed");
  console.log(
    JSON.stringify(
      {
        dataset: options.dataset,
        chunkerVersion: preparation.metadata.chunker.version,
        cases: results.length,
        completed: completed.length,
        failed: failed.length,
        usage: {
          inputTokens: sumUsage("inputTokens"),
          outputTokens: sumUsage("outputTokens"),
          totalTokens: sumUsage("totalTokens"),
        },
        cost: {
          providerReportedUsd: sumCost("providerReportedUsd"),
          estimatedUsd: sumCost("estimatedUsd"),
        },
        preparation: preparationPath,
        evaluation: evaluationPath,
      },
      null,
      2,
    ),
  );

  if (failed.length > 0) process.exitCode = 1;
};

run().catch((error) => {
  console.error("Internal knowledge chunking eval failed:", error);
  process.exitCode = 1;
});
