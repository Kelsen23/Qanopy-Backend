import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { HnswAnnParameters } from "./hnsw-adapter.js";

import {
  generateSyntheticANNWorkload,
  type ANNVectorDistribution,
} from "./generate-workload.js";
import { defaultHnswAnnParameters } from "./hnsw-adapter.js";
import { createAnnWorkloadProfile } from "./profile-writer.js";
import { createAnnRunReport } from "./report.js";
import { runAnnWorkloadProfile } from "./runner.js";

const candidateDepths = [10, 50, 100];
const dimensions = 128;
const queryCount = 20;
const suiteRunOptions = { warmupIterations: 3, measuredIterations: 20 };

const hnswConfigurations: { name: string; parameters: HnswAnnParameters }[] = [
  { name: "baseline", parameters: defaultHnswAnnParameters },
  {
    name: "ef-search-100",
    parameters: { ...defaultHnswAnnParameters, efSearch: 100 },
  },
  {
    name: "ef-search-400",
    parameters: { ...defaultHnswAnnParameters, efSearch: 400 },
  },
  {
    name: "m-8",
    parameters: { ...defaultHnswAnnParameters, m: 8 },
  },
  {
    name: "m-32",
    parameters: { ...defaultHnswAnnParameters, m: 32 },
  },
  {
    name: "ef-construction-100",
    parameters: { ...defaultHnswAnnParameters, efConstruction: 100 },
  },
  {
    name: "ef-construction-400",
    parameters: { ...defaultHnswAnnParameters, efConstruction: 400 },
  },
];

const largeCorpusEfSearchConfigurations = [200, 400, 800, 1600].map(
  (efSearch) => ({
    name: `ef-search-${efSearch}`,
    parameters: { ...defaultHnswAnnParameters, efSearch },
  }),
);

const workloads: {
  name: string;
  distribution: ANNVectorDistribution;
  corpusSize: number;
  clusterCount: number;
  noiseScale: number;
}[] = [
  {
    name: "clustered-1000-v1",
    distribution: "CLUSTERED",
    corpusSize: 1000,
    clusterCount: 30,
    noiseScale: 0.3,
  },
  {
    name: "clustered-5000-v1",
    distribution: "CLUSTERED",
    corpusSize: 5000,
    clusterCount: 30,
    noiseScale: 0.3,
  },
  {
    name: "clustered-20000-v1",
    distribution: "CLUSTERED",
    corpusSize: 20000,
    clusterCount: 30,
    noiseScale: 0.3,
  },
  {
    name: "uniform-5000-v1",
    distribution: "UNIFORM",
    corpusSize: 5000,
    clusterCount: 30,
    noiseScale: 0.3,
  },
  {
    name: "anisotropic-5000-v1",
    distribution: "ANISOTROPIC",
    corpusSize: 5000,
    clusterCount: 30,
    noiseScale: 0.3,
  },
];

const configurationSweepWorkloadNames = new Set([
  "clustered-5000-v1",
  "clustered-20000-v1",
]);

type AnnSuiteRun = {
  configuration: string;
  parameters: HnswAnnParameters;
  summary: ReturnType<typeof runAnnWorkloadProfile>["summary"];
  performance: ReturnType<typeof runAnnWorkloadProfile>["performance"];
  indexBuildRssDeltaBytes: {
    exactCosine: number;
    hnsw: number;
  };
};

