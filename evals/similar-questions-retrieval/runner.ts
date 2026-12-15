import type {
  RetrievalCandidate,
  RetrievalInput,
} from "../../src/features/question/services/similar-questions/retrieval/retrieval.types.js";
import type { RetrievalCorpus, RetrievalEvalCase } from "./schema.js";
import { scoreRetrievalCase, type RetrievalCaseScore } from "./score.js";

type DatasetName = "dev" | "holdout" | "regression";
type DatasetConfig = {
  casesPath: string;
  corpusPath: string;
  reportDirectory: string;
};

type RetrievalEvalCaseResult = {
  retrievalName: string;
  caseId: string;
  description: string;
  tags: string[];
  executionStatus: "SUCCEEDED" | "FAILED";
  assertionStatus: "PASS" | "FAIL" | "NOT_APPLICABLE";
  assertionResults?: {
    mustRetrieveWithin: Array<{
      candidate: RetrievalEvalCase["source"];
      withinRank: number;
      actualRank: number | null;
      passed: boolean;
    }>;
    mustRankBefore: Array<{
      preferred: RetrievalEvalCase["source"];
      lessPreferred: RetrievalEvalCase["source"];
      preferredRank: number | null;
      lessPreferredRank: number | null;
      passed: boolean;
    }>;
  };
  source: RetrievalEvalCase["source"];
  actual: RetrievalCandidate[];
  score?: RetrievalCaseScore;
  error?: string;
  latencyMs: number;
};

type RetrievalEvalSummary = {
  totalCases: number;
  successfulExecutions: number;
  executionFailures: number;
  averageLatencyMs: number | null;
  medianLatencyMs: number | null;
  rankingMetricsApplicable: boolean;
  meanRecallAt5: number | null;
  meanRecallAt10: number | null;
  meanRecallAt15: number | null;
  meanReciprocalRank: number | null;
  meanNDCGAt5: number | null;
  meanNDCGAt10: number | null;
  meanNDCGAt15: number | null;
  noEvidenceCases: number;
  meanNoEvidenceResultsAt5: number | null;
  meanNoEvidenceResultsAt15: number | null;
  totalRelevantRetrievedAt5: number | null;
  totalRelevantTargets: number | null;
  unjudgedRetrieved: number;
  missingJudgedTargets: number;
  assertionCases: number;
  assertionCasesPassed: number;
  assertionCasePassRate: number | null;
  retrievalAssertionsPassed: number;
  retrievalAssertionsTotal: number;
  pairwiseAssertionsPassed: number;
  pairwiseAssertionsTotal: number;
  assertionChecksPassed: number;
  assertionChecksTotal: number;
  assertionPassRate: number | null;
};

type RetrievalEvalRunnerDependencies = {
  loadCases: (filename: string) => Promise<RetrievalEvalCase[]>;
  loadCorpus: (filename: string) => Promise<RetrievalCorpus>;
  retrieve: (input: RetrievalInput) => Promise<RetrievalCandidate[]>;
  now: () => number;
  getTimestamp: () => string;
  getGitCommit: () => string | undefined;
  writeReport: (filename: string, report: unknown) => Promise<void>;
  createReportDirectory: (directory: string) => Promise<void>;
  log: (...values: unknown[]) => void;
};

type RunRetrievalEvalOptions = {
  retrievalName: string;
  dataset: DatasetName;
  datasetConfig: DatasetConfig;
  reportMetadata?: Record<string, unknown>;
  dependencies: RetrievalEvalRunnerDependencies;
};

const makeVersionIdentity = (questionId: string, version: number) =>
  JSON.stringify([questionId, version]);

const getSourceQuestion = (
  testCase: RetrievalEvalCase,
  corpus: RetrievalCorpus,
) => {
  const sourceIdentity = makeVersionIdentity(
    testCase.source.questionId,
    testCase.source.version,
  );
  return corpus.find(
    (question) =>
      makeVersionIdentity(question.questionId, question.version) ===
      sourceIdentity,
  );
};

const validateCorpusReferences = (
  testCases: RetrievalEvalCase[],
  corpus: RetrievalCorpus,
) => {
  const corpusIdentities = new Set(
    corpus.map(({ questionId, version }) =>
      makeVersionIdentity(questionId, version),
    ),
  );

  for (const testCase of testCases) {
    const assertionReferences = testCase.assertions
      ? [
          ...testCase.assertions.mustRetrieveWithin.map(
            ({ candidate }) => candidate,
          ),
          ...testCase.assertions.mustRankBefore.flatMap(
            ({ preferred, lessPreferred }) => [preferred, lessPreferred],
          ),
        ]
      : [];
    const references = [
      testCase.source,
      ...testCase.judgments,
      ...assertionReferences,
    ];

    for (const reference of references) {
      const identity = makeVersionIdentity(
        reference.questionId,
        reference.version,
      );

      if (!corpusIdentities.has(identity)) {
        throw new Error(
          `Retrieval eval case ${testCase.id} references question/version missing from corpus: ${reference.questionId}:${reference.version}`,
        );
      }
    }
  }
};

