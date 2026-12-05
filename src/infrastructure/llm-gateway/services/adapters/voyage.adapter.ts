import { createRequire } from "module";

import type {
  LLMAdapter,
  LLMAdapterEmbeddingBatchOptions,
} from "../llm-gateway.types.js";

import { getProviderCapabilities } from "../llm-gateway.capabilities.js";

import { orderEmbeddingBatch } from "../../utils/embedding-batch.util.js";

const require = createRequire(import.meta.url);
const { VoyageAIClient: voyageAiClient } = require("voyageai");

const voyageAdapter: LLMAdapter = {
  capabilities: getProviderCapabilities("voyage"),

  embed: async ({ apiKey, route, input, inputType }) => {
    const client = new voyageAiClient({ apiKey });

    const response = await client.embed({
      input,
      model: route.model,
      inputType: inputType ?? "query",
    });

    const embedding = response.data?.[0]?.embedding;

    if (!Array.isArray(embedding) || embedding.length === 0) {
      throw new Error("Failed to generate embedding: no embedding returned");
    }

    return {
      text: "",
      embedding,
      usage: {
        totalTokens: response.usage?.totalTokens,
      },
    };
  },

  embedBatch: async ({
    apiKey,
    route,
    input,
    inputType,
  }: LLMAdapterEmbeddingBatchOptions) => {
    const client = new voyageAiClient({ apiKey });

    const response = await client.embed({
      input,
      model: route.model,
      inputType: inputType ?? "query",
    });
    const embeddings = orderEmbeddingBatch(
      "Voyage",
      response.data ?? [],
      input.length,
    );

    return {
      text: "",
      embeddings,
      usage: {
        totalTokens: response.usage?.totalTokens,
      },
    };
  },
};

export default voyageAdapter;
