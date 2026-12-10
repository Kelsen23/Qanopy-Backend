import { createHash } from "node:crypto";
import { resolve } from "node:path";

import type { HnswAnnParameters } from "./hnsw-adapter.js";

import {
  defaultSyntheticANNWorkloadOptions,
  generateSyntheticANNWorkload,
} from "./generate-workload.js";
import { loadAnnWorkloadProfile } from "./load.js";
import { defaultHnswAnnParameters } from "./hnsw-adapter.js";
import { createAnnWorkloadProfile } from "./profile-writer.js";
import { createAnnRunReport, writeAnnRunReport } from "./report.js";
import { runAnnWorkloadProfile } from "./runner.js";

const usage = `Usage: npm run eval:ann:single -- [options]

Options:
  --profile <path>          Workload profile JSON (default: deterministic 5k-vector benchmark)
  --m <integer>             HNSW graph connectivity (default: ${defaultHnswAnnParameters.m})
  --ef-construction <int>   HNSW construction effort (default: ${defaultHnswAnnParameters.efConstruction})
  --ef-search <integer>     HNSW query effort (default: ${defaultHnswAnnParameters.efSearch})
  --random-seed <integer>   HNSW random seed (default: ${defaultHnswAnnParameters.randomSeed})
  --help                    Show this help`;

type AnnRunOptions = {
  profilePath?: string;
  parameters: HnswAnnParameters;
};

const optionNames = {
  "--profile": "profile",
  "--m": "m",
  "--ef-construction": "efConstruction",
  "--ef-search": "efSearch",
  "--random-seed": "randomSeed",
} as const;

const parsePositiveInteger = (value: string, option: string): number => {
  const parsedValue = Number(value);

  if (!Number.isSafeInteger(parsedValue) || parsedValue < 1) {
    throw new Error(`${option} must be a positive safe integer`);
  }

  return parsedValue;
};

const parseRandomSeed = (value: string): number => {
  const parsedValue = Number(value);

  if (!Number.isSafeInteger(parsedValue) || parsedValue < 0) {
    throw new Error("--random-seed must be a non-negative safe integer");
  }

  return parsedValue;
};

const parseRunOptions = (args: string[]): AnnRunOptions => {
  let profilePath: string | undefined;
  let parameters = { ...defaultHnswAnnParameters };

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    const [option, inlineValue] = argument.split(/=(.*)/s, 2);
    const parameterName = optionNames[option as keyof typeof optionNames];

    if (!parameterName) throw new Error(`Unknown option: ${option}`);

    const value = inlineValue ?? args[index + 1];

    if (!value || value.startsWith("--")) {
      throw new Error(`Missing value for ${option}`);
    }

    if (inlineValue === undefined) index += 1;

    if (parameterName === "profile") {
      profilePath = resolve(value);
    } else if (parameterName === "randomSeed") {
      parameters = { ...parameters, randomSeed: parseRandomSeed(value) };
    } else {
      parameters = {
        ...parameters,
        [parameterName]: parsePositiveInteger(value, option),
      };
    }
  }

  return {
    profilePath,
    parameters,
  };
};

const getWorkload = async (profilePath?: string) => {
  if (profilePath) return loadAnnWorkloadProfile(profilePath);

  const profile = createAnnWorkloadProfile(
    generateSyntheticANNWorkload(defaultSyntheticANNWorkloadOptions),
  );

  return {
    profile,
    sha256: createHash("sha256")
      .update(`${JSON.stringify(profile, null, 2)}\n`)
      .digest("hex"),
  };
};

const run = async () => {
  const args = process.argv.slice(2);

  if (args.includes("--help")) {
    console.log(usage);
    return;
  }

  const options = parseRunOptions(args);
  const { profile, sha256 } = await getWorkload(options.profilePath);
  const evaluation = runAnnWorkloadProfile(profile, options.parameters);
  const report = createAnnRunReport({
    profile,
    profileSha256: sha256,
    evaluation,
  });
  const reportPath = await writeAnnRunReport(report);

  console.log("ANN evaluation completed");
  console.log(
    JSON.stringify(
      {
        dataset: report.evaluation.dataset,
        corpusSize: report.metadata.corpusSize,
        queryCount: report.metadata.queryCount,
        dimensions: report.evaluation.dimensions,
        recall: report.evaluation.summary.map(
          ({ candidateDepth, meanRecall, minimumRecall }) => ({
            candidateDepth,
            meanRecall,
            minimumRecall,
          }),
        ),
        performance: report.evaluation.performance,
        report: reportPath,
      },
      null,
      2,
    ),
  );
};

run().catch((error) => {
  console.error("ANN evaluation failed:", error);
  process.exitCode = 1;
});