const measureIndexBuildRssDelta = (
  indexType: "EXACT_COSINE" | "HNSW",
  workload: (typeof workloads)[number],
  parameters: HnswAnnParameters,
) => {
  const probePath = fileURLToPath(new URL("./memory-probe.ts", import.meta.url));
  const serializedInput = JSON.stringify({
    indexType,
    workload: {
      ...workload,
      dimensions,
      queryCount,
      candidateDepths,
      seed: 42,
    },
    parameters,
  });
  const output = execFileSync(
    process.execPath,
    ["--import", "tsx", probePath, serializedInput],
    {
      cwd: process.cwd(),
      encoding: "utf8",
      maxBuffer: 1024 * 1024,
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  const measurement = JSON.parse(output) as {
    rssBeforeBuildBytes: number;
    rssAfterBuildBytes: number;
  };

  if (
    !Number.isSafeInteger(measurement.rssBeforeBuildBytes) ||
    !Number.isSafeInteger(measurement.rssAfterBuildBytes)
  ) {
    throw new Error("ANN memory probe returned invalid RSS measurements");
  }

  return measurement.rssAfterBuildBytes - measurement.rssBeforeBuildBytes;
};

const getProfileHash = (
  profile: ReturnType<typeof generateSyntheticANNWorkload>,
) =>
  createHash("sha256")
    .update(`${JSON.stringify(profile, null, 2)}\n`)
    .digest("hex");

const isDominated = (candidate: AnnSuiteRun, alternatives: AnnSuiteRun[]) => {
  const metrics = (run: AnnSuiteRun) => {
    const recallAt = (depth: number) =>
      run.summary.find((score) => score.candidateDepth === depth)?.meanRecall ??
      0;
    const latencyAt = (depth: number) =>
      run.performance.queryLatencyMs.find(
        (latency) => latency.candidateDepth === depth,
      )?.hnsw.p95 ?? Number.POSITIVE_INFINITY;

    return [
      recallAt(10),
      recallAt(100),
      -latencyAt(10),
      -latencyAt(100),
      -run.performance.indexBuildMs.hnsw,
      -Math.max(0, run.indexBuildRssDeltaBytes.hnsw),
    ];
  };
  const candidateMetrics = metrics(candidate);

  return alternatives.some((alternative) => {
    if (alternative === candidate) return false;

    const alternativeMetrics = metrics(alternative);
    const isNotWorse = alternativeMetrics.every(
      (value, index) => value >= (candidateMetrics[index] ?? 0),
    );
    const isStrictlyBetter = alternativeMetrics.some(
      (value, index) => value > (candidateMetrics[index] ?? 0),
    );

    return isNotWorse && isStrictlyBetter;
  });
};

const runAnnSuite = async () => {
  const workloadResults = [];
  const configurationSweeps: { workloadName: string; runs: AnnSuiteRun[] }[] =
    [];

  for (const workloadOptions of workloads) {
    const profile = createAnnWorkloadProfile(
      generateSyntheticANNWorkload({
        ...workloadOptions,
        dimensions,
        queryCount,
        candidateDepths,
        seed: 42,
      }),
    );
    const profileSha256 = getProfileHash(profile);
    const configurations =
      workloadOptions.name === "clustered-20000-v1"
        ? largeCorpusEfSearchConfigurations
        : workloadOptions.name === "clustered-5000-v1"
          ? hnswConfigurations
          : [hnswConfigurations[0]];
    const exactCosineRssDeltaBytes = measureIndexBuildRssDelta(
      "EXACT_COSINE",
      workloadOptions,
      defaultHnswAnnParameters,
    );
    const runs: AnnSuiteRun[] = [];

    for (const configuration of configurations) {
      const evaluation = runAnnWorkloadProfile(
        profile,
        configuration.parameters,
        suiteRunOptions,
      );
      const validatedRun = createAnnRunReport({
        profile,
        profileSha256,
        evaluation,
      });
      const hnswRssDeltaBytes = measureIndexBuildRssDelta(
        "HNSW",
        workloadOptions,
        configuration.parameters,
      );

      runs.push({
        configuration: configuration.name,
        parameters: configuration.parameters,
        summary: validatedRun.evaluation.summary,
        performance: validatedRun.evaluation.performance,
        indexBuildRssDeltaBytes: {
          exactCosine: exactCosineRssDeltaBytes,
          hnsw: hnswRssDeltaBytes,
        },
      });
    }

    if (configurationSweepWorkloadNames.has(workloadOptions.name)) {
      configurationSweeps.push({
        workloadName: workloadOptions.name,
        runs,
      });
    }

    workloadResults.push({
      dataset: profile.dataset,
      corpusSize: profile.corpus.length,
      queryCount: profile.queries.length,
      dimensions: profile.dimensions,
      distanceMetric: profile.distanceMetric,
      profileSha256,
      runs,
    });
  }

  const createdAt = new Date().toISOString();
  const report = {
    suiteSchemaVersion: 1,
    metadata: {
      createdAt,
      nodeVersion: process.version,
      platform: process.platform,
      architecture: process.arch,
      configurationSweepWorkloads: [...configurationSweepWorkloadNames],
      controlledLargeCorpusSweep: {
        workloadName: "clustered-20000-v1",
        fixedParameters: {
          m: defaultHnswAnnParameters.m,
          efConstruction: defaultHnswAnnParameters.efConstruction,
        },
        efSearchValues: largeCorpusEfSearchConfigurations.map(
          ({ parameters }) => parameters.efSearch,
        ),
      },
      memoryMeasurementScope:
        "Isolated child-process RSS delta measured during index construction; includes Node runtime and allocator overhead.",
      paretoObjectives: [
        "maximize mean Recall@10 and Recall@100",
        "minimize HNSW p95 query latency at K=10 and K=100",
        "minimize HNSW index build time",
        "minimize observed HNSW process RSS delta during isolated index construction",
      ],
    },
    workloads: workloadResults,
    paretoConfigurationsByWorkload: configurationSweeps.map(
      ({ workloadName, runs }) => ({
        workloadName,
        configurations: runs
          .filter((run) => !isDominated(run, runs))
          .map(({ configuration }) => configuration),
      }),
    ),
  };
  const outputDirectory = fileURLToPath(
    new URL("../../.eval-results/ann/", import.meta.url),
  );
  const timestamp = createdAt.replace(/[.:]/g, "-");
  const reportPath = join(outputDirectory, `run-${timestamp}.json`);

  await mkdir(outputDirectory, { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, {
    encoding: "utf8",
    flag: "wx",
  });

  console.log("ANN evaluation suite completed");
  console.log(
    JSON.stringify(
      {
        workloads: workloadResults.map((workload) => ({
          name: workload.dataset.name,
          corpusSize: workload.corpusSize,
          distribution: workload.dataset.generatorParameters?.distribution,
          baselineRecall: workload.runs[0]?.summary.map(
            ({ candidateDepth, meanRecall }) => ({
              candidateDepth,
              meanRecall,
            }),
          ),
        })),
        configurationSweeps: configurationSweeps.map(
          ({ workloadName, runs }) => ({
            workloadName,
            configurations: runs.map((run) => ({
              configuration: run.configuration,
              recallAt10: run.summary.find(
                ({ candidateDepth }) => candidateDepth === 10,
              )?.meanRecall,
              recallAt100: run.summary.find(
                ({ candidateDepth }) => candidateDepth === 100,
              )?.meanRecall,
              p95LatencyAt10Ms: run.performance.queryLatencyMs.find(
                ({ candidateDepth }) => candidateDepth === 10,
              )?.hnsw.p95,
              p95LatencyAt100Ms: run.performance.queryLatencyMs.find(
                ({ candidateDepth }) => candidateDepth === 100,
              )?.hnsw.p95,
              indexBuildMs: run.performance.indexBuildMs.hnsw,
              indexBuildRssDeltaBytes: run.indexBuildRssDeltaBytes,
            })),
            paretoConfigurations: report.paretoConfigurationsByWorkload.find(
              (sweep) => sweep.workloadName === workloadName,
            )?.configurations,
          }),
        ),
        report: reportPath,
      },
      null,
      2,
    ),
  );
};

runAnnSuite().catch((error) => {
  console.error("ANN evaluation suite failed:", error);
  process.exitCode = 1;
});
