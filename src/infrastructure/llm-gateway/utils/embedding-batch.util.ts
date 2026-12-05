type EmbeddingBatchItem = {
  index?: number;
  embedding?: unknown;
};

const orderEmbeddingBatch = (
  provider: string,
  items: EmbeddingBatchItem[],
  expectedLength: number,
) => {
  if (
    items.length !== expectedLength ||
    items.some(({ index }) => !Number.isInteger(index))
  ) {
    throw new Error(`${provider} returned an incomplete embedding batch`);
  }

  const orderedItems = [...items].sort(
    (left, right) => left.index! - right.index!,
  );

  if (
    orderedItems.some(({ index }, expectedIndex) => index !== expectedIndex)
  ) {
    throw new Error(`${provider} returned invalid embedding indexes`);
  }

  return orderedItems.map(({ embedding }) => {
    if (
      !Array.isArray(embedding) ||
      embedding.length === 0 ||
      embedding.some(
        (value) => typeof value !== "number" || !Number.isFinite(value),
      )
    ) {
      throw new Error(`${provider} returned an invalid embedding vector`);
    }

    return embedding as number[];
  });
};

export { orderEmbeddingBatch };
