import generateEmbedding from "../ai/generate-embedding.service.js";
import buildQuestionEmbeddingInput from "../embedding/dense/question-embedding-text.service.js";

import {
  denseRepresentationVersion,
  loadCurrentEligibleQuestionVersions,
  loadCurrentEligibleQuestionVersionsById,
  searchDenseEmbeddings,
  streamDenseEmbeddings,
} from "./retrieval/dense/dense-corpus.service.js";
import {
  scanDenseEmbeddings,
  selectTopCandidates,
} from "./retrieval/dense/dense-scoring.service.js";
import {
  filterEligibleCandidates,
  makeEligibleQuestionVersionSet,
} from "./retrieval/dense/dense-validation.service.js";
import type {
  DenseCorpusSource,
  RetrievalCandidate,
  RetrievalInput,
} from "./retrieval/retrieval.types.js";
import {
  denseCandidateLimit,
  similarQuestionResultLimit,
  similarQuestionScoreThreshold,
} from "./similar-questions.shared.js";

type DenseRetrievalRequest = RetrievalInput & {
  queryVector?: number[];
  model?: string;
  resultLimit?: number;
  scoreThreshold?: number;
  corpus?: DenseCorpusSource;
};

const findSimilarQuestionCandidates = async ({
  sourceQuestionId,
  title,
  body,
  limit = denseCandidateLimit,
  queryVector,
  model: requestedModel,
  resultLimit = similarQuestionResultLimit,
  scoreThreshold = similarQuestionScoreThreshold,
  corpus = {
    loadCurrentEligibleQuestionVersions,
    streamDenseEmbeddings,
    loadCurrentEligibleQuestionVersionsById,
    searchDenseEmbeddings,
  },
}: DenseRetrievalRequest): Promise<RetrievalCandidate[]> => {
  let vector = queryVector;
  let model = requestedModel;

  if (!vector) {
    const generated = await generateEmbedding(
      buildQuestionEmbeddingInput({ title, body }).text,
    );

    vector = generated.embedding;
    model = generated.model;
  }

  if (!model) throw new Error("Dense retrieval requires an embedding model");

  if (corpus.searchDenseEmbeddings) {
    const candidates = (
      await corpus.searchDenseEmbeddings({
        queryVector: vector,
        model,
        limit: Math.max(limit, denseCandidateLimit),
      })
    ).filter((candidate) => candidate.score >= scoreThreshold);

    const postvalidatedVersions = makeEligibleQuestionVersionSet(
      await corpus.loadCurrentEligibleQuestionVersionsById(
        candidates.map((candidate) => candidate.questionId),
      ),
    );

    return selectTopCandidates(
      filterEligibleCandidates(
        candidates,
        postvalidatedVersions,
        sourceQuestionId,
      ),
      resultLimit,
    );
  }

  const prevalidatedVersions = makeEligibleQuestionVersionSet(
    await corpus.loadCurrentEligibleQuestionVersions(),
  );
  const embeddingCursor = corpus.streamDenseEmbeddings({ model });
  try {
    const candidates = await scanDenseEmbeddings({
      queryVector: vector,
      embeddings: embeddingCursor,
      eligibleVersions: prevalidatedVersions,
      sourceQuestionId,
      limit: Math.max(limit, denseCandidateLimit),
      scoreThreshold,
    });

    const postvalidatedVersions = makeEligibleQuestionVersionSet(
      await corpus.loadCurrentEligibleQuestionVersionsById(
        candidates.map((candidate) => candidate.questionId),
      ),
    );

    return selectTopCandidates(
      filterEligibleCandidates(
        candidates,
        postvalidatedVersions,
        sourceQuestionId,
      ),
      resultLimit,
    );
  } finally {
    await embeddingCursor.close?.();
  }
};

export { denseRepresentationVersion, findSimilarQuestionCandidates };
export default findSimilarQuestionCandidates;
