import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { getKnowledgeBaseChunkerVersion } from "../../src/features/knowledge-base/services/indexing/knowledge-base-chunking.service.js";
import knowledgeBaseIndexConfig from "../../src/features/knowledge-base/config/knowledge-base-index.config.js";
import { getLlmFeatureRoute } from "../../src/infrastructure/llm-gateway/llm-gateway.config.js";
import { loadEmbeddingTokenizer } from "../../src/infrastructure/llm-gateway/utils/embedding-tokenizer.util.js";

import {
  KNOWLEDGE_BASE_CHUNKING_JUDGE_MAX_TOKENS,
  KNOWLEDGE_BASE_CHUNKING_JUDGE_PROMPT_VERSION,
  judgeKnowledgeBaseChunkingCases,
} from "./judge.js";
import { knowledgeBaseChunkingJudgePrompt } from "./judge.prompt.js";
import { loadKnowledgeBaseChunkingEvalCases } from "./load.js";
import {
  createKnowledgeBaseChunkingEvaluationReport,
  createKnowledgeBaseChunkingPreparation,
  knowledgeBaseChunkingDatasetSchema,
  writeKnowledgeBaseChunkingEvaluationReport,
  writeKnowledgeBaseChunkingPreparation,
} from "./report.js";
import { prepareKnowledgeBaseChunkingDataset } from "./runner.js";

const datasetFiles = {
  dev: "./cases.dev.jsonl",
  holdout: "./cases.holdout.v1.jsonl",
  regression: "./cases.regression.jsonl",
} as const;

const usage = `Usage: npm run eval:knowledge-base-chunking -- [options]

Options:
  --dataset <name>                 Dataset: dev, holdout, regression (default: dev)
  --chunk-target-tokens <integer>  Chunk target (default: ${knowledgeBaseIndexConfig.chunkTargetTokens})
  --chunk-overlap-tokens <integer> Chunk overlap (default: ${knowledgeBaseIndexConfig.chunkOverlapTokens})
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
  const options: RunOptions = {
    dataset: "dev",
    chunkTargetTokens: knowledgeBaseIndexConfig.chunkTargetTokens,
    chunkOverlapTokens: knowledgeBaseIndexConfig.chunkOverlapTokens,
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
      const result = knowledgeBaseChunkingDatasetSchema.safeParse(value);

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
  const [datasetContents, datasetCases] = await Promise.all([
    readFile(datasetPath, "utf8"),
    loadKnowledgeBaseChunkingEvalCases(datasetPath),
  ]);
  const cases = datasetCases;

  const embeddingRoute = getLlmFeatureRoute("embeddings").primary;
  const judgeRoute = getLlmFeatureRoute(
    "chunkingEvalJudge",
  ).primary;
  const settings = {
    chunkTargetTokens: options.chunkTargetTokens,
    chunkOverlapTokens: options.chunkOverlapTokens,
  };
  const tokenizer = cases.length > 0 ? await loadEmbeddingTokenizer() : null;
  const preparedDataset = tokenizer
    ? prepareKnowledgeBaseChunkingDataset({ cases, tokenizer, settings })
    : { chunkerVersion: getKnowledgeBaseChunkerVersion(settings), cases: [] };
  const preparation = createKnowledgeBaseChunkingPreparation({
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
    await writeKnowledgeBaseChunkingPreparation(preparation);

  if (options.prepareOnly) {
    console.log("Knowledge Base chunking judge inputs prepared");
    console.log(JSON.stringify({ preparation: preparationPath }, null, 2));
    return;
  }

  const results = await judgeKnowledgeBaseChunkingCases(preparation.cases);
  const evaluationReport = createKnowledgeBaseChunkingEvaluationReport({
    preparation,
    results,
    promptVersion: KNOWLEDGE_BASE_CHUNKING_JUDGE_PROMPT_VERSION,
    systemPromptSha256: createHash("sha256")
      .update(knowledgeBaseChunkingJudgePrompt)
      .digest("hex"),
    judgeRoute,
    maxTokens: KNOWLEDGE_BASE_CHUNKING_JUDGE_MAX_TOKENS,
  });
  const evaluationPath =
    await writeKnowledgeBaseChunkingEvaluationReport(evaluationReport);
  const completedResults = results.filter(
    (result) => result.status === "COMPLETED",
  );
  const failedResults = results.filter((result) => result.status === "FAILED");
  const sumUsage = (key: "inputTokens" | "outputTokens" | "totalTokens") =>
    completedResults.reduce(
      (total, result) =>
        total +
        (result.status === "COMPLETED" ? (result.metadata.usage[key] ?? 0) : 0),
      0,
    );
  const sumCost = (key: "providerReportedUsd" | "estimatedUsd") => {
    const reportedCosts = completedResults.flatMap((result) =>
      result.status === "COMPLETED" && result.metadata.cost[key] !== undefined
        ? [result.metadata.cost[key]]
        : [],
    );

    return reportedCosts.length > 0
      ? reportedCosts.reduce((total, cost) => total + cost, 0)
      : null;
  };

  console.log("Knowledge Base chunking judge run completed");
  console.log(
    JSON.stringify(
      {
        dataset: options.dataset,
        cases: results.length,
        completed: completedResults.length,
        failed: failedResults.length,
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

  if (failedResults.length > 0) process.exitCode = 1;
};

run().catch((error) => {
  console.error("Knowledge Base chunking eval failed:", error);
  process.exitCode = 1;
});
