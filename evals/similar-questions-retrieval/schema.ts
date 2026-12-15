import z from "zod";

const nonEmptyTextSchema = z
  .string()
  .refine((value) => value.trim().length > 0, "Text must not be empty");

const uniqueStrings = (name: string) =>
  z
    .array(z.string().trim().min(1))
    .refine(
      (values) => new Set(values).size === values.length,
      `${name} must be unique`,
    );

const makeVersionIdentity = (questionId: string, version: number) =>
  JSON.stringify([questionId, version]);

const retrievalCorpusQuestionSchema = z
  .object({
    questionId: z.string().trim().min(1, "Question ID is required"),
    version: z.number().int().positive(),
    title: nonEmptyTextSchema,
    body: nonEmptyTextSchema,
    tags: uniqueStrings("Corpus tags"),
  })
  .strict();

const retrievalCorpusSchema = z
  .array(retrievalCorpusQuestionSchema)
  .refine((questions) => {
    const identities = questions.map(({ questionId, version }) =>
      makeVersionIdentity(questionId, version),
    );

    return new Set(identities).size === identities.length;
  }, "Corpus question/version identities must be unique");

const retrievalEvalSourceSchema = z
  .object({
    questionId: z.string().trim().min(1, "Source question ID is required"),
    version: z.number().int().positive(),
  })
  .strict();

const retrievalAssertionCandidateSchema = z
  .object({
    questionId: z.string().trim().min(1, "Assertion question ID is required"),
    version: z.number().int().positive(),
  })
  .strict();

const retrievalMustRetrieveAssertionSchema = z
  .object({
    candidate: retrievalAssertionCandidateSchema,
    withinRank: z.number().int().positive(),
  })
  .strict();

const retrievalMustRankBeforeAssertionSchema = z
  .object({
    preferred: retrievalAssertionCandidateSchema,
    lessPreferred: retrievalAssertionCandidateSchema,
  })
  .strict()
  .refine(
    ({ preferred, lessPreferred }) =>
      preferred.questionId !== lessPreferred.questionId ||
      preferred.version !== lessPreferred.version,
    "Pairwise assertion candidates must differ",
  );

const retrievalEvalAssertionsSchema = z
  .object({
    mustRetrieveWithin: z.array(retrievalMustRetrieveAssertionSchema),
    mustRankBefore: z.array(retrievalMustRankBeforeAssertionSchema),
  })
  .strict()
  .refine(
    ({ mustRetrieveWithin, mustRankBefore }) =>
      mustRetrieveWithin.length + mustRankBefore.length > 0,
    "At least one regression assertion is required",
  );

const retrievalRelevanceGradeSchema = z.union([
  z.literal(0),
  z.literal(1),
  z.literal(2),
  z.literal(3),
]);

const retrievalRelevanceJudgmentSchema = z
  .object({
    questionId: z.string().trim().min(1, "Judged question ID is required"),
    version: z.number().int().positive(),
    grade: retrievalRelevanceGradeSchema,
  })
  .strict();

const retrievalEvalCaseSchema = z
  .object({
    id: z.string().trim().min(1, "Case ID is required"),
    description: z.string().trim().min(1, "Case description is required"),
    source: retrievalEvalSourceSchema,
    judgments: z.array(retrievalRelevanceJudgmentSchema),
    assertions: retrievalEvalAssertionsSchema.optional(),
    tags: uniqueStrings("Case tags"),
  })
  .strict()
  .refine(
    ({ source, judgments }) =>
      judgments.every(
        (judgment) =>
          judgment.questionId !== source.questionId ||
          judgment.version !== source.version,
      ),
    "Source question cannot be listed as a judgment target",
  )
  .refine(({ judgments }) => {
    const identities = judgments.map(({ questionId, version }) =>
      makeVersionIdentity(questionId, version),
    );

    return new Set(identities).size === identities.length;
  }, "Judged question/version identities must be unique")
  .refine(({ assertions, judgments }) => {
    if (!assertions) return true;

    const gradeByIdentity = new Map(
      judgments.map(({ questionId, version, grade }) => [
        makeVersionIdentity(questionId, version),
        grade,
      ]),
    );
    const isRelevant = ({ questionId, version }: RetrievalAssertionCandidate) =>
      (gradeByIdentity.get(makeVersionIdentity(questionId, version)) ?? 0) >= 2;
    const isLessRelevant = ({
      questionId,
      version,
    }: RetrievalAssertionCandidate) =>
      (gradeByIdentity.get(makeVersionIdentity(questionId, version)) ?? 0) < 2;

    return (
      assertions.mustRetrieveWithin.every(({ candidate }) =>
        isRelevant(candidate),
      ) &&
      assertions.mustRankBefore.every(
        ({ preferred, lessPreferred }) =>
          isRelevant(preferred) && isLessRelevant(lessPreferred),
      )
    );
  }, "Regression assertions must compare relevant candidates against less-relevant candidates");

const retrievalEvalDatasetSchema = z
  .array(retrievalEvalCaseSchema)
  .refine((cases) => {
    const ids = cases.map(({ id }) => id);

    return new Set(ids).size === ids.length;
  }, "Retrieval eval case IDs must be unique")
  .refine((cases) => {
    const sourceIdentities = cases.map(({ source }) =>
      makeVersionIdentity(source.questionId, source.version),
    );

    return new Set(sourceIdentities).size === sourceIdentities.length;
  }, "Each source question/version may appear in only one similarQuestions retrieval eval case");

type RetrievalCorpusQuestion = z.infer<typeof retrievalCorpusQuestionSchema>;
type RetrievalCorpus = z.infer<typeof retrievalCorpusSchema>;
type RetrievalEvalSource = z.infer<typeof retrievalEvalSourceSchema>;
type RetrievalAssertionCandidate = z.infer<
  typeof retrievalAssertionCandidateSchema
>;
type RetrievalMustRetrieveAssertion = z.infer<
  typeof retrievalMustRetrieveAssertionSchema
>;
type RetrievalMustRankBeforeAssertion = z.infer<
  typeof retrievalMustRankBeforeAssertionSchema
>;
type RetrievalEvalAssertions = z.infer<typeof retrievalEvalAssertionsSchema>;
type RetrievalRelevanceGrade = z.infer<typeof retrievalRelevanceGradeSchema>;
type RetrievalRelevanceJudgment = z.infer<
  typeof retrievalRelevanceJudgmentSchema
>;
type RetrievalEvalCase = z.infer<typeof retrievalEvalCaseSchema>;
type RetrievalEvalDataset = z.infer<typeof retrievalEvalDatasetSchema>;

export {
  retrievalCorpusSchema,
  retrievalCorpusQuestionSchema,
  retrievalEvalCaseSchema,
  retrievalEvalDatasetSchema,
  retrievalEvalAssertionsSchema,
  retrievalEvalSourceSchema,
  retrievalRelevanceGradeSchema,
  retrievalRelevanceJudgmentSchema,
};

export type {
  RetrievalCorpus,
  RetrievalCorpusQuestion,
  RetrievalEvalCase,
  RetrievalEvalDataset,
  RetrievalEvalSource,
  RetrievalAssertionCandidate,
  RetrievalMustRetrieveAssertion,
  RetrievalMustRankBeforeAssertion,
  RetrievalEvalAssertions,
  RetrievalRelevanceGrade,
  RetrievalRelevanceJudgment,
};
