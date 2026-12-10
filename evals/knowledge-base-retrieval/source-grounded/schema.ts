import z from "zod";

const textSchema = z.string().trim().min(1);

const sourceBlockSchema = z
  .object({
    blockId: textSchema,
    type: z.enum(["PROSE", "CODE", "TABLE", "WARNING", "LIST", "OTHER"]),
    headingPath: z.array(textSchema),
    text: textSchema,
  })
  .strict();

const sourceDocumentSchema = z
  .object({
    documentId: textSchema,
    title: textSchema,
    canonicalUrl: z.string().url(),
    publisher: textSchema,
    sourceType: z.enum(["OFFICIAL_DOCS", "THIRD_PARTY"]),
    technology: textSchema,
    versions: z.array(textSchema),
    blocks: z.array(sourceBlockSchema).min(1),
  })
  .strict()
  .superRefine(({ blocks }, context) => {
    if (new Set(blocks.map(({ blockId }) => blockId)).size !== blocks.length) {
      context.addIssue({
        code: "custom",
        message: "Source block IDs must be unique within a document",
      });
    }
  });

const sourceFactSchema = z
  .object({
    factId: textSchema,
    description: textSchema,
    critical: z.boolean().default(false),
    evidenceGroups: z.array(z.array(textSchema).min(1)).min(1),
  })
  .strict();

const sourceRetrievalCaseSchema = z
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
      .strict()
      .default({}),
    requiredFacts: z.array(sourceFactSchema).min(1),
    tags: z.array(textSchema).min(1),
  })
  .strict();

type SourceDocument = z.infer<typeof sourceDocumentSchema>;
type SourceRetrievalCase = z.infer<typeof sourceRetrievalCaseSchema>;

export { sourceDocumentSchema, sourceRetrievalCaseSchema };
export type { SourceDocument, SourceRetrievalCase };
