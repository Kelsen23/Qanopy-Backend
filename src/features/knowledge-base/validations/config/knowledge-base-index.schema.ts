import { z } from "zod";

const knowledgeBaseIndexEnvSchema = z
  .object({
    KNOWLEDGE_BASE_CHUNK_TARGET_TOKENS: z.coerce
      .number()
      .int()
      .min(128)
      .max(8192)
      .default(512),
    KNOWLEDGE_BASE_CHUNK_OVERLAP_TOKENS: z.coerce
      .number()
      .int()
      .min(0)
      .default(64),
    KNOWLEDGE_BASE_EMBEDDING_BATCH_SIZE: z.coerce
      .number()
      .int()
      .min(1)
      .max(32)
      .default(32),
  })
  .superRefine((config, context) => {
    if (
      config.KNOWLEDGE_BASE_CHUNK_OVERLAP_TOKENS >=
      config.KNOWLEDGE_BASE_CHUNK_TARGET_TOKENS
    ) {
      context.addIssue({
        code: "custom",
        path: ["KNOWLEDGE_BASE_CHUNK_OVERLAP_TOKENS"],
        message: "Chunk overlap must be smaller than the chunk target",
      });
    }
  });

export { knowledgeBaseIndexEnvSchema };
