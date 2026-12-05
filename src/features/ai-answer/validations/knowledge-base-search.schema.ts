import { z } from "zod";

const MAX_KNOWLEDGE_BASE_SEARCH_QUERY_LENGTH = 400;
const MAX_KNOWLEDGE_BASE_FILTER_VALUE_LENGTH = 100;
const MAX_KNOWLEDGE_BASE_SEARCH_RESULTS = 10;

const knowledgeBaseSearchToolInputSchema = z
  .object({
    query: z.string().trim().min(1).max(MAX_KNOWLEDGE_BASE_SEARCH_QUERY_LENGTH),
    filters: z
      .object({
        technology: z
          .string()
          .trim()
          .min(1)
          .max(MAX_KNOWLEDGE_BASE_FILTER_VALUE_LENGTH)
          .optional(),
        version: z
          .string()
          .trim()
          .min(1)
          .max(MAX_KNOWLEDGE_BASE_FILTER_VALUE_LENGTH)
          .optional(),
        sourceType: z.enum(["OFFICIAL_DOCS", "THIRD_PARTY", "BOTH"]).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

const knowledgeBaseSearchEvidenceSchema = z
  .object({
    evidenceId: z.string().min(1),
    chunkId: z.string().min(1),
    text: z.string().min(1),
    title: z.string(),
    canonicalUrl: z.string().url(),
    publisher: z.string(),
    sourceType: z.enum(["OFFICIAL_DOCS", "THIRD_PARTY"]),
    technology: z.string().optional(),
    versions: z.array(z.string()),
    headingPath: z.array(z.string()),
  })
  .strict();

const knowledgeBaseSearchToolResultSchema = z.discriminatedUnion("status", [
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

const knowledgeBaseSearchAdapterResultSchema = z.discriminatedUnion("status", [
  z
    .object({
      status: z.literal("SEARCH_COMPLETE"),
      evidence: z
        .array(knowledgeBaseSearchEvidenceSchema)
        .min(1)
        .max(MAX_KNOWLEDGE_BASE_SEARCH_RESULTS),
      evidenceTokensUsed: z.number().int().nonnegative(),
      retrievedAt: z.string().datetime(),
    })
    .strict(),
  z
    .object({
      status: z.literal("NO_RESULTS"),
      message: z.string().min(1),
    })
    .strict(),
  z
    .object({
      status: z.literal("BUDGET_EXHAUSTED"),
      message: z.string().min(1),
    })
    .strict(),
  z
    .object({
      status: z.literal("INVALID_ARGUMENTS"),
      message: z.string().min(1),
    })
    .strict(),
  z
    .object({
      status: z.literal("INDEX_UNAVAILABLE"),
      message: z.string().min(1),
      retryable: z.boolean(),
    })
    .strict(),
  z
    .object({
      status: z.literal("RETRIEVAL_UNAVAILABLE"),
      message: z.string().min(1),
      retryable: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      status: z.literal("TOKENIZATION_UNAVAILABLE"),
      message: z.string().min(1),
    })
    .strict(),
]);

const knowledgeBaseSearchToolExecutionResultSchema = z.union([
  knowledgeBaseSearchToolResultSchema,
  knowledgeBaseSearchAdapterResultSchema,
]);

export {
  MAX_KNOWLEDGE_BASE_SEARCH_QUERY_LENGTH,
  MAX_KNOWLEDGE_BASE_SEARCH_RESULTS,
  knowledgeBaseSearchAdapterResultSchema,
  knowledgeBaseSearchEvidenceSchema,
  knowledgeBaseSearchToolExecutionResultSchema,
  knowledgeBaseSearchToolInputSchema,
  knowledgeBaseSearchToolResultSchema,
};
export type KnowledgeBaseSearchToolInput = z.infer<
  typeof knowledgeBaseSearchToolInputSchema
>;
export type KnowledgeBaseSearchToolResult = z.infer<
  typeof knowledgeBaseSearchToolResultSchema
>;
export type KnowledgeBaseSearchAdapterResult = z.infer<
  typeof knowledgeBaseSearchAdapterResultSchema
>;
export type KnowledgeBaseSearchToolExecutionResult = z.infer<
  typeof knowledgeBaseSearchToolExecutionResultSchema
>;
export type KnowledgeBaseSearchEvidence = z.infer<
  typeof knowledgeBaseSearchEvidenceSchema
>;
