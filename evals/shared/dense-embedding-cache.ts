import { createHash, randomUUID } from "node:crypto";
import { link, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

type EmbeddingInputType = "query" | "document";
type DenseEmbedding = number[];

type EmbeddingCacheOptions = {
  directory?: string;
};

type EmbedBatch = (inputs: string[]) => Promise<DenseEmbedding[]>;

const DEFAULT_EMBEDDING_CACHE_DIRECTORY = fileURLToPath(
  new URL(
    "../../.eval-results/knowledge-base-retrieval/cache/dense-embeddings.v1",
    import.meta.url,
  ),
);

const createEmbeddingKey = ({
  provider,
  model,
  inputType,
  input,
}: {
  provider: string;
  model: string;
  inputType: EmbeddingInputType;
  input: string;
}) =>
  createHash("sha256")
    .update(JSON.stringify([provider, model, inputType, input]))
    .digest("hex");

const fingerprintDenseEmbeddings = (embeddings: DenseEmbedding[]) =>
  createHash("sha256").update(JSON.stringify(embeddings)).digest("hex");

const parseCachedEmbedding = (value: unknown): DenseEmbedding | undefined =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every((entry) => typeof entry === "number" && Number.isFinite(entry))
    ? value
    : undefined;

const createDenseEmbeddingCache = async ({
  directory = DEFAULT_EMBEDDING_CACHE_DIRECTORY,
}: EmbeddingCacheOptions = {}) => {
  const embeddingsByKey = new Map<string, DenseEmbedding>();
  let cacheHits = 0;
  let cacheMisses = 0;

  const readCachedEmbedding = async (key: string) => {
    const filename = path.join(directory, `${key}.json`);

    try {
      const parsed: unknown = JSON.parse(await readFile(filename, "utf8"));
      const embedding = parseCachedEmbedding(parsed);

      if (embedding) return embedding;

      await unlink(filename).catch(() => undefined);

      return undefined;
    } catch (error) {
      if (
        error instanceof Error &&
        "code" in error &&
        error.code === "ENOENT"
      ) {
        return undefined;
      }

      if (error instanceof SyntaxError) {
        await unlink(filename).catch(() => undefined);

        return undefined;
      }

      throw error;
    }
  };

  const embed = async ({
    inputs,
    provider,
    model,
    inputType,
    embedBatch,
  }: {
    inputs: string[];
    provider: string;
    model: string;
    inputType: EmbeddingInputType;
    embedBatch: EmbedBatch;
  }) => {
    const keys = inputs.map((input) =>
      createEmbeddingKey({ provider, model, inputType, input }),
    );
    const missingByKey = new Map<string, string>();

    for (const [index, key] of keys.entries()) {
      if (embeddingsByKey.has(key)) {
        cacheHits += 1;
        continue;
      }

      const cachedEmbedding = await readCachedEmbedding(key);

      if (cachedEmbedding) {
        embeddingsByKey.set(key, cachedEmbedding);
        cacheHits += 1;

        continue;
      }

      if (!missingByKey.has(key)) {
        missingByKey.set(key, inputs[index] ?? "");
      }
    }

    if (missingByKey.size > 0) {
      await mkdir(directory, { recursive: true });

      const missingEntries = [...missingByKey.entries()];
      const generatedEmbeddings = await embedBatch(
        missingEntries.map(([, input]) => input),
      );

      if (generatedEmbeddings.length !== missingEntries.length) {
        throw new Error(
          "Dense embedding provider returned a different vector count than requested",
        );
      }

      for (const [index, [key]] of missingEntries.entries()) {
        const generatedEmbedding = parseCachedEmbedding(
          generatedEmbeddings[index],
        );

        if (!generatedEmbedding) {
          throw new Error(
            "Dense embedding provider returned an invalid vector",
          );
        }

        const temporaryFilename = path.join(
          directory,
          `${key}.${process.pid}.${randomUUID()}.tmp`,
        );
        const cacheFilename = path.join(directory, `${key}.json`);

        await writeFile(
          temporaryFilename,
          `${JSON.stringify(generatedEmbedding)}\n`,
          "utf8",
        );

        try {
          await link(temporaryFilename, cacheFilename);

          embeddingsByKey.set(key, generatedEmbedding);
          cacheMisses += 1;
        } catch (error) {
          if (!(error instanceof Error) || !("code" in error)) {
            throw error;
          }

          if (error.code !== "EEXIST") {
            throw error;
          }

          const winningEmbedding = await readCachedEmbedding(key);

          if (!winningEmbedding) {
            throw new Error(
              "Concurrent dense embedding cache entry is invalid",
            );
          }
          embeddingsByKey.set(key, winningEmbedding);
          cacheHits += 1;
        } finally {
          await unlink(temporaryFilename).catch(() => undefined);
        }
      }
    }

    return keys.map((key) => {
      const embedding = embeddingsByKey.get(key);

      if (!embedding) {
        throw new Error("Dense embedding cache entry is missing");
      }

      return embedding;
    });
  };

  return {
    embed,
    getStats: () => ({ cacheHits, cacheMisses }),
  };
};

export { createDenseEmbeddingCache, fingerprintDenseEmbeddings };
