import z from "zod";

import type { AnnQueryRecallScore } from "./score.js";

const annRecallSummaryAtKSchema = z
  .object({
    candidateDepth: z.number().int().positive(),
    queryCount: z.number().int().positive(),
    meanRecall: z.number().min(0).max(1),
    medianRecall: z.number().min(0).max(1),
    minimumRecall: z.number().min(0).max(1),
  })
  .strict();

type AnnRecallSummaryAtK = {
  candidateDepth: number;
  queryCount: number;
  meanRecall: number;
  medianRecall: number;
  minimumRecall: number;
};

const calculateMean = (values: number[]) =>
  values.reduce((total, value) => total + value, 0) / values.length;

const calculateMedian = (values: number[]) => {
  const sortedValues = [...values].sort((left, right) => left - right);
  const middleIndex = Math.floor(sortedValues.length / 2);

  return sortedValues.length % 2 === 1
    ? sortedValues[middleIndex]
    : ((sortedValues[middleIndex - 1] ?? 0) +
        (sortedValues[middleIndex] ?? 0)) /
        2;
};

const summarizeAnnRecall = (
  queryScores: AnnQueryRecallScore[],
): AnnRecallSummaryAtK[] => {
  const scoresByDepth = new Map<number, number[]>();

  for (const queryScore of queryScores) {
    for (const score of queryScore.scores) {
      const recallScores = scoresByDepth.get(score.candidateDepth) ?? [];
      recallScores.push(score.recall);
      scoresByDepth.set(score.candidateDepth, recallScores);
    }
  }

  return [...scoresByDepth.entries()]
    .sort(([leftDepth], [rightDepth]) => leftDepth - rightDepth)
    .map(([candidateDepth, recalls]) => ({
      candidateDepth,
      queryCount: recalls.length,
      meanRecall: calculateMean(recalls),
      medianRecall: calculateMedian(recalls),
      minimumRecall: Math.min(...recalls),
    }));
};

export { annRecallSummaryAtKSchema, summarizeAnnRecall };
export type { AnnRecallSummaryAtK };
