import type { HnswVectorIndex } from "../../src/infrastructure/retrieval/ann/hnsw-vector-index.service.js";
import type { ANNWorkloadProfile } from "./schema.js";

import { buildHnswVectorIndex } from "../../src/infrastructure/retrieval/ann/hnsw-vector-index.service.js";

type HnswAnnParameters = {
  m: number;
  efConstruction: number;
  efSearch: number;
  randomSeed: number;
};

type HnswAnnIndex = HnswVectorIndex<Record<string, unknown>>;

const defaultHnswAnnParameters: HnswAnnParameters = {
  m: 16,
  efConstruction: 200,
  efSearch: 800,
  randomSeed: 100,
};

const buildHnswAnnIndex = (
  profile: ANNWorkloadProfile,
  parameters: HnswAnnParameters = defaultHnswAnnParameters,
): HnswAnnIndex | null =>
  buildHnswVectorIndex({
    dimensions: profile.dimensions,
    space: "cosine",
    ...parameters,
    entries: profile.corpus.map(({ id, vector }) => ({
      id,
      vector,
      payload: {},
    })),
  });

export { buildHnswAnnIndex, defaultHnswAnnParameters };
export type { HnswAnnIndex, HnswAnnParameters };
