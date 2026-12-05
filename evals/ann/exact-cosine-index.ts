type ExactCosineEntry<TPayload> = {
  id: string;
  vector: number[];
  payload: TPayload;
};

type ExactCosineMatch<TPayload> = {
  id: string;
  distance: number;
  payload: TPayload;
};

type ExactCosineIndex<TPayload> = {
  dimensions: number;
  size: number;
  search: (
    queryVector: number[],
    limit: number,
  ) => ExactCosineMatch<TPayload>[];
};

type PreparedExactCosineEntry<TPayload> = ExactCosineEntry<TPayload> & {
  norm: number;
};

const getVectorNorm = (vector: number[]) => {
  let squaredNorm = 0;

  for (const value of vector) {
    if (!Number.isFinite(value)) {
      throw new Error("Exact cosine index vectors must contain finite values");
    }

    squaredNorm += value * value;
  }

  const norm = Math.sqrt(squaredNorm);

  if (norm === 0 || !Number.isFinite(norm)) {
    throw new Error(
      "Exact cosine index vectors must have a finite non-zero norm",
    );
  }

  return norm;
};

const compareMatches = <TPayload>(
  left: ExactCosineMatch<TPayload>,
  right: ExactCosineMatch<TPayload>,
) => {
  if (left.distance !== right.distance) {
    return left.distance - right.distance;
  }

  if (left.id < right.id) return -1;
  if (left.id > right.id) return 1;

  return 0;
};

const siftUpWorstMatch = <TPayload>(
  heap: ExactCosineMatch<TPayload>[],
  index: number,
) => {
  let childIndex = index;

  while (childIndex > 0) {
    const parentIndex = Math.floor((childIndex - 1) / 2);
    const child = heap[childIndex];
    const parent = heap[parentIndex];

    if (!child || !parent || compareMatches(parent, child) >= 0) return;

    heap[parentIndex] = child;
    heap[childIndex] = parent;
    childIndex = parentIndex;
  }
};

const siftDownWorstMatch = <TPayload>(
  heap: ExactCosineMatch<TPayload>[],
  index: number,
) => {
  let parentIndex = index;

  while (true) {
    const leftIndex = parentIndex * 2 + 1;
    const rightIndex = leftIndex + 1;
    const parent = heap[parentIndex];

    if (!parent || leftIndex >= heap.length) return;

    const leftChild = heap[leftIndex];
    const rightChild = heap[rightIndex];
    const worseChildIndex =
      rightChild && leftChild && compareMatches(rightChild, leftChild) > 0
        ? rightIndex
        : leftIndex;
    const worseChild = heap[worseChildIndex];

    if (!worseChild || compareMatches(parent, worseChild) >= 0) return;

    heap[parentIndex] = worseChild;
    heap[worseChildIndex] = parent;
    parentIndex = worseChildIndex;
  }
};

const isValidLimit = (limit: number) =>
  Number.isSafeInteger(limit) && limit > 0;

const buildExactCosineIndex = <TPayload>(
  entries: ExactCosineEntry<TPayload>[],
): ExactCosineIndex<TPayload> | null => {
  if (entries.length === 0) return null;

  const dimensions = entries[0].vector.length;

  if (!Number.isSafeInteger(dimensions) || dimensions < 1) {
    throw new Error("Exact cosine index dimensions must be a positive integer");
  }

  const ids = new Set<string>();
  const preparedEntries: PreparedExactCosineEntry<TPayload>[] = [];

  for (const entry of entries) {
    if (!entry.id.trim()) {
      throw new Error("Exact cosine index entry IDs must not be empty");
    }

    if (ids.has(entry.id)) {
      throw new Error("Exact cosine index entry IDs must be unique");
    }

    if (entry.vector.length !== dimensions) {
      throw new Error(
        "Exact cosine index vectors must have consistent dimensions",
      );
    }

    ids.add(entry.id);
    preparedEntries.push({ ...entry, norm: getVectorNorm(entry.vector) });
  }

  return {
    dimensions,
    size: preparedEntries.length,
    search: (queryVector, limit) => {
      if (!isValidLimit(limit)) {
        throw new Error("Exact cosine search limit must be a positive integer");
      }

      if (queryVector.length !== dimensions) {
        throw new Error(
          "Exact cosine query vector dimensions do not match the index",
        );
      }

      const queryNorm = getVectorNorm(queryVector);
      const resultLimit = Math.min(limit, preparedEntries.length);
      const matches: ExactCosineMatch<TPayload>[] = [];

      for (const entry of preparedEntries) {
        let dotProduct = 0;

        for (let index = 0; index < dimensions; index += 1) {
          dotProduct += queryVector[index] * entry.vector[index];
        }

        const distance = 1 - dotProduct / (queryNorm * entry.norm);
        const match = { id: entry.id, distance, payload: entry.payload };

        if (matches.length < resultLimit) {
          matches.push(match);
          siftUpWorstMatch(matches, matches.length - 1);
          continue;
        }

        const worstMatch = matches[0];

        if (worstMatch && compareMatches(match, worstMatch) < 0) {
          matches[0] = match;
          siftDownWorstMatch(matches, 0);
        }
      }

      return matches.sort(compareMatches);
    },
  };
};

export { buildExactCosineIndex };
export type { ExactCosineEntry, ExactCosineIndex, ExactCosineMatch };
