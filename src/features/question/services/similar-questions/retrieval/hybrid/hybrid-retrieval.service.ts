import type {
  HybridCorpusSource,
  RetrievalCandidate,
  RetrievalInput,
  RrfWeights,
} from "../retrieval.types.js";

import { loadCurrentEligibleQuestionDocuments } from "../bm25/bm25-corpus.service.js";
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
import { findSimilarQuestionCandidates } from "../../similar-questions-search.service.js";
import {
  denseCandidateLimit,
  similarQuestionResultLimit,
} from "../../similar-questions.shared.js";
import {
  filterEligibleCandidates,
  makeEligibleQuestionVersionSet,
} from "../dense/dense-validation.service.js";
import {
  loadCurrentEligibleQuestionVersionsById,
  loadCurrentEligibleQuestionVersions,
  loadCurrentLiveEligibleQuestionVersionsById,
  streamDenseEmbeddings,
} from "../dense/dense-corpus.service.js";

const defaultHybridCorpus: HybridCorpusSource = {
  loadCurrentEligibleQuestionVersions,
  streamDenseEmbeddings,
  loadCurrentEligibleQuestionVersionsById,
  loadCurrentEligibleQuestionDocuments,
  loadCurrentEligibleQuestionDocumentsById:
    loadCurrentLiveEligibleQuestionVersionsById,
};

type HybridRetrievalRequest = RetrievalInput & {
  queryVector?: number[];
  model?: string;
  resultLimit?: number;
  rrfWeights?: RrfWeights;
  corpus?: HybridCorpusSource;
};

const makeCandidateKey = (candidate: RetrievalCandidate) =>
  `${candidate.questionId}:${candidate.version}`;

const findHybridQuestionCandidates = async ({
  sourceQuestionId,
  sourceVersion,
  title,
  body,
  tags,
  limit = denseCandidateLimit,
  queryVector,
  model,
  resultLimit = similarQuestionResultLimit,
  rrfWeights,
  corpus = defaultHybridCorpus,
}: HybridRetrievalRequest): Promise<RetrievalCandidate[]> => {
  const denseCandidates = await findSimilarQuestionCandidates({
    sourceQuestionId,
    sourceVersion,
    title,
    body,
    tags,
    limit,
    queryVector,
    model,
    resultLimit: limit,
    corpus,
  });

  const index = await getBm25Index(corpus, tokenizeBm25);
  const bm25Candidates = scoreBm25Index({
    query: {
      questionId: sourceQuestionId,
      version: sourceVersion,
      title,
      body,
      tags,
    },
    index,
    sourceQuestionId,
    limit,
  });

  const weights = rrfWeights ?? { dense: 1, bm25: 1 };
  const fusedCandidates = fuseByReciprocalRank({
    branches: [
      { name: "dense", candidates: denseCandidates, weight: weights.dense },
      {
        name: "bm25",
        candidates: bm25Candidates,
        weight: weights.bm25 ?? 1,
      },
    ],
    getCandidateKey: makeCandidateKey,
    k: reciprocalRankFusionDefaultK,
  })
    .map(({ candidate, score, ranks, branchCandidates }) => ({
      ...candidate,
      score,
      retrievalVersion: "hybrid-v1",
      model: branchCandidates.dense?.model ?? "hybrid",
      representationVersion: "hybrid-v1",
      diagnostics: {
        dense: branchCandidates.dense
          ? { rank: ranks.dense!, score: branchCandidates.dense.score }
          : undefined,
        bm25: branchCandidates.bm25
          ? { rank: ranks.bm25!, score: branchCandidates.bm25.score }
          : undefined,
        rrf: { k: reciprocalRankFusionDefaultK, weights },
      },
    }))
    .sort(
      (left, right) =>
        right.score - left.score ||
        left.questionId.localeCompare(right.questionId) ||
        left.version - right.version,
    )
    .slice(0, Math.max(limit, denseCandidateLimit));
  const eligibleVersions = makeEligibleQuestionVersionSet(
    await corpus.loadCurrentEligibleQuestionDocumentsById(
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
  findHybridQuestionCandidates,
  invalidateBm25Index,
};

export default findHybridQuestionCandidates;
