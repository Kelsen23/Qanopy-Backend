import { AutoTokenizer } from "@huggingface/transformers";
import { encodingForModel, type TiktokenModel } from "js-tiktoken";

import { getLlmFeatureRoute } from "../../../infrastructure/llm-gateway/llm-gateway.config.js";

type KnowledgeBaseTokenizer = {
  encode: (text: string) => number[];
  decode: (tokens: number[]) => string;
};

let tokenizerPromise: Promise<KnowledgeBaseTokenizer> | undefined;

const createKnowledgeBaseTokenizer = async () => {
  const route = getLlmFeatureRoute("embeddings").primary;

  if (route.provider === "voyage") {
    const tokenizer = await AutoTokenizer.from_pretrained(
      `voyageai/${route.model}`,
    );

    return {
      encode: (text: string) =>
        tokenizer.encode(text, { add_special_tokens: false }),
      decode: (tokens: number[]) =>
        tokenizer.decode(tokens, {
          clean_up_tokenization_spaces: false,
          skip_special_tokens: true,
        }),
    };
  }

  if (route.provider === "openai") {
    const encoding = encodingForModel(route.model as TiktokenModel);

    return {
      encode: (text: string) => Array.from(encoding.encode(text)),
      decode: (tokens: number[]) => encoding.decode(tokens),
    };
  }

  throw new Error(
    `Knowledge Base chunking does not support the ${route.provider} tokenizer`,
  );
};

const loadKnowledgeBaseTokenizer = async () => {
  if (!tokenizerPromise) {
    tokenizerPromise = createKnowledgeBaseTokenizer().catch((error) => {
      tokenizerPromise = undefined;
      throw error;
    });
  }

  return tokenizerPromise;
};

export { loadKnowledgeBaseTokenizer };
export type { KnowledgeBaseTokenizer };
