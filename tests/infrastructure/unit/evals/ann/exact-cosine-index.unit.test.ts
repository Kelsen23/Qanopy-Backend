import { describe, expect, it } from "vitest";

import { buildExactCosineIndex } from "../../../../../evals/ann/exact-cosine-index.js";

describe("exact cosine index", () => {
  it("returns the exact top-K neighbors in deterministic distance and ID order", () => {
    const index = buildExactCosineIndex([
      { id: "farther", vector: [0, 1], payload: "farther" },
      { id: "z-tie", vector: [1, 0], payload: "z-tie" },
      { id: "middle", vector: [0.8, 0.6], payload: "middle" },
      { id: "a-tie", vector: [1, 0], payload: "a-tie" },
    ]);

    expect(index?.search([1, 0], 2).map(({ id }) => id)).toEqual([
      "a-tie",
      "z-tie",
    ]);
  });
});
