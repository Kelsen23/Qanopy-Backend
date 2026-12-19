import { AutoTokenizer } from "@huggingface/transformers";
import { encodingForModel, type TiktokenModel } from "js-tiktoken";

import { getLlmFeatureRoute } from "../llm-gateway.config.js";

type EmbeddingTokenizer = {
  encode: (text: string) => number[];
  decode: (tokens: number[]) => string;
};

let embeddingTokenizerPromise: Promise<EmbeddingTokenizer> | undefined;

const createEmbeddingTokenizer = async (): Promise<EmbeddingTokenizer> => {
  const route = getLlmFeatureRoute("embeddings").primary;

  if (route.provider === "voyage") {
    const tokenizer = await AutoTokenizer.from_pretrained(
      `voyageai/${route.model}`,
    );

    return {
      encode: (text) => tokenizer.encode(text, { add_special_tokens: false }),
      decode: (tokens) =>
        tokenizer.decode(tokens, {
          clean_up_tokenization_spaces: false,
          skip_special_tokens: true,
        }),
    };
  }

  if (route.provider === "openai") {
    const encoding = encodingForModel(route.model as TiktokenModel);

    return {
      encode: (text) => Array.from(encoding.encode(text)),
      decode: (tokens) => encoding.decode(tokens),
    };
  }

  throw new Error(
    `Embedding tokenization does not support the ${route.provider} provider`,
  );
};

const loadEmbeddingTokenizer = async () => {
  if (!embeddingTokenizerPromise) {
    embeddingTokenizerPromise = createEmbeddingTokenizer().catch((error) => {
      embeddingTokenizerPromise = undefined;
      throw error;
    });
  }

  return embeddingTokenizerPromise;
};

export { loadEmbeddingTokenizer };
export type { EmbeddingTokenizer };
