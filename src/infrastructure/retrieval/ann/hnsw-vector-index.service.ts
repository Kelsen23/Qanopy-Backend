import hnswlib, { type SpaceName } from "hnswlib-node";

type HnswVectorEntry<TPayload> = {
  id: string;
  vector: number[];
  payload: TPayload;
};

type HnswVectorMatch<TPayload> = {
  id: string;
  distance: number;
  payload: TPayload;
};

type HnswVectorIndex<TPayload> = {
  dimensions: number;
  search: (queryVector: number[], limit: number) => HnswVectorMatch<TPayload>[];
};

type BuildHnswVectorIndexOptions<TPayload> = {
  entries: HnswVectorEntry<TPayload>[];
  dimensions: number;
  space?: SpaceName;
  m?: number;
  efConstruction?: number;
  efSearch?: number;
  randomSeed?: number;
};

const isValidCosineVector = (vector: number[]) => {
  let normSquared = 0;

  for (const value of vector) {
    const floatValue = Math.fround(value);

    if (!Number.isFinite(floatValue)) return false;

    normSquared = Math.fround(
      normSquared + Math.fround(floatValue * floatValue),
    );

    if (!Number.isFinite(normSquared)) return false;
  }

  return normSquared > 0;
};

const isValidVector = (
  vector: unknown,
  dimensions: number,
  space: SpaceName,
) => {
  if (
    !Array.isArray(vector) ||
    vector.length !== dimensions ||
    !vector.every(
      (value) => typeof value === "number" && Number.isFinite(value),
    )
  ) {
    return false;
  }

  return space !== "cosine" || isValidCosineVector(vector);
};

const buildHnswVectorIndex = <TPayload>({
  entries,
  dimensions,
  space = "cosine",
  m = 16,
  efConstruction = 200,
  efSearch = 800,
  randomSeed = 100,
}: BuildHnswVectorIndexOptions<TPayload>): HnswVectorIndex<TPayload> | null => {
  if (!Number.isInteger(dimensions) || dimensions < 1) {
    throw new Error("HNSW index dimensions must be a positive integer");
  }

  const validEntries = entries.filter(
    ({ id, vector }) => Boolean(id) && isValidVector(vector, dimensions, space),
  );

  if (validEntries.length === 0) return null;

  const ids = new Set(validEntries.map(({ id }) => id));

  if (ids.size !== validEntries.length) {
    throw new Error("HNSW index entry IDs must be unique");
  }

  const index = new hnswlib.HierarchicalNSW(space, dimensions);
  index.initIndex({
    maxElements: validEntries.length,
    m,
    efConstruction,
    randomSeed,
  });
  index.setEf(efSearch);

  validEntries.forEach(({ vector }, label) => {
    index.addPoint(vector, label);
  });

  return {
    dimensions,
    search: (queryVector, limit) => {
      if (
        !isValidVector(queryVector, dimensions, space) ||
        !Number.isFinite(limit) ||
        limit < 1
      ) {
        return [];
      }

      const neighborCount = Math.min(Math.floor(limit), validEntries.length);
      index.setEf(Math.max(efSearch, neighborCount));
      const result = index.searchKnn(queryVector, neighborCount);

      return result.neighbors.flatMap((label, resultIndex) => {
        const entry = validEntries[label];
        const distance = result.distances[resultIndex];

        if (!entry || !Number.isFinite(distance)) return [];

        return [{ id: entry.id, distance, payload: entry.payload }];
      });
    },
  };
};

export { buildHnswVectorIndex };
export type { HnswVectorIndex, HnswVectorMatch };