const evaluateAssertions = (
  testCase: RetrievalEvalCase,
  actual: RetrievalCandidate[],
) => {
  if (!testCase.assertions) return undefined;

  const rankByIdentity = new Map(
    actual.map((candidate, index) => [
      makeVersionIdentity(candidate.questionId, candidate.version),
      index + 1,
    ]),
  );
  const getRank = ({ questionId, version }: RetrievalEvalCase["source"]) =>
    rankByIdentity.get(makeVersionIdentity(questionId, version)) ?? null;

  const mustRetrieveWithin = testCase.assertions.mustRetrieveWithin.map(
    ({ candidate, withinRank }) => {
      const actualRank = getRank(candidate);

      return {
        candidate,
        withinRank,
        actualRank,
        passed: actualRank !== null && actualRank <= withinRank,
      };
    },
  );
  const mustRankBefore = testCase.assertions.mustRankBefore.map(
    ({ preferred, lessPreferred }) => {
      const preferredRank = getRank(preferred);
      const lessPreferredRank = getRank(lessPreferred);

      return {
        preferred,
        lessPreferred,
        preferredRank,
        lessPreferredRank,
        passed:
          preferredRank !== null &&
          (lessPreferredRank === null || preferredRank < lessPreferredRank),
      };
    },
  );

  return { mustRetrieveWithin, mustRankBefore };
};

const hasPassedAssertions = (
  assertionResults: NonNullable<ReturnType<typeof evaluateAssertions>>,
) =>
  [
    ...assertionResults.mustRetrieveWithin,
    ...assertionResults.mustRankBefore,
  ].every(({ passed }) => passed);

const runCase = async (
  testCase: RetrievalEvalCase,
  corpus: RetrievalCorpus,
  dependencies: Pick<RetrievalEvalRunnerDependencies, "retrieve" | "now">,
  retrievalName: string,
): Promise<RetrievalEvalCaseResult> => {
  const startedAt = dependencies.now();
  let actual: RetrievalCandidate[] = [];

  try {
    const source = getSourceQuestion(testCase, corpus);
    if (!source) {
      throw new Error(
        `Source question/version is missing from retrieval corpus: ${testCase.source.questionId}:${testCase.source.version}`,
      );
    }

    actual = await dependencies.retrieve({
      sourceQuestionId: source.questionId,
      sourceVersion: source.version,
      title: source.title,
      body: source.body,
      tags: source.tags,
      limit: 50,
    });
    const score = scoreRetrievalCase(testCase, actual);
    const assertionResults = evaluateAssertions(testCase, actual);

    return {
      retrievalName,
      caseId: testCase.id,
      description: testCase.description,
      tags: testCase.tags,
      executionStatus: "SUCCEEDED",
      assertionStatus: assertionResults
        ? hasPassedAssertions(assertionResults)
          ? "PASS"
          : "FAIL"
        : "NOT_APPLICABLE",
      ...(assertionResults ? { assertionResults } : {}),
      source: testCase.source,
      actual,
      score,
      latencyMs: dependencies.now() - startedAt,
    };
  } catch (error) {
    return {
      retrievalName,
      caseId: testCase.id,
      description: testCase.description,
      tags: testCase.tags,
      executionStatus: "FAILED",
      assertionStatus: "NOT_APPLICABLE",
      source: testCase.source,
      actual,
      error: error instanceof Error ? error.message : String(error),
      latencyMs: dependencies.now() - startedAt,
    };
  }
};

const calculateMean = (values: number[]) =>
  values.length === 0
    ? null
    : values.reduce((total, value) => total + value, 0) / values.length;

const calculateMedian = (values: number[]) => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
};

