import { z } from "zod";

const internalKnowledgeChunkingDatasetSchema = z.enum([
  "dev",
  "holdout",
  "regression",
]);

const internalKnowledgeChunkingEvalCaseSchema = z
  .object({
    id: z.string().trim().min(1),
    description: z.string().trim().min(1),
    sourceQuestionId: z.string().trim().min(1),
    sourceQuestionVersion: z.number().int().positive(),
    questionTitle: z.string().trim().min(1),
    answerBody: z.string().trim().min(1),
    tags: z.array(z.string().trim().min(1)).min(1),
  })
  .strict();

const internalKnowledgeChunkingEvalCaseSetSchema = z
  .array(internalKnowledgeChunkingEvalCaseSchema)
  .min(1)
  .superRefine((cases, context) => {
    const ids = new Set<string>();
    const sourceQuestionIds = new Set<string>();

    cases.forEach(({ id }, index) => {
      if (ids.has(id)) {
        context.addIssue({
          code: "custom",
          path: [index, "id"],
          message: `Duplicate case ID: ${id}`,
        });
      }

      ids.add(id);
    });

    cases.forEach(({ sourceQuestionId }, index) => {
      if (sourceQuestionIds.has(sourceQuestionId)) {
        context.addIssue({
          code: "custom",
          path: [index, "sourceQuestionId"],
          message: `Duplicate source question ID: ${sourceQuestionId}`,
        });
      }

      sourceQuestionIds.add(sourceQuestionId);
    });
  });

type InternalKnowledgeChunkingEvalCase = z.infer<
  typeof internalKnowledgeChunkingEvalCaseSchema
>;
type InternalKnowledgeChunkingEvalCaseSet = z.infer<
  typeof internalKnowledgeChunkingEvalCaseSetSchema
>;

export {
  internalKnowledgeChunkingDatasetSchema,
  internalKnowledgeChunkingEvalCaseSchema,
  internalKnowledgeChunkingEvalCaseSetSchema,
};
export type {
  InternalKnowledgeChunkingEvalCase,
  InternalKnowledgeChunkingEvalCaseSet,
};
