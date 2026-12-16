import z from "zod";

const nonEmptyTextSchema = z.string().trim().min(1, "Text must not be empty");
const uniqueStrings = (name: string) =>
  z
    .array(nonEmptyTextSchema)
    .refine(
      (values) => new Set(values).size === values.length,
      `${name} must be unique`,
    );

const chunkingContentTypeSchema = z.enum([
  "PROSE",
  "CODE",
  "TABLE",
  "WARNING",
  "LIST",
  "OTHER",
]);

const chunkingContentBlockSchema = z
  .object({
    blockId: nonEmptyTextSchema,
    type: chunkingContentTypeSchema,
    headingPath: z.array(nonEmptyTextSchema),
    text: z.string(),
    language: nonEmptyTextSchema.optional(),
  })
  .strict();

const chunkingCodeFragmentSchema = z
  .object({
    blockId: nonEmptyTextSchema,
    language: nonEmptyTextSchema.optional(),
    startOffset: z.number().int().nonnegative(),
    endOffset: z.number().int().nonnegative(),
    fragmentIndex: z.number().int().positive(),
    fragmentCount: z.number().int().positive(),
  })
  .strict()
  .refine(
    ({ startOffset, endOffset }) => startOffset <= endOffset,
    "Code fragment start offset must not exceed its end offset",
  )
  .refine(
    ({ fragmentIndex, fragmentCount }) => fragmentIndex <= fragmentCount,
    "Code fragment index must not exceed its fragment count",
  );

const chunkingJudgeDimensionSchema = z.enum([
  "meaningAndContentPreservation",
  "boundaryCoherence",
  "contextSufficiency",
  "structureHandling",
  "overlapUsefulness",
  "semanticFocus",
]);

const chunkingJudgeScoreSchema = z.union([
  z.literal(0),
  z.literal(1),
  z.literal(2),
  z.literal(3),
]);

const chunkingJudgeDimensionJudgmentSchema = z
  .object({
    score: chunkingJudgeScoreSchema,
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

const chunkingJudgeOverlapJudgmentSchema = z
  .object({
    score: chunkingJudgeScoreSchema.nullable(),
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
        message: "A not-applicable reason requires a null score",
      });
    }
  });

