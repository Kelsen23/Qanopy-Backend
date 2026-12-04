import z from "zod";

const nonEmptyTextSchema = z.string().trim().min(1);

const annVectorSchema = z
  .array(z.number())
  .min(1)
  .refine((vector) => vector.some((value) => value !== 0), {
    message: "Cosine vectors must have a non-zero norm",
  });

const annCorpusEntrySchema = z
  .object({
    id: nonEmptyTextSchema,
    vector: annVectorSchema,
  })
  .strict();

const annQuerySchema = z
  .object({
    id: nonEmptyTextSchema,
    vector: annVectorSchema,
    candidateDepths: z
      .array(z.number().int().positive())
      .min(1)
      .refine((depths) => new Set(depths).size === depths.length, {
        message: "Query candidate depths must be unique",
      }),
  })
  .strict();

const annWorkloadProfileSchema = z
  .object({
    profileSchemaVersion: z.literal(1),
    dataset: z
      .object({
        name: nonEmptyTextSchema,
        source: nonEmptyTextSchema,
        seed: z.number().int().nonnegative().optional(),
        generatorParameters: z
          .object({
            distribution: z.enum(["CLUSTERED", "UNIFORM", "ANISOTROPIC"]),
            clusterCount: z.number().int().positive().optional(),
            noiseScale: z.number().positive().optional(),
          })
          .strict()
          .optional(),
      })
      .strict(),
    dimensions: z.number().int().positive(),
    distanceMetric: z.literal("COSINE"),
    corpus: z.array(annCorpusEntrySchema).min(1),
    queries: z.array(annQuerySchema).min(1),
  })
  .strict()
  .superRefine(({ dimensions, corpus, queries }, context) => {
    const corpusIds = corpus.map(({ id }) => id);
    if (new Set(corpusIds).size !== corpusIds.length) {
      context.addIssue({
        code: "custom",
        path: ["corpus"],
        message: "Corpus entry IDs must be unique",
      });
    }

    const queryIds = queries.map(({ id }) => id);

    if (new Set(queryIds).size !== queryIds.length) {
      context.addIssue({
        code: "custom",
        path: ["queries"],
        message: "Query IDs must be unique",
      });
    }

    for (const [index, entry] of corpus.entries()) {
      if (entry.vector.length !== dimensions) {
        context.addIssue({
          code: "custom",
          path: ["corpus", index, "vector"],
          message: "Corpus vector dimensions must match the profile dimensions",
        });
      }
    }

    for (const [index, query] of queries.entries()) {
      if (query.vector.length !== dimensions) {
        context.addIssue({
          code: "custom",
          path: ["queries", index, "vector"],
          message: "Query vector dimensions must match the profile dimensions",
        });
      }
    }
  });

type ANNCorpusEntry = z.infer<typeof annCorpusEntrySchema>;
type ANNQuery = z.infer<typeof annQuerySchema>;
type ANNWorkloadProfile = z.infer<typeof annWorkloadProfileSchema>;

export {
  annCorpusEntrySchema,
  annQuerySchema,
  annVectorSchema,
  annWorkloadProfileSchema,
};

export type { ANNCorpusEntry, ANNQuery, ANNWorkloadProfile };
