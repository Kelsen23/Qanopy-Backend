import { mkdir, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

import { aiModerateContentWithMetadata } from "../../src/features/moderation/services/ai/ai-moderation.service.js";

import { llmGatewayConfig } from "../../src/infrastructure/llm-gateway/llm-gateway.config.js";

import { parseDatasetArgument } from "../shared/cli/parse-dataset.js";
import { loadModerationEvalCases } from "./load.js";
import {
  runModerationEval,
  type DatasetName,
  type DatasetConfig,
  type ModerationEvalRunnerDependencies,
} from "./runner.js";

const datasetConfigs: Record<DatasetName, DatasetConfig> = {
  dev: {
    path: fileURLToPath(new URL("./cases.dev.jsonl", import.meta.url)),
    reportDirectory: fileURLToPath(
      new URL("../../.eval-results/moderation/dev/", import.meta.url),
    ),
  },
  holdout: {
    path: fileURLToPath(new URL("./cases.holdout.v1.jsonl", import.meta.url)),
    reportDirectory: fileURLToPath(
      new URL("../../.eval-results/moderation/holdout-v1/", import.meta.url),
    ),
  },
  regression: {
    path: fileURLToPath(new URL("./cases.regression.jsonl", import.meta.url)),
    reportDirectory: fileURLToPath(
      new URL("../../.eval-results/moderation/regression/", import.meta.url),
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
      `Unsupported moderation eval dataset: ${value}. Expected dev, holdout, or regression.`,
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

const dependencies: ModerationEvalRunnerDependencies = {
  loadCases: loadModerationEvalCases,
  moderateContent: aiModerateContentWithMetadata,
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
  const dataset = parseDatasetName(process.argv.slice(2));
  const datasetConfig = datasetConfigs[dataset];

  await runModerationEval({
    dataset,
    datasetConfig,
    dependencies,
    provider: llmGatewayConfig.routes.moderation.primary.provider,
    model: llmGatewayConfig.routes.moderation.primary.model,
  });
};

void run().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
