import type {
  DenseSparseCorpusSource,
  RetrievalCandidate,
  RetrievalInput,
  RrfWeights,
} from "../retrieval.types.js";

import findSimilarQuestionCandidates from "../../similar-questions-search.service.js";
import {
  denseCandidateLimit,
  similarQuestionResultLimit,
} from "../../similar-questions.shared.js";
import { findSpladeQuestionCandidates } from "../splade/splade-retrieval.service.js";
import {
  filterEligibleCandidates,
  makeEligibleQuestionVersionSet,
} from "../dense/dense-validation.service.js";
import {
  loadCurrentEligibleQuestionVersions,
  loadCurrentLiveEligibleQuestionVersionsById,
  streamDenseEmbeddings,
} from "../dense/dense-corpus.service.js";
import {
  fuseByReciprocalRank,
  reciprocalRankFusionDefaultK,
} from "../../../../../../shared/retrieval/reciprocal-rank-fusion.util.js";
import {
  sparseModel as defaultSparseModel,
  streamSparseEmbeddings,
} from "../splade/sparse-corpus.service.js";

const defaultDenseSpladeCorpus: DenseSparseCorpusSource = {
  loadCurrentEligibleQuestionVersions,
  loadCurrentEligibleQuestionVersionsById:
    loadCurrentLiveEligibleQuestionVersionsById,
  streamDenseEmbeddings,
  streamSparseEmbeddings,
};

type DenseSpladeRetrievalRequest = RetrievalInput & {
  queryVector?: number[];
  querySparseVector?: { indices: number[]; values: number[] };
  denseModel?: string;
  sparseModel?: string;
  resultLimit?: number;
  rrfWeights?: RrfWeights;
  corpus?: DenseSparseCorpusSource;
};

const fuseDenseAndSparseByReciprocalRank = ({
  denseCandidates,
  sparseCandidates,
  limit,
  weights,
}: {
  denseCandidates: RetrievalCandidate[];
  sparseCandidates: RetrievalCandidate[];
  limit: number;
  weights?: RrfWeights;
}) => {
  const resolvedWeights = weights ?? { dense: 1, sparse: 1 };

  return fuseByReciprocalRank({
    branches: [
      {
        name: "dense",
        candidates: denseCandidates,
        weight: resolvedWeights.dense,
      },
      {
        name: "sparse",
        candidates: sparseCandidates,
        weight: resolvedWeights.sparse ?? 1,
      },
    ],
    getCandidateKey: (candidate) =>
      `${candidate.questionId}:${candidate.version}`,
    k: reciprocalRankFusionDefaultK,
  })
    .map(({ candidate, score, ranks, branchCandidates }) => ({
      ...candidate,
      score,
      retrievalVersion: "dense-splade-v1",
      model: "dense-splade",
      representationVersion: "dense-splade-v1",
      diagnostics: {
        dense: branchCandidates.dense
          ? {
              rank: ranks.dense!,
              score: branchCandidates.dense.score,
            }
          : undefined,
        sparse: branchCandidates.sparse
          ? {
              rank: ranks.sparse!,
              score: branchCandidates.sparse.score,
            }
          : undefined,
        rrf: { k: reciprocalRankFusionDefaultK, weights: resolvedWeights },
      },
    }))
    .sort(
      (left, right) =>
        right.score - left.score ||
        left.questionId.localeCompare(right.questionId) ||
        left.version - right.version,
    )
    .slice(0, limit);
};

const findDenseSpladeQuestionCandidates = async ({
  sourceQuestionId,
  sourceVersion,
  title,
  body,
  tags,
  limit = denseCandidateLimit,
  queryVector,
  querySparseVector,
  denseModel,
  sparseModel,
  resultLimit = similarQuestionResultLimit,
  rrfWeights,
  corpus = defaultDenseSpladeCorpus,
}: DenseSpladeRetrievalRequest): Promise<RetrievalCandidate[]> => {
  const [denseCandidates, sparseCandidates] = await Promise.all([
    findSimilarQuestionCandidates({
      sourceQuestionId,
      sourceVersion,
      title,
      body,
      tags,
      limit,
      queryVector,
      model: denseModel,
      resultLimit: limit,
      corpus,
    }),
    findSpladeQuestionCandidates({
      sourceQuestionId,
      sourceVersion,
      title,
      body,
      tags,
      limit,
      querySparseVector,
      model: sparseModel ?? defaultSparseModel,
      resultLimit: limit,
      corpus,
    }),
  ]);

  const fusedCandidates = fuseDenseAndSparseByReciprocalRank({
    denseCandidates,
    sparseCandidates,
    limit,
    weights: rrfWeights,
  });
  const postvalidatedVersions = makeEligibleQuestionVersionSet(
    await corpus.loadCurrentEligibleQuestionVersionsById(
      fusedCandidates.map((candidate) => candidate.questionId),
    ),
  );

  return filterEligibleCandidates(
    fusedCandidates,
    postvalidatedVersions,
    sourceQuestionId,
  ).slice(0, resultLimit);
};

export {
  findDenseSpladeQuestionCandidates,
  fuseDenseAndSparseByReciprocalRank,
};

export default findDenseSpladeQuestionCandidates;
