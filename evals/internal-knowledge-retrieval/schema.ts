import { z } from "zod";

const textSchema = z.string().trim().min(1);

const answerFixtureSchema = z
  .object({
    questionId: textSchema,
    sourceQuestionId: textSchema.optional(),
    questionVersion: z.number().int().positive(),
    title: textSchema,
    answerId: textSchema,
    answerVersion: z.number().int().positive(),
    body: textSchema,
  })
  .strict();

const evidenceSpanSchema = z
  .object({
    blockId: textSchema,
    exactText: textSchema,
  })
  .strict();

const candidateEdgeSchema = z
  .object({
    questionId: textSchema,
    questionVersion: z.number().int().positive(),
    rank: z.number().int().positive(),
    score: z.number().min(0).max(1),
  })
  .strict();

const factSchema = z
  .object({
    factId: textSchema,
    description: textSchema,
    critical: z.boolean().default(false),
    evidenceSpans: z.array(evidenceSpanSchema).min(1),
  })
  .strict();

const retrievalCaseSchema = z
  .object({
    id: textSchema,
    description: textSchema,
    query: textSchema,
    category: z.enum(["ANSWERABLE", "CANDIDATE_MISS", "NO_EVIDENCE"]),
    sourceQuestionId: textSchema,
    sourceQuestionVersion: z.number().int().positive(),
    candidateRetrievalVersion: textSchema,
    candidateEdges: z.array(candidateEdgeSchema).max(8),
    requiredFacts: z.array(factSchema),
    irrelevantEvidenceSpans: z.array(evidenceSpanSchema).default([]),
    tags: z.array(textSchema).min(1),
  })
  .strict()
  .superRefine((item, context) => {
    if (
      new Set(item.candidateEdges.map(({ questionId }) => questionId)).size !==
      item.candidateEdges.length
    ) {
      context.addIssue({
        code: "custom",
        message: "Candidate question IDs must be unique",
      });
    }

    if (item.candidateEdges.some(({ rank }, index) => rank !== index + 1)) {
      context.addIssue({
        code: "custom",
        message: "Candidate edge ranks must be contiguous and ordered",
      });
    }

    if (item.category === "ANSWERABLE" && item.requiredFacts.length === 0) {
      context.addIssue({
        code: "custom",
        message: "Answerable cases need facts",
      });
    }

    if (item.category === "NO_EVIDENCE" && item.requiredFacts.length !== 0) {
      context.addIssue({
        code: "custom",
        message: "No-evidence cases cannot define facts",
      });
    }
  });

type AnswerFixture = z.infer<typeof answerFixtureSchema>;
type RetrievalCase = z.infer<typeof retrievalCaseSchema>;

export { answerFixtureSchema, retrievalCaseSchema };
export type { AnswerFixture, RetrievalCase };