const calculateSummary = (
  cases: RetrievalEvalCaseResult[],
  dataset: DatasetName,
): RetrievalEvalSummary => {
  const successfulCases = cases.filter(
    ({ executionStatus }) => executionStatus === "SUCCEEDED",
  );
  const scores = successfulCases.flatMap(({ score }) => (score ? [score] : []));
  const judgedScores = scores.filter(
    ({ metrics }) => metrics.relevantTotal > 0,
  );
  const noEvidenceScores = scores.filter(
    ({ metrics }) => metrics.relevantTotal === 0,
  );
  const assertionCases = successfulCases.filter(
    ({ assertionStatus }) => assertionStatus !== "NOT_APPLICABLE",
  );
  const retrievalAssertions = assertionCases.flatMap(
    ({ assertionResults }) => assertionResults?.mustRetrieveWithin ?? [],
  );
  const pairwiseAssertions = assertionCases.flatMap(
    ({ assertionResults }) => assertionResults?.mustRankBefore ?? [],
  );
  const assertionChecks = [...retrievalAssertions, ...pairwiseAssertions];
  const rankingMetricsApplicable = dataset !== "regression";
  const latencies = cases.map(({ latencyMs }) => latencyMs);

  return {
    totalCases: cases.length,
    successfulExecutions: successfulCases.length,
    executionFailures: cases.length - successfulCases.length,
    averageLatencyMs: calculateMean(latencies),
    medianLatencyMs: calculateMedian(latencies),
    rankingMetricsApplicable,
    meanRecallAt5: rankingMetricsApplicable
      ? calculateMean(judgedScores.map(({ metrics }) => metrics.recallAt5))
      : null,
    meanRecallAt10: rankingMetricsApplicable
      ? calculateMean(judgedScores.map(({ metrics }) => metrics.recallAt10))
      : null,
    meanRecallAt15: rankingMetricsApplicable
      ? calculateMean(judgedScores.map(({ metrics }) => metrics.recallAt15))
      : null,
    meanReciprocalRank: rankingMetricsApplicable
      ? calculateMean(judgedScores.map(({ metrics }) => metrics.reciprocalRank))
      : null,
    meanNDCGAt5: rankingMetricsApplicable
      ? calculateMean(judgedScores.map(({ metrics }) => metrics.nDCGAt5))
      : null,
    meanNDCGAt10: rankingMetricsApplicable
      ? calculateMean(judgedScores.map(({ metrics }) => metrics.nDCGAt10))
      : null,
    meanNDCGAt15: rankingMetricsApplicable
      ? calculateMean(judgedScores.map(({ metrics }) => metrics.nDCGAt15))
      : null,
    noEvidenceCases: noEvidenceScores.length,
    meanNoEvidenceResultsAt5: calculateMean(
      noEvidenceScores.map(({ actual }) => actual.slice(0, 5).length),
    ),
    meanNoEvidenceResultsAt15: calculateMean(
      noEvidenceScores.map(({ actual }) => actual.slice(0, 15).length),
    ),
    totalRelevantRetrievedAt5: rankingMetricsApplicable
      ? scores.reduce(
          (total, { metrics }) => total + metrics.relevantRetrievedAt5,
          0,
        )
      : null,
    totalRelevantTargets: rankingMetricsApplicable
      ? scores.reduce((total, { metrics }) => total + metrics.relevantTotal, 0)
      : null,
    unjudgedRetrieved: scores.reduce(
      (total, { unjudgedRetrieved }) => total + unjudgedRetrieved.length,
      0,
    ),
    missingJudgedTargets: scores.reduce(
      (total, { missingJudgedTargets }) => total + missingJudgedTargets.length,
      0,
    ),
    assertionCases: assertionCases.length,
    assertionCasesPassed: assertionCases.filter(
      ({ assertionStatus }) => assertionStatus === "PASS",
    ).length,
    assertionCasePassRate: calculateMean(
      assertionCases.map(({ assertionStatus }) =>
        assertionStatus === "PASS" ? 1 : 0,
      ),
    ),
    retrievalAssertionsPassed: retrievalAssertions.filter(
      ({ passed }) => passed,
    ).length,
    retrievalAssertionsTotal: retrievalAssertions.length,
    pairwiseAssertionsPassed: pairwiseAssertions.filter(({ passed }) => passed)
      .length,
    pairwiseAssertionsTotal: pairwiseAssertions.length,
    assertionChecksPassed: assertionChecks.filter(({ passed }) => passed)
      .length,
    assertionChecksTotal: assertionChecks.length,
    assertionPassRate: calculateMean(
      assertionChecks.map(({ passed }) => (passed ? 1 : 0)),
    ),
  };
};

