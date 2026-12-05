import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type {
  ANNVectorDistribution,
  SyntheticANNWorkloadOptions,
} from "./generate-workload.js";

import {
  defaultSyntheticANNWorkloadOptions,
  generateSyntheticANNWorkload,
} from "./generate-workload.js";
import { writeAnnWorkloadProfile } from "./profile-writer.js";

const usage = `Usage: npm run prepare:ann -- [options]

Options:
  --name <name>                 Dataset name (default: clustered-5000-v1)
  --distribution <type>         CLUSTERED, UNIFORM, or ANISOTROPIC
  --corpus-size <integer>       Number of indexed vectors (default: 5000)
  --query-count <integer>       Number of ANN queries (default: 30)
  --dimensions <integer>        Vector dimensions (default: 128)
  --clusters <integer>          Synthetic clusters (default: 30)
  --candidate-depths <list>     Comma-separated Recall@K values (default: 10,50,100)
  --seed <integer>              Deterministic workload seed (default: 42)
  --noise-scale <number>        Cluster spread (default: 0.3)
  --output <path>               Output profile path
  --help                        Show this help`;

type PrepareOptions = SyntheticANNWorkloadOptions & {
  outputPath: string;
};

const optionsByArgument = {
  "--name": "name",
  "--distribution": "distribution",
  "--corpus-size": "corpusSize",
  "--query-count": "queryCount",
  "--dimensions": "dimensions",
  "--clusters": "clusterCount",
  "--candidate-depths": "candidateDepths",
  "--seed": "seed",
  "--noise-scale": "noiseScale",
  "--output": "outputPath",
} as const;

const parseDistribution = (value: string): ANNVectorDistribution => {
  if (["CLUSTERED", "UNIFORM", "ANISOTROPIC"].includes(value)) {
    return value as ANNVectorDistribution;
  }

  throw new Error("--distribution must be CLUSTERED, UNIFORM, or ANISOTROPIC");
};

const parseInteger = (value: string, option: string) => {
  const parsed = Number(value);

  if (!Number.isSafeInteger(parsed)) {
    throw new Error(`${option} must be an integer`);
  }

  return parsed;
};

const parsePrepareOptions = (args: string[]): PrepareOptions => {
  const values: Record<string, string> = {};

  for (let index = 0; index < args.length; index += 1) {
    const [option, inlineValue] = args[index].split(/=(.*)/s, 2);
    const key = optionsByArgument[option as keyof typeof optionsByArgument];

    if (!key) throw new Error(`Unknown option: ${option}`);

    const value = inlineValue ?? args[index + 1];

    if (!value || value.startsWith("--")) {
      throw new Error(`Missing value for ${option}`);
    }

    if (inlineValue === undefined) index += 1;
    if (key in values) throw new Error(`Option ${option} was repeated`);

    values[key] = value;
  }

  const candidateDepths = (
    values.candidateDepths ??
    defaultSyntheticANNWorkloadOptions.candidateDepths.join(",")
  )
    .split(",")
    .map((depth) => parseInteger(depth, "--candidate-depths"));
  const distribution = parseDistribution(
    values.distribution ?? defaultSyntheticANNWorkloadOptions.distribution,
  );
  const corpusSize = parseInteger(
    values.corpusSize ?? String(defaultSyntheticANNWorkloadOptions.corpusSize),
    "--corpus-size",
  );
  const name = values.name ?? `${distribution.toLowerCase()}-${corpusSize}-v1`;

  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)) {
    throw new Error("--name must be a filename-safe dataset label");
  }

  const outputPath = values.outputPath
    ? resolve(values.outputPath)
    : fileURLToPath(
        new URL(
          `../../.eval-results/ann-profiles/${name}.json`,
          import.meta.url,
        ),
      );

  return {
    name,
    distribution,
    corpusSize,
    queryCount: parseInteger(
      values.queryCount ??
        String(defaultSyntheticANNWorkloadOptions.queryCount),
      "--query-count",
    ),
    dimensions: parseInteger(
      values.dimensions ??
        String(defaultSyntheticANNWorkloadOptions.dimensions),
      "--dimensions",
    ),
    clusterCount: parseInteger(
      values.clusterCount ??
        String(defaultSyntheticANNWorkloadOptions.clusterCount),
      "--clusters",
    ),
    candidateDepths,
    seed: parseInteger(
      values.seed ?? String(defaultSyntheticANNWorkloadOptions.seed),
      "--seed",
    ),
    noiseScale: Number(
      values.noiseScale ?? defaultSyntheticANNWorkloadOptions.noiseScale,
    ),
    outputPath,
  };
};

const prepare = async () => {
  if (process.argv.includes("--help")) {
    console.log(usage);
    return;
  }

  const options = parsePrepareOptions(process.argv.slice(2));
  const profile = generateSyntheticANNWorkload(options);
  const result = await writeAnnWorkloadProfile(options.outputPath, profile);

  console.log(`Prepared ANN workload ${profile.dataset.name}`);
  console.log(`Profile: ${result.filename}`);
  console.log(`SHA-256: ${result.sha256}`);
  console.log(`Corpus vectors: ${profile.corpus.length}`);
  console.log(`Query vectors: ${profile.queries.length}`);
  console.log(`Dimensions: ${profile.dimensions}`);
  console.log(
    `Distribution: ${profile.dataset.generatorParameters?.distribution}`,
  );
  console.log(`Recall depths: ${options.candidateDepths.join(", ")}`);
};

prepare().catch((error) => {
  console.error("ANN workload preparation failed:", error);
  process.exitCode = 1;
});
