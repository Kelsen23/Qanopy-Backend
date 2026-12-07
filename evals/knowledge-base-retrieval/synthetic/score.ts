import type { KnowledgeBaseRetrievalCandidate } from "../../../src/features/knowledge-base/services/retrieval/retrieval.types.js";

import type { RetrievalCase } from "./schema.js";
import {
  MIN_RELEVANT_GRADE,
  nDCGAtK,
  recallAtK,
  reciprocalRank,
  retrievalMetricKs,
} from "./metrics.js";

type RankedCandidate = KnowledgeBaseRetrievalCandidate & {
  rank: number;
  relevanceGrade: number | null;
};

type RetrievalCaseMetrics = {
  recallAt5: number;
  recallAt10: number;
  recallAt15: number;
  nDCGAt5: number;
  nDCGAt10: number;
  nDCGAt15: number;
  reciprocalRank: number;
  relevantRetrievedAt5: number;
  relevantTotal: number;
  judgmentCoverageAt5: number | null;
  judgmentCoverageAt10: number | null;
  judgmentCoverageAt15: number | null;
  unjudgedRetrievedAt5: number;
  unjudgedRetrievedAt10: number;
  unjudgedRetrievedAt15: number;
};

type RetrievalCaseScore = {
  caseId: string;
  description: string;
  tags: string[];
  relevance: RetrievalCase["relevant"];
  actual: RankedCandidate[];
  missingJudgedTargets: RetrievalCase["relevant"];
  unjudgedRetrieved: RankedCandidate[];
  metrics: RetrievalCaseMetrics;
};

const assertValidRanking = (
  evalCase: RetrievalCase,
  actual: KnowledgeBaseRetrievalCandidate[],
) => {
  const seenChunkIds = new Set<string>();

  for (const candidate of actual) {
    if (seenChunkIds.has(candidate.chunkId)) {
      throw new Error(
        `Retrieval result contains duplicate passage ${candidate.chunkId} for ${evalCase.id}`,
      );
    }
    seenChunkIds.add(candidate.chunkId);
  }
};

const scoreKnowledgeBaseRetrievalCase = (
  evalCase: RetrievalCase,
  actual: KnowledgeBaseRetrievalCandidate[],
): RetrievalCaseScore => {
  assertValidRanking(evalCase, actual);

  const relevanceByChunkId = new Map(
    evalCase.relevant.map(({ chunkId, grade }) => [chunkId, grade]),
  );
  const actualWithDiagnostics = actual.map((candidate, index) => ({
    ...candidate,
    rank: index + 1,
    relevanceGrade: relevanceByChunkId.has(candidate.chunkId)
      ? (relevanceByChunkId.get(candidate.chunkId) ?? 0)
      : null,
  }));
  const rankedGrades = actualWithDiagnostics.map(
    ({ relevanceGrade }) => relevanceGrade ?? 0,
  );

  const knownRelevanceGrades = evalCase.relevant.map(({ grade }) => grade);
  const relevantTotal = knownRelevanceGrades.filter(
    (grade) => grade >= MIN_RELEVANT_GRADE,
  ).length;
  const relevantRetrievedAt5 = rankedGrades
    .slice(0, 5)
    .filter((grade) => grade >= MIN_RELEVANT_GRADE).length;

  const metricsByK = new Map(
    retrievalMetricKs.map((k) => [
      k,
      {
        recall: recallAtK(rankedGrades, relevantTotal, k),
        nDCG: nDCGAtK(rankedGrades, knownRelevanceGrades, k),
      },
    ]),
  );

  const retrievedChunkIds = new Set(actual.map(({ chunkId }) => chunkId));

  const getJudgmentCoverage = (limit: number) => {
    const topCandidates = actualWithDiagnostics.slice(0, limit);
    const unjudgedCount = topCandidates.filter(
      ({ relevanceGrade }) => relevanceGrade === null,
    ).length;

    return {
      coverage:
        topCandidates.length > 0
          ? (topCandidates.length - unjudgedCount) / topCandidates.length
          : null,
      unjudgedCount,
    };
  };

  const judgmentCoverageAt5 = getJudgmentCoverage(5);
  const judgmentCoverageAt10 = getJudgmentCoverage(10);
  const judgmentCoverageAt15 = getJudgmentCoverage(15);

  return {
    caseId: evalCase.id,
    description: evalCase.description,
    tags: evalCase.tags,
    relevance: evalCase.relevant,
    actual: actualWithDiagnostics,
    missingJudgedTargets: evalCase.relevant.filter(
      ({ chunkId }) => !retrievedChunkIds.has(chunkId),
    ),
    unjudgedRetrieved: actualWithDiagnostics.filter(
      ({ relevanceGrade }) => relevanceGrade === null,
    ),
    metrics: {
      recallAt5: metricsByK.get(5)?.recall ?? 0,
      recallAt10: metricsByK.get(10)?.recall ?? 0,
      recallAt15: metricsByK.get(15)?.recall ?? 0,
      nDCGAt5: metricsByK.get(5)?.nDCG ?? 0,
      nDCGAt10: metricsByK.get(10)?.nDCG ?? 0,
      nDCGAt15: metricsByK.get(15)?.nDCG ?? 0,
      reciprocalRank: reciprocalRank(rankedGrades),
      relevantRetrievedAt5,
      relevantTotal,
      judgmentCoverageAt5: judgmentCoverageAt5.coverage,
      judgmentCoverageAt10: judgmentCoverageAt10.coverage,
      judgmentCoverageAt15: judgmentCoverageAt15.coverage,
      unjudgedRetrievedAt5: judgmentCoverageAt5.unjudgedCount,
      unjudgedRetrievedAt10: judgmentCoverageAt10.unjudgedCount,
      unjudgedRetrievedAt15: judgmentCoverageAt15.unjudgedCount,
    },
  };
};

export type { RankedCandidate, RetrievalCaseMetrics, RetrievalCaseScore };
export { scoreKnowledgeBaseRetrievalCase };
