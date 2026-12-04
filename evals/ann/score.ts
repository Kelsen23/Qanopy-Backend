import z from "zod";

const annRecallAtKScoreSchema = z
  .object({
    candidateDepth: z.number().int().positive(),
    evaluatedDepth: z.number().int().positive(),
    overlapCount: z.number().int().nonnegative(),
    recall: z.number().min(0).max(1),
    exactNeighborIds: z.array(z.string().min(1)),
    approximateNeighborIds: z.array(z.string().min(1)),
    missingNeighborIds: z.array(z.string().min(1)),
  })
  .strict();

const annQueryRecallScoreSchema = z
  .object({
    queryId: z.string().min(1),
    scores: z.array(annRecallAtKScoreSchema).min(1),
  })
  .strict();

type AnnRecallAtKScore = {
  candidateDepth: number;
  evaluatedDepth: number;
  overlapCount: number;
  recall: number;
  exactNeighborIds: string[];
  approximateNeighborIds: string[];
  missingNeighborIds: string[];
};

type AnnQueryRecallScore = {
  queryId: string;
  scores: AnnRecallAtKScore[];
};

type ScoreAnnRecallInput = {
  queryId: string;
  exactNeighborIds: string[];
  approximateNeighborIds: string[];
  candidateDepths: number[];
  corpusSize: number;
};

const assertUniqueIds = (ids: string[], name: string) => {
  if (new Set(ids).size !== ids.length) {
    throw new Error(`${name} must not contain duplicate IDs`);
  }
};

const scoreAnnRecall = ({
  queryId,
  exactNeighborIds,
  approximateNeighborIds,
  candidateDepths,
  corpusSize,
}: ScoreAnnRecallInput): AnnQueryRecallScore => {
  if (!queryId.trim()) {
    throw new Error("ANN recall scoring requires a query ID");
  }

  if (!Number.isSafeInteger(corpusSize) || corpusSize < 1) {
    throw new Error("ANN recall scoring requires a positive corpus size");
  }

  if (
    candidateDepths.length === 0 ||
    candidateDepths.some((depth) => !Number.isSafeInteger(depth) || depth < 1)
  ) {
    throw new Error(
      "ANN recall scoring requires positive integer candidate depths",
    );
  }

  if (new Set(candidateDepths).size !== candidateDepths.length) {
    throw new Error("ANN recall scoring candidate depths must be unique");
  }

  assertUniqueIds(exactNeighborIds, "Exact ANN neighbors");
  assertUniqueIds(approximateNeighborIds, "Approximate ANN neighbors");

  const maxCandidateDepth = Math.min(Math.max(...candidateDepths), corpusSize);

  if (exactNeighborIds.length < maxCandidateDepth) {
    throw new Error(
      "Exact ANN results do not cover the requested candidate depths",
    );
  }

  return {
    queryId,
    scores: candidateDepths.map((candidateDepth) => {
      const evaluatedDepth = Math.min(candidateDepth, corpusSize);
      const exactIds = exactNeighborIds.slice(0, evaluatedDepth);
      const approximateIds = approximateNeighborIds.slice(0, evaluatedDepth);
      const exactIdSet = new Set(exactIds);
      const approximateIdSet = new Set(approximateIds);
      const overlapCount = approximateIds.filter((id) =>
        exactIdSet.has(id),
      ).length;

      return {
        candidateDepth,
        evaluatedDepth,
        overlapCount,
        recall: overlapCount / evaluatedDepth,
        exactNeighborIds: exactIds,
        approximateNeighborIds: approximateIds,
        missingNeighborIds: exactIds.filter((id) => !approximateIdSet.has(id)),
      };
    }),
  };
};

export { annQueryRecallScoreSchema, annRecallAtKScoreSchema, scoreAnnRecall };
export type { AnnQueryRecallScore, AnnRecallAtKScore };
