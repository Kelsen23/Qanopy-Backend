import { z } from "zod";

const MAX_INTERNAL_KNOWLEDGE_SEARCH_QUERY_LENGTH = 400;
const MAX_INTERNAL_KNOWLEDGE_SEARCH_RESULTS = 10;

const internalKnowledgeSearchToolInputSchema = z
  .object({
    query: z
      .string()
      .trim()
      .min(1)
      .max(MAX_INTERNAL_KNOWLEDGE_SEARCH_QUERY_LENGTH),
  })
  .strict();

const internalKnowledgeSearchExecutionInputSchema = z
  .object({
    query: internalKnowledgeSearchToolInputSchema.shape.query,
    sourceQuestionId: z.string().min(1),
    sourceQuestionVersion: z.number().int().positive(),
    retrievalVersion: z.string().min(1),
    retrievalMethod: z.enum([
      "bm25-v1",
      "dense-v1",
      "dense-bm25-rrf-v1",
      "cross-encoder-v1",
      "full-answer-v1",
    ]),
    relevanceThreshold: z.number().finite(),
    remainingEvidenceTokens: z.number().int().nonnegative(),
    resultLimit: z
      .number()
      .int()
      .min(1)
      .max(MAX_INTERNAL_KNOWLEDGE_SEARCH_RESULTS)
      .optional(),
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

const internalKnowledgeSearchEvidenceSchema = z
  .object({
    questionId: z.string().min(1),
    questionVersion: z.number().int().positive(),
    aiAnswerId: z.string().min(1),
    aiAnswerVersion: z.number().int().positive(),
    chunkId: z.string().min(1),
    chunkIndex: z.number().int().nonnegative(),
    headingPath: z.array(z.string()),
    contextChunkIds: z.array(z.string().min(1)).optional(),
    similarQuestionRank: z.number().int().positive(),
    similarQuestionScore: z.number().finite(),
    text: z.string().min(1),
    score: z.number().finite(),
    relevanceScore: z.number().finite().optional(),
  })
  .strict();

const internalKnowledgeSearchAdapterResultSchema = z.discriminatedUnion(
  "status",
  [
    z
      .object({
        status: z.literal("SEARCH_COMPLETE"),
        evidence: z
          .array(internalKnowledgeSearchEvidenceSchema)
          .min(1)
          .max(MAX_INTERNAL_KNOWLEDGE_SEARCH_RESULTS),
        evidenceTokensUsed: z.number().int().nonnegative(),
        retrievedAt: z.string().datetime(),
        retrievalMethod: z.enum([
          "bm25-v1",
          "dense-v1",
          "dense-bm25-rrf-v1",
          "cross-encoder-v1",
          "full-answer-v1",
        ]),
      })
      .strict(),
    ...(
      [
        "INVALID_ARGUMENTS",
        "NO_RESULTS",
        "SIMILAR_QUESTIONS_UNAVAILABLE",
        "BUDGET_EXHAUSTED",
        "TOKENIZATION_UNAVAILABLE",
        "RETRIEVAL_UNAVAILABLE",
      ] as const
    ).map((status) =>
      z
        .object({ status: z.literal(status), message: z.string().min(1) })
        .strict(),
    ),
  ],
);

const internalKnowledgeSearchToolExecutionResultSchema = z.union([
  internalKnowledgeSearchToolResultSchema,
  internalKnowledgeSearchAdapterResultSchema,
]);

export {
  MAX_INTERNAL_KNOWLEDGE_SEARCH_QUERY_LENGTH,
  MAX_INTERNAL_KNOWLEDGE_SEARCH_RESULTS,
  internalKnowledgeSearchAdapterResultSchema,
  internalKnowledgeSearchExecutionInputSchema,
  internalKnowledgeSearchEvidenceSchema,
  internalKnowledgeSearchToolInputSchema,
  internalKnowledgeSearchToolResultSchema,
  internalKnowledgeSearchToolExecutionResultSchema,
};
export type InternalKnowledgeSearchToolInput = z.infer<
  typeof internalKnowledgeSearchToolInputSchema
>;
export type InternalKnowledgeSearchExecutionInput = z.infer<
  typeof internalKnowledgeSearchExecutionInputSchema
>;
export type InternalKnowledgeSearchToolResult = z.infer<
  typeof internalKnowledgeSearchToolResultSchema
>;
export type InternalKnowledgeSearchAdapterResult = z.infer<
  typeof internalKnowledgeSearchAdapterResultSchema
>;
export type InternalKnowledgeSearchToolExecutionResult = z.infer<
  typeof internalKnowledgeSearchToolExecutionResultSchema
>;
