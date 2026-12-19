import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

import generateQuestionImprovementSuggestion from "../../src/features/question/services/ai/suggestion/question-improvement-suggestion.service.js";

import { llmGatewayConfig } from "../../src/infrastructure/llm-gateway/llm-gateway.config.js";
import { suggestionEvalJudgeEnvSchema } from "../../src/infrastructure/llm-gateway/validations/llm-gateway.schema.js";

import { parseArgument } from "../shared/cli/parse-argument.js";
import { parseDatasetArgument } from "../shared/cli/parse-dataset.js";
import { loadSuggestionEvalCases } from "./load.js";
import {
  runSuggestionEval,
  type DatasetConfig,
  type DatasetName,
  type SuggestionEvalRunnerDependencies,
} from "./runner.js";
import { scoreSuggestionCases } from "./score.js";

const datasetConfigs: Record<DatasetName, DatasetConfig> = {
  dev: {
    path: fileURLToPath(new URL("./cases.dev.jsonl", import.meta.url)),
    reportDirectory: fileURLToPath(
      new URL("../../.eval-results/suggestion/dev/", import.meta.url),
    ),
  },
  holdout: {
    path: fileURLToPath(new URL("./cases.holdout.v1.jsonl", import.meta.url)),
    reportDirectory: fileURLToPath(
      new URL("../../.eval-results/suggestion/holdout-v1/", import.meta.url),
    ),
  },
  regression: {
    path: fileURLToPath(new URL("./cases.regression.jsonl", import.meta.url)),
    reportDirectory: fileURLToPath(
      new URL("../../.eval-results/suggestion/regression/", import.meta.url),
    ),
  },
};

const parseDatasetName = (args: string[]): DatasetName =>
  parseDatasetArgument({
    args,
    supportedDatasets: ["dev", "holdout", "regression"],
    defaultDataset: "dev",
    missingValueMessage:
      "Missing value for --dataset. Expected dev, holdout, or regression.",
    unsupportedValueMessage: (value) =>
      `Unsupported suggestion eval dataset: ${value}. Expected dev, holdout, or regression.`,
  });

const getGitCommit = () => {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim();
  } catch {
    return undefined;
  }
};

const dependencies: SuggestionEvalRunnerDependencies = {
  loadCases: loadSuggestionEvalCases,
  generateSuggestion: async (input) => {
    const execution = await generateQuestionImprovementSuggestion({
      ...input,
    });

    return {
      suggestion: execution.suggestion,
      routing: {
        provider: execution.metadata.provider,
        model: execution.metadata.model,
        fallbackUsed: execution.metadata.fallbackUsed,
        routedModel: execution.metadata.routedModel,
      },
    };
  },
  scoreCases: scoreSuggestionCases,
  now: () => performance.now(),
  getTimestamp: () => new Date().toISOString(),
  getGitCommit,
  createReportDirectory: async (directory) => {
    await mkdir(directory, { recursive: true });
  },
  writeReport: (filename, report) =>
    writeFile(filename, `${JSON.stringify(report, null, 2)}\n`, "utf8"),
  log: (...values) => console.log(...values),
};

const run = async () => {
  const args = process.argv.slice(2);

  if (
    args.some(
      (argument) =>
        argument === "--case-id" || argument.startsWith("--case-id="),
    )
  ) {
    throw new Error(
      "Suggestion evals always run the complete selected dataset",
    );
  }

  const dataset = parseDatasetName(args);
  const generatorRoute = llmGatewayConfig.routes.aiSuggestion.primary;
  const judgeRoute = suggestionEvalJudgeEnvSchema.parse(process.env);

  await runSuggestionEval({
    dataset,
    datasetConfig: datasetConfigs[dataset],
    dependencies,
    provider: generatorRoute.provider,
    model: generatorRoute.model,
    judgeProvider: judgeRoute.LLM_EVALS_SUGGESTION_JUDGE_PROVIDER,
    judgeModel: judgeRoute.LLM_EVALS_SUGGESTION_JUDGE_MODEL,
  });
};

void run().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
