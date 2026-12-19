import z from "zod";

import {
  chunkingContentBlockSchema,
  chunkingContentTypeSchema,
  chunkingJudgeCriticalFailureSchema,
  chunkingJudgeDimensionJudgmentSchema,
  chunkingJudgeDimensionSchema,
  chunkingJudgeOverlapJudgmentSchema,
  chunkingJudgeResultSchema,
  chunkingJudgeScoreSchema,
} from "../shared/chunking-judge/schema.js";

const nonEmptyTextSchema = z.string().trim().min(1, "Text must not be empty");

const uniqueStrings = (name: string) =>
  z
    .array(nonEmptyTextSchema)
    .refine(
      (values) => new Set(values).size === values.length,
      `${name} must be unique`,
    );

const knowledgeBaseChunkingPurposeBuiltSourceSchema = z
  .object({
    kind: z.literal("PURPOSE_BUILT"),
    provenance: nonEmptyTextSchema.optional(),
    reference: nonEmptyTextSchema.optional(),
    license: nonEmptyTextSchema.optional(),
  })
  .strict();

const knowledgeBaseChunkingDocumentationSourceSchema = z
  .object({
    kind: z.literal("DOCUMENTATION_EXCERPT"),
    reference: nonEmptyTextSchema.optional(),
    license: nonEmptyTextSchema.optional(),
    provenance: nonEmptyTextSchema.optional(),
  })
  .strict();

const knowledgeBaseChunkingSourceSchema = z.discriminatedUnion("kind", [
  knowledgeBaseChunkingPurposeBuiltSourceSchema,
  knowledgeBaseChunkingDocumentationSourceSchema,
]);

const knowledgeBaseChunkingEvalInputSchema = z
  .object({
    documentId: nonEmptyTextSchema,
    title: nonEmptyTextSchema,
    blocks: z.array(chunkingContentBlockSchema),
  })
  .strict()
  .superRefine(({ blocks }, context) => {
    const blockIds = blocks.map(({ blockId }) => blockId);
    if (new Set(blockIds).size !== blockIds.length) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["blocks"],
        message: "Block IDs must be unique within a document",
      });
    }
  });

const knowledgeBaseChunkingEvalCaseSchema = z
  .object({
    id: nonEmptyTextSchema,
    description: nonEmptyTextSchema,
    input: knowledgeBaseChunkingEvalInputSchema,
    source: knowledgeBaseChunkingSourceSchema,
    tags: uniqueStrings("Case tags").min(1, "At least one tag is required"),
  })
  .strict();

const knowledgeBaseChunkingEvalCaseSetSchema = z
  .array(knowledgeBaseChunkingEvalCaseSchema)
  .superRefine((cases, context) => {
    const caseIds = new Set<string>();
    const documentIds = new Set<string>();

    cases.forEach(({ id, input }, index) => {
      if (caseIds.has(id)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: [index, "id"],
          message: `Duplicate case ID: ${id}`,
        });
      }
      if (documentIds.has(input.documentId)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: [index, "input", "documentId"],
          message: `Duplicate document ID: ${input.documentId}`,
        });
      }
      caseIds.add(id);
      documentIds.add(input.documentId);
    });
  });

const knowledgeBaseChunkingContentTypeSchema = chunkingContentTypeSchema;
const knowledgeBaseChunkingContentBlockSchema = chunkingContentBlockSchema;
const knowledgeBaseChunkingQualityScoreSchema = chunkingJudgeScoreSchema;
const knowledgeBaseChunkingDimensionSchema = chunkingJudgeDimensionSchema;
const knowledgeBaseChunkingDimensionJudgmentSchema =
  chunkingJudgeDimensionJudgmentSchema;
const knowledgeBaseChunkingOverlapJudgmentSchema =
  chunkingJudgeOverlapJudgmentSchema;
const knowledgeBaseChunkingCriticalFailureSchema =
  chunkingJudgeCriticalFailureSchema;
const knowledgeBaseChunkingJudgeResultSchema = chunkingJudgeResultSchema;

type KnowledgeBaseChunkingContentType = z.infer<
  typeof knowledgeBaseChunkingContentTypeSchema
>;
type KnowledgeBaseChunkingContentBlock = z.infer<
  typeof knowledgeBaseChunkingContentBlockSchema
>;
type KnowledgeBaseChunkingSource = z.infer<
  typeof knowledgeBaseChunkingSourceSchema
>;
type KnowledgeBaseChunkingEvalInput = z.infer<
  typeof knowledgeBaseChunkingEvalInputSchema
>;
type KnowledgeBaseChunkingEvalCase = z.infer<
  typeof knowledgeBaseChunkingEvalCaseSchema
>;
type KnowledgeBaseChunkingEvalCaseSet = z.infer<
  typeof knowledgeBaseChunkingEvalCaseSetSchema
>;
type KnowledgeBaseChunkingDimension = z.infer<
  typeof knowledgeBaseChunkingDimensionSchema
>;
type KnowledgeBaseChunkingDimensionJudgment = z.infer<
  typeof knowledgeBaseChunkingDimensionJudgmentSchema
>;
type KnowledgeBaseChunkingOverlapJudgment = z.infer<
  typeof knowledgeBaseChunkingOverlapJudgmentSchema
>;
type KnowledgeBaseChunkingCriticalFailure = z.infer<
  typeof knowledgeBaseChunkingCriticalFailureSchema
>;
type KnowledgeBaseChunkingJudgeResult = z.infer<
  typeof knowledgeBaseChunkingJudgeResultSchema
>;

export {
  knowledgeBaseChunkingContentBlockSchema,
  knowledgeBaseChunkingContentTypeSchema,
  knowledgeBaseChunkingEvalCaseSchema,
  knowledgeBaseChunkingEvalCaseSetSchema,
  knowledgeBaseChunkingEvalInputSchema,
  knowledgeBaseChunkingSourceSchema,
  knowledgeBaseChunkingQualityScoreSchema,
  knowledgeBaseChunkingDimensionSchema,
  knowledgeBaseChunkingDimensionJudgmentSchema,
  knowledgeBaseChunkingOverlapJudgmentSchema,
  knowledgeBaseChunkingCriticalFailureSchema,
  knowledgeBaseChunkingJudgeResultSchema,
};

export type {
  KnowledgeBaseChunkingContentBlock,
  KnowledgeBaseChunkingContentType,
  KnowledgeBaseChunkingEvalCase,
  KnowledgeBaseChunkingEvalCaseSet,
  KnowledgeBaseChunkingEvalInput,
  KnowledgeBaseChunkingSource,
  KnowledgeBaseChunkingDimension,
  KnowledgeBaseChunkingDimensionJudgment,
  KnowledgeBaseChunkingOverlapJudgment,
  KnowledgeBaseChunkingCriticalFailure,
  KnowledgeBaseChunkingJudgeResult,
};
