import type { KnowledgeBaseRetrievalCandidate } from "../retrieval.types.js";

import {
  fuseByReciprocalRank,
  reciprocalRankFusionDefaultK,
} from "../../../../../shared/retrieval/reciprocal-rank-fusion.util.js";

const fuseKnowledgeBaseCandidatesByRrf = ({
  branches,
  limit,
  retrievalVersion,
}: {
  branches: Array<{
    name: "dense" | "bm25" | "sparse";
    candidates: KnowledgeBaseRetrievalCandidate[];
  }>;
  limit: number;
  retrievalVersion: string;
}) => {
  const weights = Object.fromEntries(branches.map(({ name }) => [name, 1]));
  const branchModels = branches
    .map(
      ({ name, candidates }) => `${name}:${candidates[0]?.model ?? "unknown"}`,
    )
    .join("+");
  const branchRepresentations = branches
    .map(
      ({ name, candidates }) =>
        `${name}:${candidates[0]?.representationVersion ?? "unknown"}`,
    )
    .join("+");

  return fuseByReciprocalRank({
    branches,
    getCandidateKey: (candidate) => candidate.chunkId,
    k: reciprocalRankFusionDefaultK,
  })
    .map(({ candidate, score, ranks, branchCandidates }) => ({
      ...candidate,
      score,
      retrievalVersion,
      diagnostics: {
        dense: branchCandidates.dense
          ? {
              rank: ranks.dense!,
              score: branchCandidates.dense.score,
            }
          : undefined,
        bm25: branchCandidates.bm25
          ? {
              rank: ranks.bm25!,
              score: branchCandidates.bm25.score,
            }
          : undefined,
        sparse: branchCandidates.sparse
          ? {
              rank: ranks.sparse!,
              score: branchCandidates.sparse.score,
            }
          : undefined,
        rrf: {
          k: reciprocalRankFusionDefaultK,
          weights,
        },
      },
    }))
    .sort(
      (left, right) =>
        right.score - left.score || left.chunkId.localeCompare(right.chunkId),
    )
    .slice(0, limit)
    .map((candidate) => ({
      ...candidate,
      model: branchModels,
      representationVersion: branchRepresentations,
    }));
};

export { fuseKnowledgeBaseCandidatesByRrf };
