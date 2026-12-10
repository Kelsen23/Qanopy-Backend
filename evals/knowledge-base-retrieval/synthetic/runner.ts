import type {
  KnowledgeBaseRetrievalCandidate,
  KnowledgeBaseRetrievalQuery,
} from "../../../src/features/knowledge-base/services/retrieval/retrieval.types.js";

import type { RetrievalCase, CorpusPassage } from "./schema.js";
import type { RetrievalCaseScore } from "./score.js";
import type { DatasetName, RetrievalName } from "../shared/retrievals.js";
import { scoreKnowledgeBaseRetrievalCase } from "./score.js";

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
  status: "PASS" | "EXECUTION_FAILURE";
  query: string;
  actual: KnowledgeBaseRetrievalCandidate[];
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
  meanRecallAt5: number | null;
  meanRecallAt10: number | null;
  meanRecallAt15: number | null;
  meanReciprocalRank: number | null;
  meanNDCGAt5: number | null;
  meanNDCGAt10: number | null;
  meanNDCGAt15: number | null;
  totalRelevantRetrievedAt5: number;
  totalRelevantTargets: number;
  unjudgedRetrieved: number;
  unjudgedRetrievedAt5: number;
  unjudgedRetrievedAt10: number;
  unjudgedRetrievedAt15: number;
  meanJudgmentCoverageAt5: number | null;
  meanJudgmentCoverageAt10: number | null;
  meanJudgmentCoverageAt15: number | null;
  missingJudgedTargets: number;
};

type RetrievalEvalRunnerDependencies = {
  loadCases: (filename: string) => Promise<RetrievalCase[]>;
  loadCorpus: (filename: string) => Promise<CorpusPassage[]>;
  retrieve: (
    input: KnowledgeBaseRetrievalQuery,
  ) => Promise<KnowledgeBaseRetrievalCandidate[]>;
  getEmbeddingMetadata: () => unknown;
  now: () => number;
  getTimestamp: () => string;
  getCodeRevisionMetadata: () => Promise<{
    gitCommit: string | undefined;
    workingTreeClean: boolean | undefined;
    workingTreeFingerprint: string | undefined;
  }>;
  getFileSha256: (filename: string) => Promise<string>;
  writeReport: (filename: string, report: unknown) => Promise<void>;
  createReportDirectory: (directory: string) => Promise<void>;
  log: (...values: unknown[]) => void;
};

type RunRetrievalEvalOptions = {
  retrievalName: RetrievalName;
  dataset: DatasetName;
  datasetConfig: DatasetConfig;
  reportMetadata?: Record<string, unknown>;
  dependencies: RetrievalEvalRunnerDependencies;
};

const validateCorpusReferences = (
  cases: RetrievalCase[],
  corpus: CorpusPassage[],
) => {
  const passagesById = new Map(
    corpus.map((passage) => [passage.chunkId, passage] as const),
  );
  if (passagesById.size !== corpus.length) {
    throw new Error("Retrieval corpus passage IDs must be unique");
  }

  for (const evalCase of cases) {
    for (const judgment of evalCase.relevant) {
      const passage = passagesById.get(judgment.chunkId);
      if (!passage) {
        throw new Error(
          `Retrieval eval case ${evalCase.id} references a passage missing from corpus: ${judgment.chunkId}`,
        );
      }
      if (
        evalCase.filters.technology &&
        passage.technology.toLowerCase() !==
          evalCase.filters.technology.toLowerCase()
      ) {
        throw new Error(
          `Retrieval eval case ${evalCase.id} references a passage outside its technology filter: ${judgment.chunkId}`,
        );
      }
      if (
        evalCase.filters.version &&
        !passage.versions.includes(evalCase.filters.version)
      ) {
        throw new Error(
          `Retrieval eval case ${evalCase.id} references a passage outside its version filter: ${judgment.chunkId}`,
        );
      }
      if (
        evalCase.filters.sourceType &&
        evalCase.filters.sourceType !== "BOTH" &&
        passage.sourceType !== evalCase.filters.sourceType
      ) {
        throw new Error(
          `Retrieval eval case ${evalCase.id} references a passage outside its source filter: ${judgment.chunkId}`,
        );
      }
    }
  }
};

