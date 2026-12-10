import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { createDenseEmbeddingCache } from "../../../../../evals/knowledge-base-retrieval/shared/embedding-cache.js";

describe("createDenseEmbeddingCache", () => {
  let temporaryDirectory: string | undefined;

  afterEach(async () => {
    if (temporaryDirectory) {
      await rm(temporaryDirectory, { recursive: true, force: true });
      temporaryDirectory = undefined;
    }
  });

  it("reuses document and query vectors across cache instances", async () => {
    temporaryDirectory = await mkdtemp(
      path.join(os.tmpdir(), "kb-embedding-cache-"),
    );
    const directory = path.join(temporaryDirectory, "cache");
    const generate = async (inputs: string[]) =>
      inputs.map((input) => [input.length, 1]);
    const firstCache = await createDenseEmbeddingCache({ directory });
    const firstVectors = await firstCache.embed({
      inputs: ["document", "query"],
      provider: "voyage",
      model: "test-model",
      inputType: "document",
      embedBatch: generate,
    });
    const secondCache = await createDenseEmbeddingCache({ directory });
    let providerCalls = 0;
    const cachedVectors = await secondCache.embed({
      inputs: ["document", "query"],
      provider: "voyage",
      model: "test-model",
      inputType: "document",
      embedBatch: async (inputs) => {
        providerCalls += 1;
        return generate(inputs);
      },
    });

    expect(cachedVectors).toEqual(firstVectors);
    expect(providerCalls).toBe(0);
    expect(secondCache.getStats()).toEqual({ cacheHits: 2, cacheMisses: 0 });
  });

  it("keeps provider, model, and input type isolated in the cache key", async () => {
    temporaryDirectory = await mkdtemp(
      path.join(os.tmpdir(), "kb-embedding-cache-"),
    );
    const cache = await createDenseEmbeddingCache({
      directory: path.join(temporaryDirectory, "cache"),
    });
    let providerCalls = 0;

    await cache.embed({
      inputs: ["same input"],
      provider: "voyage",
      model: "model-a",
      inputType: "document",
      embedBatch: async () => {
        providerCalls += 1;
        return [[1, 0]];
      },
    });
    await cache.embed({
      inputs: ["same input"],
      provider: "voyage",
      model: "model-a",
      inputType: "query",
      embedBatch: async () => {
        providerCalls += 1;
        return [[0, 1]];
      },
    });

    expect(providerCalls).toBe(2);
    expect(cache.getStats()).toEqual({ cacheHits: 0, cacheMisses: 2 });
  });

  it("serializes concurrent cache misses across eval processes", async () => {
    temporaryDirectory = await mkdtemp(
      path.join(os.tmpdir(), "kb-embedding-cache-"),
    );
    const directory = path.join(temporaryDirectory, "cache");
    const caches = await Promise.all([
      createDenseEmbeddingCache({ directory }),
      createDenseEmbeddingCache({ directory }),
    ]);
    let providerCalls = 0;
    const embedBatch = async () => {
      const callNumber = ++providerCalls;
      await new Promise((resolve) =>
        setTimeout(resolve, callNumber === 1 ? 30 : 0),
      );
      return [[callNumber, 0]];
    };

    const outputs = await Promise.all(
      caches.map((cache) =>
        cache.embed({
          inputs: ["shared passage"],
          provider: "voyage",
          model: "test-model",
          inputType: "document",
          embedBatch,
        }),
      ),
    );

    expect(outputs[0]).toEqual(outputs[1]);
    expect(providerCalls).toBeGreaterThan(0);
  });
});
