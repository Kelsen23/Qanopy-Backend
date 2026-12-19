import type {
  DenseSparseBm25CorpusSource,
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
  getBm25Index,
  invalidateBm25Index,
} from "../bm25/bm25-index.service.js";
import {
  bm25RetrievalVersion,
  scoreBm25Index,
  tokenizeBm25,
} from "../bm25/bm25-scoring.service.js";
import {
  fuseByReciprocalRank,
  reciprocalRankFusionDefaultK,
} from "../../../../../../shared/retrieval/reciprocal-rank-fusion.util.js";
import {
  loadCurrentEligibleQuestionDocuments,
  loadCurrentEligibleQuestionDocumentsById,
} from "../bm25/bm25-corpus.service.js";
import {
  loadCurrentEligibleQuestionVersions,
  loadCurrentLiveEligibleQuestionVersionsById,
  streamDenseEmbeddings,
} from "../dense/dense-corpus.service.js";
import {
  sparseModel as defaultSparseModel,
  streamSparseEmbeddings,
} from "../splade/sparse-corpus.service.js";

const defaultDenseSparseBm25Corpus: DenseSparseBm25CorpusSource = {
  loadCurrentEligibleQuestionVersions,
  loadCurrentEligibleQuestionVersionsById:
    loadCurrentLiveEligibleQuestionVersionsById,
  streamDenseEmbeddings,
  streamSparseEmbeddings,
  loadCurrentEligibleQuestionDocuments,
  loadCurrentEligibleQuestionDocumentsById,
};

type DenseSpladeBm25RetrievalRequest = RetrievalInput & {
  queryVector?: number[];
  querySparseVector?: { indices: number[]; values: number[] };
  denseModel?: string;
  sparseModel?: string;
  resultLimit?: number;
  rrfWeights?: RrfWeights;
  corpus?: DenseSparseBm25CorpusSource;
};

const fuseDenseSpladeBm25ByReciprocalRank = ({
  denseCandidates,
  sparseCandidates,
  bm25Candidates,
  limit,
  weights,
}: {
  denseCandidates: RetrievalCandidate[];
  sparseCandidates: RetrievalCandidate[];
  bm25Candidates: RetrievalCandidate[];
  limit: number;
  weights?: RrfWeights;
}) => {
  const resolvedWeights = weights ?? { dense: 1, sparse: 1, bm25: 1 };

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
      {
        name: "bm25",
        candidates: bm25Candidates,
        weight: resolvedWeights.bm25 ?? 1,
      },
    ],
    getCandidateKey: (candidate) =>
      `${candidate.questionId}:${candidate.version}`,
    k: reciprocalRankFusionDefaultK,
  })
    .map(({ candidate, score, ranks, branchCandidates }) => ({
      ...candidate,
      score,
      retrievalVersion: "dense-splade-bm25-v1",
      model: "dense-splade-bm25",
      representationVersion: "dense-splade-bm25-v1",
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
        bm25: branchCandidates.bm25
          ? {
              rank: ranks.bm25!,
              score: branchCandidates.bm25.score,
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

const findDenseSpladeBm25QuestionCandidates = async ({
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
  corpus = defaultDenseSparseBm25Corpus,
}: DenseSpladeBm25RetrievalRequest): Promise<RetrievalCandidate[]> => {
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
  const bm25Candidates = scoreBm25Index({
    query: {
      questionId: sourceQuestionId,
      version: sourceVersion,
      title,
      body,
      tags,
    },
    index: await getBm25Index(corpus, tokenizeBm25),
    sourceQuestionId,
    limit,
  });
  const fusedCandidates = fuseDenseSpladeBm25ByReciprocalRank({
    denseCandidates,
    sparseCandidates,
    bm25Candidates,
    limit,
    weights: rrfWeights,
  });
  const eligibleVersions = makeEligibleQuestionVersionSet(
    await corpus.loadCurrentEligibleQuestionVersionsById(
      fusedCandidates.map((candidate) => candidate.questionId),
    ),
  );

  return filterEligibleCandidates(
    fusedCandidates,
    eligibleVersions,
    sourceQuestionId,
  ).slice(0, resultLimit);
};

export {
  bm25RetrievalVersion,
  findDenseSpladeBm25QuestionCandidates,
  fuseDenseSpladeBm25ByReciprocalRank,
  invalidateBm25Index,
};

export default findDenseSpladeBm25QuestionCandidates;