const printSummary = (
  dataset: DatasetName,
  summary: RetrievalEvalSummary,
  reportPath: string,
  log: (...values: unknown[]) => void,
) => {
  log(`Retrieval eval: ${dataset}`);
  log(`Cases: ${summary.totalCases}`);
  log(`Execution failures: ${summary.executionFailures}`);
  if (summary.rankingMetricsApplicable) {
    log(`Mean Recall@5: ${summary.meanRecallAt5 ?? "n/a"}`);
    log(`Mean Recall@10: ${summary.meanRecallAt10 ?? "n/a"}`);
    log(`Mean Recall@15: ${summary.meanRecallAt15 ?? "n/a"}`);
    log(`Mean Reciprocal Rank: ${summary.meanReciprocalRank ?? "n/a"}`);
    log(`Mean nDCG@5: ${summary.meanNDCGAt5 ?? "n/a"}`);
    log(`Mean nDCG@10: ${summary.meanNDCGAt10 ?? "n/a"}`);
    log(`Mean nDCG@15: ${summary.meanNDCGAt15 ?? "n/a"}`);
    log(`No-evidence cases: ${summary.noEvidenceCases}`);
    log(
      `Mean results on no-evidence cases @15: ${summary.meanNoEvidenceResultsAt15 ?? "n/a"}`,
    );
  } else {
    log(
      `Assertion cases passed: ${summary.assertionCasesPassed}/${summary.assertionCases}`,
    );
    log(
      `Pairwise accuracy: ${summary.pairwiseAssertionsPassed}/${summary.pairwiseAssertionsTotal}`,
    );
    log(
      `Retrieval assertions passed: ${summary.retrievalAssertionsPassed}/${summary.retrievalAssertionsTotal}`,
    );
    log(`Assertion pass rate: ${summary.assertionPassRate ?? "n/a"}`);
  }
  log(`Unjudged retrieved: ${summary.unjudgedRetrieved}`);
  log(`Missing judged targets: ${summary.missingJudgedTargets}`);
  log(`Report: ${reportPath}`);
};

const runRetrievalEval = async ({
  retrievalName,
  dataset,
  datasetConfig,
  reportMetadata,
  dependencies,
}: RunRetrievalEvalOptions) => {
  const [testCases, corpus] = await Promise.all([
    dependencies.loadCases(datasetConfig.casesPath),
    dependencies.loadCorpus(datasetConfig.corpusPath),
  ]);
  if (
    dataset === "regression" &&
    testCases.some(({ assertions }) => !assertions)
  ) {
    throw new Error(
      "Every regression eval case must define behavioral assertions",
    );
  }
  validateCorpusReferences(testCases, corpus);
  const caseResults: RetrievalEvalCaseResult[] = [];

  for (const testCase of testCases) {
    const result = await runCase(testCase, corpus, dependencies, retrievalName);
    caseResults.push(result);
    dependencies.log(
      `${result.executionStatus === "SUCCEEDED" && result.assertionStatus !== "FAIL" ? "✓" : "✗"} [${retrievalName}] ${result.caseId} execution=${result.executionStatus} assertions=${result.assertionStatus}`,
    );
    if (result.executionStatus === "FAILED")
      dependencies.log(`  ${result.error}`);
  }

  const summary = calculateSummary(caseResults, dataset);
  const timestamp = dependencies.getTimestamp();
  const retrievalReportDirectory = `${datasetConfig.reportDirectory}/${retrievalName}`;
  const reportPath = `${retrievalReportDirectory}/run-${timestamp.replace(/[.:]/g, "-")}.json`;
  const report = {
    metadata: {
      timestamp,
      dataset,
      retrievalName,
      evaluationPurpose:
        dataset === "regression"
          ? "behavioral_assertions"
          : dataset === "dev"
            ? "development_ranking_quality"
            : "held_out_generalization",
      rankingMetricsApplicable: dataset !== "regression",
      missingLessPreferredCandidatePolicy: "ranked_after_returned_candidates",
      latencyScope: "all_attempted_calls",
      gitCommit: dependencies.getGitCommit(),
      ...reportMetadata,
    },
    summary,
    cases: caseResults,
  };

  await dependencies.createReportDirectory(retrievalReportDirectory);
  await dependencies.writeReport(reportPath, report);
  printSummary(dataset, summary, reportPath, dependencies.log);
  return { reportPath, report, summary, cases: caseResults };
};

export type {
  DatasetConfig,
  DatasetName,
  RetrievalEvalCaseResult,
  RetrievalEvalRunnerDependencies,
  RetrievalEvalSummary,
  RunRetrievalEvalOptions,
};

export {
  calculateSummary,
  getSourceQuestion,
  runCase,
  runRetrievalEval,
  validateCorpusReferences,
};