const runCase = async (
  evalCase: RetrievalCase,
  dependencies: Pick<RetrievalEvalRunnerDependencies, "retrieve" | "now">,
  retrievalName: RetrievalName,
): Promise<RetrievalEvalCaseResult> => {
  const startedAt = dependencies.now();

  let actual: KnowledgeBaseRetrievalCandidate[] = [];

  try {
    actual = await dependencies.retrieve({
      query: evalCase.query,
      limit: 100,
      filters: evalCase.filters,
    });

    const score = scoreKnowledgeBaseRetrievalCase(evalCase, actual);

    return {
      retrievalName,
      caseId: evalCase.id,
      description: evalCase.description,
      tags: evalCase.tags,
      status: "PASS",
      query: evalCase.query,
      actual,
      score,
      latencyMs: dependencies.now() - startedAt,
    };
  } catch (error) {
    return {
      retrievalName,
      caseId: evalCase.id,
      description: evalCase.description,
      tags: evalCase.tags,
      status: "EXECUTION_FAILURE",
      query: evalCase.query,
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

const calculateSummary = (cases: RetrievalEvalCaseResult[]) => {
  const successfulCases = cases.filter(({ status }) => status === "PASS");

  const scores = successfulCases.flatMap(({ score }) => (score ? [score] : []));
  const latencies = cases.map(({ latencyMs }) => latencyMs);

  return {
    totalCases: cases.length,
    successfulExecutions: successfulCases.length,
    executionFailures: cases.length - successfulCases.length,
    averageLatencyMs: calculateMean(latencies),
    medianLatencyMs: calculateMedian(latencies),
    meanRecallAt5: calculateMean(
      scores.map(({ metrics }) => metrics.recallAt5),
    ),
    meanRecallAt10: calculateMean(
      scores.map(({ metrics }) => metrics.recallAt10),
    ),
    meanRecallAt15: calculateMean(
      scores.map(({ metrics }) => metrics.recallAt15),
    ),
    meanReciprocalRank: calculateMean(
      scores.map(({ metrics }) => metrics.reciprocalRank),
    ),
    meanNDCGAt5: calculateMean(scores.map(({ metrics }) => metrics.nDCGAt5)),
    meanNDCGAt10: calculateMean(scores.map(({ metrics }) => metrics.nDCGAt10)),
    meanNDCGAt15: calculateMean(scores.map(({ metrics }) => metrics.nDCGAt15)),
    totalRelevantRetrievedAt5: scores.reduce(
      (total, score) => total + score.metrics.relevantRetrievedAt5,
      0,
    ),
    totalRelevantTargets: scores.reduce(
      (total, score) => total + score.metrics.relevantTotal,
      0,
    ),
    unjudgedRetrieved: scores.reduce(
      (total, score) => total + score.unjudgedRetrieved.length,
      0,
    ),
    unjudgedRetrievedAt5: scores.reduce(
      (total, score) => total + score.metrics.unjudgedRetrievedAt5,
      0,
    ),
    unjudgedRetrievedAt10: scores.reduce(
      (total, score) => total + score.metrics.unjudgedRetrievedAt10,
      0,
    ),
    unjudgedRetrievedAt15: scores.reduce(
      (total, score) => total + score.metrics.unjudgedRetrievedAt15,
      0,
    ),
    meanJudgmentCoverageAt5: calculateMean(
      scores.flatMap(({ metrics }) =>
        metrics.judgmentCoverageAt5 === null
          ? []
          : [metrics.judgmentCoverageAt5],
      ),
    ),
    meanJudgmentCoverageAt10: calculateMean(
      scores.flatMap(({ metrics }) =>
        metrics.judgmentCoverageAt10 === null
          ? []
          : [metrics.judgmentCoverageAt10],
      ),
    ),
    meanJudgmentCoverageAt15: calculateMean(
      scores.flatMap(({ metrics }) =>
        metrics.judgmentCoverageAt15 === null
          ? []
          : [metrics.judgmentCoverageAt15],
      ),
    ),
    missingJudgedTargets: scores.reduce(
      (total, score) => total + score.missingJudgedTargets.length,
      0,
    ),
  } satisfies RetrievalEvalSummary;
};

const printSummary = (
  dataset: DatasetName,
  retrievalName: RetrievalName,
  summary: RetrievalEvalSummary,
  reportPath: string,
  log: (...values: unknown[]) => void,
) => {
  log(`Knowledge Base retrieval eval: ${dataset} / ${retrievalName}`);
  log(`Cases: ${summary.totalCases}`);
  log(`Execution failures: ${summary.executionFailures}`);
  log(`Mean Recall@5: ${summary.meanRecallAt5 ?? "n/a"}`);
  log(`Mean Reciprocal Rank: ${summary.meanReciprocalRank ?? "n/a"}`);
  log(`Mean nDCG@5: ${summary.meanNDCGAt5 ?? "n/a"}`);
  log(`Unjudged retrieved: ${summary.unjudgedRetrieved}`);
  log(
    `Judgment coverage@5/10/15: ${summary.meanJudgmentCoverageAt5 ?? "n/a"} / ${summary.meanJudgmentCoverageAt10 ?? "n/a"} / ${summary.meanJudgmentCoverageAt15 ?? "n/a"}`,
  );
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
  const [cases, corpus] = await Promise.all([
    dependencies.loadCases(datasetConfig.casesPath),
    dependencies.loadCorpus(datasetConfig.corpusPath),
  ]);
  validateCorpusReferences(cases, corpus);

  const caseResults: RetrievalEvalCaseResult[] = [];
  for (const evalCase of cases) {
    const result = await runCase(evalCase, dependencies, retrievalName);
    caseResults.push(result);
    dependencies.log(
      `${result.status === "PASS" ? "✓" : "✗"} [${retrievalName}] ${result.caseId} ${result.status}`,
    );
    if (result.status === "EXECUTION_FAILURE")
      dependencies.log(`  ${result.error}`);
  }

  const summary = calculateSummary(caseResults);
  const timestamp = dependencies.getTimestamp();
  const resultDirectory = `${datasetConfig.reportDirectory}/${retrievalName}`;
  const reportPath = `${resultDirectory}/run-${timestamp.replace(/[.:]/g, "-")}.json`;
  const [codeRevision, corpusSha256, casesSha256] = await Promise.all([
    dependencies.getCodeRevisionMetadata(),
    dependencies.getFileSha256(datasetConfig.corpusPath),
    dependencies.getFileSha256(datasetConfig.casesPath),
  ]);
  const report = {
    metadata: {
      timestamp,
      dataset,
      retrievalName,
      latencyScope: "query embedding and retrieval call",
      codeRevision,
      corpusSha256,
      casesSha256,
      unjudgedScoringPolicy:
        "Unjudged candidates contribute zero gain to ranking metrics and are reported separately; treat metrics as qrel coverage dependent.",
      embedding: dependencies.getEmbeddingMetadata(),
      ...reportMetadata,
    },
    summary,
    cases: caseResults,
  };

  await dependencies.createReportDirectory(resultDirectory);
  await dependencies.writeReport(reportPath, report);
  printSummary(dataset, retrievalName, summary, reportPath, dependencies.log);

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
  runCase,
  runRetrievalEval,
  validateCorpusReferences,
};
