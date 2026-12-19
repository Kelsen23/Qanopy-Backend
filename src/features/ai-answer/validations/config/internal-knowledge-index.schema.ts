import { z } from "zod";

const internalKnowledgeIndexEnvSchema = z
  .object({
    AI_ANSWER_INTERNAL_KNOWLEDGE_CHUNK_TARGET_TOKENS: z.coerce
      .number()
      .int()
      .min(128)
      .max(8192)
      .default(512),
    AI_ANSWER_INTERNAL_KNOWLEDGE_CHUNK_OVERLAP_TOKENS: z.coerce
      .number()
      .int()
      .min(0)
      .default(32),
    AI_ANSWER_INTERNAL_KNOWLEDGE_EMBEDDING_BATCH_SIZE: z.coerce
      .number()
      .int()
      .min(1)
      .max(32)
      .default(32),
  })
  .superRefine((config, context) => {
    if (
      config.AI_ANSWER_INTERNAL_KNOWLEDGE_CHUNK_OVERLAP_TOKENS >=
      config.AI_ANSWER_INTERNAL_KNOWLEDGE_CHUNK_TARGET_TOKENS
    ) {
      context.addIssue({
        code: "custom",
        path: ["AI_ANSWER_INTERNAL_KNOWLEDGE_CHUNK_OVERLAP_TOKENS"],
        message: "Chunk overlap must be smaller than the chunk target",
      });
    }
  });

export { internalKnowledgeIndexEnvSchema };
