import { describe, expect, it } from "vitest";

import { buildHnswVectorIndex } from "../../../../../src/infrastructure/retrieval/ann/hnsw-vector-index.service.js";

describe("HNSW vector index", () => {
  it("excludes zero and float32-underflow cosine vectors", () => {
    const index = buildHnswVectorIndex({
      dimensions: 2,
      entries: [
        { id: "zero", vector: [0, 0], payload: "zero" },
        { id: "underflow", vector: [1e-50, 0], payload: "underflow" },
        { id: "overflow", vector: [1e20, 0], payload: "overflow" },
        { id: "valid", vector: [1, 0], payload: "valid" },
      ],
    });

    expect(index?.search([1, 0], 3).map(({ id }) => id)).toEqual(["valid"]);
    expect(index?.search([0, 0], 1)).toEqual([]);
    expect(index?.search([1e-50, 0], 1)).toEqual([]);
  });

  it("keeps zero vectors valid for non-cosine spaces", () => {
    const index = buildHnswVectorIndex({
      dimensions: 2,
      space: "l2",
      entries: [
        { id: "zero", vector: [0, 0], payload: "zero" },
        { id: "other", vector: [1, 0], payload: "other" },
      ],
    });

    expect(index?.search([0, 0], 1).map(({ id }) => id)).toEqual(["zero"]);
  });
});