const chunkingJudgeCriticalFailureSchema = z
  .object({
    dimension: chunkingJudgeDimensionSchema,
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

const chunkingJudgeResultSchema = z
  .object({
    dimensions: z
      .object({
        meaningAndContentPreservation: chunkingJudgeDimensionJudgmentSchema,
        boundaryCoherence: chunkingJudgeDimensionJudgmentSchema,
        contextSufficiency: chunkingJudgeDimensionJudgmentSchema,
        structureHandling: chunkingJudgeDimensionJudgmentSchema,
        overlapUsefulness: chunkingJudgeOverlapJudgmentSchema,
        semanticFocus: chunkingJudgeDimensionJudgmentSchema,
      })
      .strict(),
    criticalFailures: z.array(chunkingJudgeCriticalFailureSchema),
  })
  .strict();

const chunkingJudgeInputSchema = z
  .object({
    sourceDocument: z
      .object({
        documentId: nonEmptyTextSchema,
        title: nonEmptyTextSchema,
        blocks: z.array(chunkingContentBlockSchema),
      })
      .strict(),
    chunks: z.array(
      z
        .object({
          chunkIndex: z.number().int().nonnegative(),
          // Preserve whitespace: code fragment offsets are measured against the
          // exact source block, and trimming would corrupt those spans.
          text: z.string().min(1, "Text must not be empty"),
          embeddingInput: z
            .string()
            .min(1, "Embedding input must not be empty"),
          prefix: z.string(),
          headingPath: z.array(nonEmptyTextSchema),
          contentType: chunkingContentTypeSchema,
          sharedTextWithPrevious: z.string().nullable(),
          codeFragment: chunkingCodeFragmentSchema.optional(),
        })
        .strict(),
    ),
  })
  .strict()
  .superRefine(({ sourceDocument, chunks }, context) => {
    const sourceBlocks = new Map(
      sourceDocument.blocks.map((block) => [block.blockId, block]),
    );
    const fragmentIndicesByBlock = new Map<string, number[]>();
    const fragmentCountsByBlock = new Map<string, number>();

    chunks.forEach((chunk, index) => {
      if (chunk.chunkIndex !== index) {
        context.addIssue({
          code: "custom",
          path: ["chunks", index, "chunkIndex"],
          message: "Chunk indices must be contiguous and match their order",
        });
      }
      if (chunk.embeddingInput !== `${chunk.prefix}${chunk.text}`) {
        context.addIssue({
          code: "custom",
          path: ["chunks", index, "embeddingInput"],
          message:
            "Embedding input must equal the prefix followed by chunk text",
        });
      }
      if (index === 0 && chunk.sharedTextWithPrevious !== null) {
        context.addIssue({
          code: "custom",
          path: ["chunks", index, "sharedTextWithPrevious"],
          message: "The first chunk cannot overlap a previous chunk",
        });
      }
      if (index > 0 && chunk.sharedTextWithPrevious) {
        const previousText = chunks[index - 1].text;
        if (
          !previousText.endsWith(chunk.sharedTextWithPrevious) ||
          !chunk.text.startsWith(chunk.sharedTextWithPrevious)
        ) {
          context.addIssue({
            code: "custom",
            path: ["chunks", index, "sharedTextWithPrevious"],
            message: "Overlap metadata must match adjacent chunk text",
          });
        }
      }

      const codeFragment = chunk.codeFragment;
      if (!codeFragment) return;

      const sourceBlock = sourceBlocks.get(codeFragment.blockId);
      if (
        !sourceBlock ||
        sourceBlock.type !== "CODE" ||
        chunk.contentType !== "CODE"
      ) {
        context.addIssue({
          code: "custom",
          path: ["chunks", index, "codeFragment", "blockId"],
          message: "Code fragment must reference a code source block",
        });
        return;
      }

      if (
        codeFragment.endOffset > sourceBlock.text.length ||
        sourceBlock.text.slice(
          codeFragment.startOffset,
          codeFragment.endOffset,
        ) !== chunk.text
      ) {
        context.addIssue({
          code: "custom",
          path: ["chunks", index, "codeFragment"],
          message: "Code fragment text must exactly match its source span",
        });
      }

      if (
        codeFragment.language !== undefined &&
        sourceBlock.language !== undefined &&
        codeFragment.language !== sourceBlock.language
      ) {
        context.addIssue({
          code: "custom",
          path: ["chunks", index, "codeFragment", "language"],
          message: "Code fragment language must match its source block",
        });
      }

      const fragmentIndices =
        fragmentIndicesByBlock.get(codeFragment.blockId) ?? [];
      fragmentIndices.push(codeFragment.fragmentIndex);
      fragmentIndicesByBlock.set(codeFragment.blockId, fragmentIndices);
      const existingFragmentCount = fragmentCountsByBlock.get(
        codeFragment.blockId,
      );
      if (
        existingFragmentCount !== undefined &&
        existingFragmentCount !== codeFragment.fragmentCount
      ) {
        context.addIssue({
          code: "custom",
          path: ["chunks", index, "codeFragment", "fragmentCount"],
          message: "Fragments from one code block must use the same count",
        });
      }
      fragmentCountsByBlock.set(
        codeFragment.blockId,
        codeFragment.fragmentCount,
      );
    });

    for (const [blockId, fragmentIndices] of fragmentIndicesByBlock) {
      if (fragmentIndices.length !== fragmentCountsByBlock.get(blockId)) {
        context.addIssue({
          code: "custom",
          path: ["chunks"],
          message: `Code fragments for ${blockId} must include every source fragment`,
        });
      }
      const expectedIndices = Array.from(
        { length: fragmentIndices.length },
        (_, index) => index + 1,
      );
      if (
        fragmentIndices.some(
          (fragmentIndex, index) => fragmentIndex !== expectedIndices[index],
        )
      ) {
        context.addIssue({
          code: "custom",
          path: ["chunks"],
          message: `Code fragments for ${blockId} must appear in source order`,
        });
      }
    }
  });

const preparedChunkingJudgeCaseSchema = z
  .object({
    caseId: nonEmptyTextSchema,
    description: nonEmptyTextSchema,
    tags: z.array(nonEmptyTextSchema),
    judgeInput: chunkingJudgeInputSchema,
  })
  .strict();

const chunkingJudgeLlmMetadataSchema = z
  .object({
    feature: nonEmptyTextSchema,
    provider: z.enum(["openai", "anthropic", "openrouter", "voyage"]),
    model: nonEmptyTextSchema,
    fallbackUsed: z.boolean(),
    promptHash: z.string().regex(/^[a-f0-9]{64}$/),
    latencyMs: z.number().nonnegative(),
    usage: z
      .object({
        inputTokens: z.number().nonnegative().optional(),
        outputTokens: z.number().nonnegative().optional(),
        totalTokens: z.number().nonnegative().optional(),
        cacheReadTokens: z.number().nonnegative().optional(),
        cacheCreationTokens: z.number().nonnegative().optional(),
      })
      .strict(),
    cost: z
      .object({
        providerReportedUsd: z.number().nonnegative().optional(),
        estimatedUsd: z.number().nonnegative().optional(),
      })
      .strict(),
    cacheHit: z.boolean().optional(),
    routedModel: nonEmptyTextSchema.optional(),
  })
  .strict();

const chunkingJudgeCaseResultSchema = z.discriminatedUnion("status", [
  z
    .object({
      caseId: nonEmptyTextSchema,
      status: z.literal("COMPLETED"),
      result: chunkingJudgeResultSchema,
      metadata: chunkingJudgeLlmMetadataSchema,
    })
    .strict(),
  z
    .object({
      caseId: nonEmptyTextSchema,
      status: z.literal("FAILED"),
      error: nonEmptyTextSchema,
    })
    .strict(),
]);

type ChunkingContentType = z.infer<typeof chunkingContentTypeSchema>;
type ChunkingContentBlock = z.infer<typeof chunkingContentBlockSchema>;
type ChunkingJudgeInput = z.infer<typeof chunkingJudgeInputSchema>;
type ChunkingJudgeResult = z.infer<typeof chunkingJudgeResultSchema>;
type ChunkingJudgeDimension = z.infer<typeof chunkingJudgeDimensionSchema>;
type PreparedChunkingJudgeCase = z.infer<
  typeof preparedChunkingJudgeCaseSchema
>;
type ChunkingJudgeCaseResult = z.infer<typeof chunkingJudgeCaseResultSchema>;

export {
  chunkingContentBlockSchema,
  chunkingContentTypeSchema,
  chunkingJudgeCaseResultSchema,
  chunkingJudgeCriticalFailureSchema,
  chunkingJudgeDimensionSchema,
  chunkingJudgeDimensionJudgmentSchema,
  chunkingJudgeInputSchema,
  chunkingJudgeOverlapJudgmentSchema,
  preparedChunkingJudgeCaseSchema,
  chunkingJudgeResultSchema,
  chunkingJudgeScoreSchema,
  chunkingJudgeLlmMetadataSchema,
};
export type {
  ChunkingContentBlock,
  ChunkingContentType,
  ChunkingJudgeDimension,
  ChunkingJudgeCaseResult,
  ChunkingJudgeInput,
  ChunkingJudgeResult,
  PreparedChunkingJudgeCase,
};
