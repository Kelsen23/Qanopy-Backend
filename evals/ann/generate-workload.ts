import type { ANNWorkloadProfile } from "./schema.js";

type ANNVectorDistribution = "CLUSTERED" | "UNIFORM" | "ANISOTROPIC";

type SyntheticANNWorkloadOptions = {
  name?: string;
  distribution: ANNVectorDistribution;
  corpusSize: number;
  queryCount: number;
  dimensions: number;
  clusterCount: number;
  candidateDepths: number[];
  seed: number;
  noiseScale?: number;
};

const defaultNoiseScale = 0.3;

const defaultSyntheticANNWorkloadOptions = {
  name: "clustered-5000-v1",
  distribution: "CLUSTERED",
  corpusSize: 5000,
  queryCount: 30,
  dimensions: 128,
  clusterCount: 30,
  candidateDepths: [10, 50, 100],
  seed: 42,
  noiseScale: defaultNoiseScale,
} satisfies SyntheticANNWorkloadOptions;

const createRandom = (seed: number) => {
  let state = seed >>> 0;
  let spareNormal: number | undefined;

  const next = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;

    return (state >>> 0) / 0x1_0000_0000;
  };

  const nextNormal = () => {
    if (spareNormal !== undefined) {
      const value = spareNormal;
      spareNormal = undefined;

      return value;
    }

    const radius = Math.sqrt(-2 * Math.log(Math.max(next(), Number.EPSILON)));
    const angle = 2 * Math.PI * next();

    spareNormal = radius * Math.sin(angle);

    return radius * Math.cos(angle);
  };

  return { nextNormal };
};

const normalizeVector = (vector: number[]) => {
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));

  return vector.map((value) => value / norm);
};

const createGaussianVector = (dimensions: number, nextNormal: () => number) =>
  normalizeVector(Array.from({ length: dimensions }, nextNormal));

const createVector = ({
  distribution,
  dimensions,
  nextNormal,
  center,
  noiseScale,
}: {
  distribution: ANNVectorDistribution;
  dimensions: number;
  nextNormal: () => number;
  center?: number[];
  noiseScale: number;
}) => {
  if (distribution === "CLUSTERED") {
    if (!center) throw new Error("ANN benchmark cluster center is missing");

    return normalizeVector(
      center.map((value) => value + nextNormal() * noiseScale),
    );
  }

  return normalizeVector(
    Array.from({ length: dimensions }, (_, index) => {
      const anisotropicScale =
        distribution === "ANISOTROPIC" ? Math.exp(-index / 16) : 1;

      return nextNormal() * anisotropicScale;
    }),
  );
};

const validateOptions = (options: SyntheticANNWorkloadOptions) => {
  const {
    distribution,
    corpusSize,
    queryCount,
    dimensions,
    clusterCount,
    candidateDepths,
    seed,
    noiseScale,
  } = options;

  if (!Number.isSafeInteger(corpusSize) || corpusSize < 100) {
    throw new Error("ANN benchmark corpus size must be at least 100");
  }

  if (!Number.isSafeInteger(queryCount) || queryCount < 1) {
    throw new Error("ANN benchmark query count must be positive");
  }

  if (!Number.isSafeInteger(dimensions) || dimensions < 2) {
    throw new Error("ANN benchmark dimensions must be at least 2");
  }

  if (
    distribution === "CLUSTERED" &&
    (!Number.isSafeInteger(clusterCount) ||
      clusterCount < 2 ||
      clusterCount > corpusSize)
  ) {
    throw new Error(
      "ANN benchmark cluster count must be between 2 and corpus size",
    );
  }

  if (
    distribution === "CLUSTERED" &&
    (!Number.isFinite(noiseScale) ||
      noiseScale === undefined ||
      noiseScale <= 0)
  ) {
    throw new Error("ANN benchmark noise scale must be positive");
  }

  if (!Number.isSafeInteger(seed) || seed < 1 || seed > 0xffff_ffff) {
    throw new Error("ANN benchmark seed must be between 1 and 4294967295");
  }

  if (
    candidateDepths.length === 0 ||
    candidateDepths.some(
      (depth) =>
        !Number.isSafeInteger(depth) || depth < 1 || depth > corpusSize,
    ) ||
    new Set(candidateDepths).size !== candidateDepths.length
  ) {
    throw new Error(
      "ANN candidate depths must be unique positive values within corpus size",
    );
  }
};

const generateSyntheticANNWorkload = (
  options: SyntheticANNWorkloadOptions,
): ANNWorkloadProfile => {
  const noiseScale = options.noiseScale ?? defaultNoiseScale;
  validateOptions({ ...options, noiseScale });

  const random = createRandom(options.seed);
  const centers =
    options.distribution === "CLUSTERED"
      ? Array.from({ length: options.clusterCount }, () =>
          createGaussianVector(options.dimensions, random.nextNormal),
        )
      : [];
  const makeVector = (index: number) =>
    createVector({
      distribution: options.distribution,
      dimensions: options.dimensions,
      nextNormal: random.nextNormal,
      center: centers[index % options.clusterCount],
      noiseScale,
    });
  const corpus = Array.from({ length: options.corpusSize }, (_, index) => ({
    id: `vector-${String(index + 1).padStart(6, "0")}`,
    vector: makeVector(index),
  }));
  const queries = Array.from({ length: options.queryCount }, (_, index) => ({
    id: `query-${String(index + 1).padStart(4, "0")}`,
    vector: makeVector(index),
    candidateDepths: options.candidateDepths,
  }));

  return {
    profileSchemaVersion: 1,
    dataset: {
      name:
        options.name ??
        `${options.distribution.toLowerCase()}-${options.corpusSize}-v1`,
      source: "seeded synthetic Gaussian vectors",
      seed: options.seed,
      generatorParameters: {
        distribution: options.distribution,
        ...(options.distribution === "CLUSTERED"
          ? { clusterCount: options.clusterCount, noiseScale }
          : {}),
      },
    },
    dimensions: options.dimensions,
    distanceMetric: "COSINE",
    corpus,
    queries,
  };
};

export { defaultSyntheticANNWorkloadOptions, generateSyntheticANNWorkload };
export type { ANNVectorDistribution, SyntheticANNWorkloadOptions };
