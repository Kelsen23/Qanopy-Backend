import { performance } from "node:perf_hooks";

import type { ANNWorkloadProfile } from "./schema.js";
import type { AnnQueryRecallScore } from "./score.js";
import type { HnswAnnParameters } from "./hnsw-adapter.js";
import type { AnnRecallSummaryAtK } from "./summary.js";

import { buildExactCosineIndex } from "./exact-cosine-index.js";
import { buildHnswAnnIndex, defaultHnswAnnParameters } from "./hnsw-adapter.js";
import { scoreAnnRecall } from "./score.js";
import { summarizeAnnRecall } from "./summary.js";

type AnnWorkloadEvaluation = {
  profileSchemaVersion: ANNWorkloadProfile["profileSchemaVersion"];
  dataset: ANNWorkloadProfile["dataset"];
  dimensions: number;
  distanceMetric: ANNWorkloadProfile["distanceMetric"];
  index: {
    type: "HNSW";
    parameters: HnswAnnParameters;
  };
  queries: AnnQueryRecallScore[];
  summary: AnnRecallSummaryAtK[];
  performance: {
    measurementScope: string;
    warmupIterations: number;
    measuredIterations: number;
    indexBuildMs: {
      exactCosine: number;
      hnsw: number;
    };
    queryLatencyMs: {
      candidateDepth: number;
      exactCosine: { mean: number; p50: number; p95: number };
      hnsw: { mean: number; p50: number; p95: number };
    }[];
  };
};

type AnnWorkloadRunOptions = {
  warmupIterations?: number;
  measuredIterations?: number;
};

const summarizeLatency = (samples: number[]) => {
  const sortedSamples = [...samples].sort((left, right) => left - right);
  const percentile = (value: number) =>
    sortedSamples[Math.max(0, Math.ceil(value * sortedSamples.length) - 1)] ??
    0;

  return {
    mean: samples.reduce((total, sample) => total + sample, 0) / samples.length,
    p50: percentile(0.5),
    p95: percentile(0.95),
  };
};

const measureSearchLatencies = (
  exactSearch: () => unknown,
  hnswSearch: () => unknown,
  warmupIterations: number,
  measuredIterations: number,
): { exact: number[]; hnsw: number[] } => {
  const samples = { exact: [] as number[], hnsw: [] as number[] };

  for (let index = 0; index < warmupIterations; index += 1) {
    exactSearch();
    hnswSearch();
  }

  for (let index = 0; index < measuredIterations; index += 1) {
    const measureSearch = (search: () => unknown) => {
      const startedAt = performance.now();
      search();

      return performance.now() - startedAt;
    };

    if (index % 2 === 0) {
      samples.exact.push(measureSearch(exactSearch));
      samples.hnsw.push(measureSearch(hnswSearch));
    } else {
      samples.hnsw.push(measureSearch(hnswSearch));
      samples.exact.push(measureSearch(exactSearch));
    }
  }

  return samples;
};

const runAnnWorkloadProfile = (
  profile: ANNWorkloadProfile,
  parameters: HnswAnnParameters = defaultHnswAnnParameters,
  { warmupIterations = 3, measuredIterations = 20 }: AnnWorkloadRunOptions = {},
): AnnWorkloadEvaluation => {
  if (!Number.isSafeInteger(warmupIterations) || warmupIterations < 0) {
    throw new Error("ANN benchmark warmup iterations must be non-negative");
  }

  if (!Number.isSafeInteger(measuredIterations) || measuredIterations < 1) {
    throw new Error("ANN benchmark measured iterations must be positive");
  }

  const exactBuildStartedAt = performance.now();
  const exactIndex = buildExactCosineIndex(
    profile.corpus.map(({ id, vector }) => ({
      id,
      vector,
      payload: {},
    })),
  );
  const exactBuildMs = performance.now() - exactBuildStartedAt;
  const hnswBuildStartedAt = performance.now();
  const hnswIndex = buildHnswAnnIndex(profile, parameters);
  const hnswBuildMs = performance.now() - hnswBuildStartedAt;

  if (!exactIndex || !hnswIndex) {
    throw new Error("ANN evaluation requires a non-empty workload corpus");
  }

  const queryLatencies = new Map<number, { exact: number[]; hnsw: number[] }>();
  const queries = profile.queries.map((query) => {
    const scores = query.candidateDepths.flatMap((requestedDepth) => {
      const evaluatedDepth = Math.min(requestedDepth, profile.corpus.length);
      const exactMatches = exactIndex.search(query.vector, evaluatedDepth);
      const approximateMatches = hnswIndex.search(query.vector, evaluatedDepth);

      return scoreAnnRecall({
        queryId: query.id,
        exactNeighborIds: exactMatches.map(({ id }) => id),
        approximateNeighborIds: approximateMatches.map(({ id }) => id),
        candidateDepths: [requestedDepth],
        corpusSize: profile.corpus.length,
      }).scores;
    });

    for (const requestedDepth of query.candidateDepths) {
      const evaluatedDepth = Math.min(requestedDepth, profile.corpus.length);
      const depthMetrics = queryLatencies.get(requestedDepth) ?? {
        exact: [],
        hnsw: [],
      };
      const latencySamples = measureSearchLatencies(
        () => exactIndex.search(query.vector, evaluatedDepth),
        () => hnswIndex.search(query.vector, evaluatedDepth),
        warmupIterations,
        measuredIterations,
      );

      depthMetrics.exact.push(...latencySamples.exact);
      depthMetrics.hnsw.push(...latencySamples.hnsw);
      queryLatencies.set(requestedDepth, depthMetrics);
    }

    return { queryId: query.id, scores };
  });

  return {
    profileSchemaVersion: profile.profileSchemaVersion,
    dataset: profile.dataset,
    dimensions: profile.dimensions,
    distanceMetric: profile.distanceMetric,
    index: {
      type: "HNSW",
      parameters: { ...parameters },
    },
    queries,
    summary: summarizeAnnRecall(queries),
    performance: {
      measurementScope:
        "In-process index construction and synchronous vector search; excludes external storage and network costs.",
      warmupIterations,
      measuredIterations,
      indexBuildMs: {
        exactCosine: exactBuildMs,
        hnsw: hnswBuildMs,
      },
      queryLatencyMs: [...queryLatencies.entries()]
        .sort(([leftDepth], [rightDepth]) => leftDepth - rightDepth)
        .map(([candidateDepth, metrics]) => ({
          candidateDepth,
          exactCosine: summarizeLatency(metrics.exact),
          hnsw: summarizeLatency(metrics.hnsw),
        })),
    },
  };
};

export { runAnnWorkloadProfile };
export type { AnnWorkloadEvaluation };
