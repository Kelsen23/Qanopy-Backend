import { z } from "zod";

const MAX_INTERNAL_KNOWLEDGE_SEARCH_QUERY_LENGTH = 400;

const internalKnowledgeSearchToolInputSchema = z
  .object({
    query: z
      .string()
      .trim()
      .min(1)
      .max(MAX_INTERNAL_KNOWLEDGE_SEARCH_QUERY_LENGTH),
  })
  .strict();

const internalKnowledgeSearchToolResultSchema = z.discriminatedUnion("status", [
  z
    .object({
      status: z.literal("READY"),
      remainingCalls: z.number().int().nonnegative(),
      remainingEvidenceTokens: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      status: z.literal("LIMITS_DRAINED"),
      drainedLimits: z.array(z.enum(["calls", "evidence_tokens"])).min(1),
      message: z.string().min(1),
    })
    .strict(),
  z
    .object({
      status: z.literal("INVALID_ARGUMENTS"),
      message: z.string().min(1),
    })
    .strict(),
]);

export {
  MAX_INTERNAL_KNOWLEDGE_SEARCH_QUERY_LENGTH,
  internalKnowledgeSearchToolInputSchema,
  internalKnowledgeSearchToolResultSchema,
};
export type InternalKnowledgeSearchToolInput = z.infer<
  typeof internalKnowledgeSearchToolInputSchema
>;
export type InternalKnowledgeSearchToolResult = z.infer<
  typeof internalKnowledgeSearchToolResultSchema
>;
