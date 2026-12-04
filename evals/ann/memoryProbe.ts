import type { HnswAnnParameters } from "./hnswAdapter.js";
import type { SyntheticANNWorkloadOptions } from "./generateWorkload.js";

import { buildExactCosineIndex } from "./exactCosineIndex.js";
import { generateSyntheticANNWorkload } from "./generateWorkload.js";
import { buildHnswAnnIndex } from "./hnswAdapter.js";

type AnnMemoryProbeInput = {
  indexType: "EXACT_COSINE" | "HNSW";
  workload: SyntheticANNWorkloadOptions;
  parameters: HnswAnnParameters;
};

const runMemoryProbe = (input: AnnMemoryProbeInput) => {
  const profile = generateSyntheticANNWorkload(input.workload);
  const rssBeforeBuildBytes = process.memoryUsage.rss();
  const index =
    input.indexType === "EXACT_COSINE"
      ? buildExactCosineIndex(
          profile.corpus.map(({ id, vector }) => ({
            id,
            vector,
            payload: {},
          })),
        )
      : buildHnswAnnIndex(profile, input.parameters);

  if (!index) throw new Error("ANN memory probe requires a non-empty corpus");

  const rssAfterBuildBytes = process.memoryUsage.rss();

  if (index.dimensions !== profile.dimensions) {
    throw new Error(
      "ANN memory probe built an index with unexpected dimensions",
    );
  }

  return {
    rssBeforeBuildBytes,
    rssAfterBuildBytes,
  };
};

const run = () => {
  const serializedInput = process.argv[2];

  if (!serializedInput) {
    throw new Error("ANN memory probe requires JSON input");
  }

  const input = JSON.parse(serializedInput) as AnnMemoryProbeInput;
  const result = runMemoryProbe(input);

  console.log(JSON.stringify(result));
};

run();
