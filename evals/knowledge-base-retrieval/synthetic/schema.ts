import z from "zod";

const textSchema = z.string().trim().min(1);
const uniqueTextArraySchema = z
  .array(textSchema)
  .refine((values) => new Set(values).size === values.length);

const sourceTypeSchema = z.enum(["OFFICIAL_DOCS", "THIRD_PARTY"]);

const corpusPassageSchema = z
  .object({
    chunkId: textSchema,
    chunkIndex: z.number().int().nonnegative(),
    documentId: textSchema,
    revisionId: textSchema,
    title: textSchema,
    canonicalUrl: z.string().url(),
    publisher: textSchema,
    sourceType: sourceTypeSchema,
    technology: textSchema,
    versions: uniqueTextArraySchema,
    headingPath: z.array(textSchema),
    contentType: z.enum(["PROSE", "CODE", "TABLE", "WARNING", "LIST", "OTHER"]),
    text: textSchema,
  })
  .strict();

const corpusSchema = z
  .array(corpusPassageSchema)
  .min(1)
  .superRefine((passages, context) => {
    const seenPositions = new Set<string>();
    if (
      new Set(passages.map(({ chunkId }) => chunkId)).size !== passages.length
    ) {
      context.addIssue({
        code: "custom",
        message: "Corpus chunk IDs must be unique",
      });
    }

    for (const [index, passage] of passages.entries()) {
      const position = JSON.stringify([
        passage.documentId,
        passage.revisionId,
        passage.chunkIndex,
      ]);
      if (seenPositions.has(position)) {
        context.addIssue({
          code: "custom",
          path: [index, "chunkIndex"],
          message: "Chunk indexes must be unique within a document revision",
        });
      }
      seenPositions.add(position);
    }
  });

const retrievalRelevanceGradeSchema = z.union([
  z.literal(0),
  z.literal(1),
  z.literal(2),
  z.literal(3),
]);

const retrievalRelevanceSchema = z
  .object({
    chunkId: textSchema,
    grade: retrievalRelevanceGradeSchema,
  })
  .strict();

const retrievalCaseSchema = z
  .object({
    id: textSchema,
    description: textSchema,
    query: textSchema,
    filters: z
      .object({
        technology: textSchema.optional(),
        version: textSchema.optional(),
        sourceType: z.enum(["OFFICIAL_DOCS", "THIRD_PARTY", "BOTH"]).optional(),
      })
      .strict(),
    relevant: z.array(retrievalRelevanceSchema).min(1),
    tags: uniqueTextArraySchema.min(1),
  })
  .strict()
  .superRefine(({ relevant }, context) => {
    if (
      new Set(relevant.map(({ chunkId }) => chunkId)).size !== relevant.length
    ) {
      context.addIssue({
        code: "custom",
        path: ["relevant"],
        message: "Relevant chunk IDs must be unique within a case",
      });
    }
    if (!relevant.some(({ grade }) => grade >= 2)) {
      context.addIssue({
        code: "custom",
        path: ["relevant"],
        message: "Each case must have at least one relevant passage",
      });
    }
  });

const retrievalCasesSchema = z
  .array(retrievalCaseSchema)
  .superRefine((cases, context) => {
    if (new Set(cases.map(({ id }) => id)).size !== cases.length) {
      context.addIssue({
        code: "custom",
        message: "Retrieval case IDs must be unique",
      });
    }
  });

export {
  corpusSchema,
  corpusPassageSchema,
  retrievalCaseSchema,
  retrievalCasesSchema,
  retrievalRelevanceGradeSchema,
};
export type CorpusPassage = z.infer<typeof corpusPassageSchema>;
export type RetrievalCase = z.infer<typeof retrievalCaseSchema>;
