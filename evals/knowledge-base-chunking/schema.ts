import z from "zod";

const nonEmptyTextSchema = z.string().trim().min(1, "Text must not be empty");

const uniqueStrings = (name: string) =>
  z
    .array(nonEmptyTextSchema)
    .refine(
      (values) => new Set(values).size === values.length,
      `${name} must be unique`,
    );

const knowledgeBaseChunkingContentTypeSchema = z.enum([
  "PROSE",
  "CODE",
  "TABLE",
  "WARNING",
  "LIST",
  "OTHER",
]);

const knowledgeBaseChunkingContentBlockSchema = z
  .object({
    blockId: nonEmptyTextSchema,
    type: knowledgeBaseChunkingContentTypeSchema,
    headingPath: z.array(nonEmptyTextSchema),
    text: z.string(),
  })
  .strict();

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
    blocks: z.array(knowledgeBaseChunkingContentBlockSchema),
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

const knowledgeBaseChunkingQualityScoreSchema = z.union([
  z.literal(0),
  z.literal(1),
  z.literal(2),
  z.literal(3),
]);

const knowledgeBaseChunkingDimensionSchema = z.enum([
  "meaningAndContentPreservation",
  "boundaryCoherence",
  "contextSufficiency",
  "structureHandling",
  "overlapUsefulness",
  "semanticFocus",
]);

const knowledgeBaseChunkingDimensionJudgmentSchema = z
  .object({
    score: knowledgeBaseChunkingQualityScoreSchema,
    evidence: nonEmptyTextSchema.max(600),
    chunkIndices: z.array(z.number().int().nonnegative()),
    sourceBlockIds: uniqueStrings("Source block IDs"),
  })
  .strict()
  .superRefine(({ chunkIndices }, context) => {
    if (new Set(chunkIndices).size !== chunkIndices.length) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["chunkIndices"],
        message: "Chunk indices must be unique",
      });
    }
  });

const knowledgeBaseChunkingOverlapJudgmentSchema = z
  .object({
    score: knowledgeBaseChunkingQualityScoreSchema.nullable(),
    evidence: nonEmptyTextSchema.max(600),
    chunkIndices: z.array(z.number().int().nonnegative()),
    sourceBlockIds: uniqueStrings("Source block IDs"),
    notApplicableReason: nonEmptyTextSchema.max(300).nullable(),
  })
  .strict()
  .superRefine(({ score, notApplicableReason, chunkIndices }, context) => {
    if (new Set(chunkIndices).size !== chunkIndices.length) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["chunkIndices"],
        message: "Chunk indices must be unique",
      });
    }

    if (score === null && notApplicableReason === null) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["notApplicableReason"],
        message: "A not-applicable judgment requires a reason",
      });
    }

    if (score !== null && notApplicableReason !== null) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["notApplicableReason"],
        message: "A not-applicable reason requires a NOT_APPLICABLE score",
      });
    }
  });

const knowledgeBaseChunkingCriticalFailureSchema = z
  .object({
    dimension: knowledgeBaseChunkingDimensionSchema,
    finding: nonEmptyTextSchema.max(600),
    chunkIndices: z.array(z.number().int().nonnegative()),
    sourceBlockIds: uniqueStrings("Source block IDs"),
  })
  .strict()
  .superRefine(({ chunkIndices, sourceBlockIds }, context) => {
    if (new Set(chunkIndices).size !== chunkIndices.length) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["chunkIndices"],
        message: "Chunk indices must be unique",
      });
    }

    if (chunkIndices.length === 0 && sourceBlockIds.length === 0) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "A critical failure must reference a chunk or source block",
      });
    }
  });

const knowledgeBaseChunkingJudgeResultSchema = z
  .object({
    dimensions: z
      .object({
        meaningAndContentPreservation:
          knowledgeBaseChunkingDimensionJudgmentSchema,
        boundaryCoherence: knowledgeBaseChunkingDimensionJudgmentSchema,
        contextSufficiency: knowledgeBaseChunkingDimensionJudgmentSchema,
        structureHandling: knowledgeBaseChunkingDimensionJudgmentSchema,
        overlapUsefulness: knowledgeBaseChunkingOverlapJudgmentSchema,
        semanticFocus: knowledgeBaseChunkingDimensionJudgmentSchema,
      })
      .strict(),
    criticalFailures: z.array(knowledgeBaseChunkingCriticalFailureSchema),
  })
  .strict();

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
