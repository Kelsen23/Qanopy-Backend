import type {
  EligibleQuestionVersion,
  MultiVectorCorpusSource,
  MultiVectorEmbeddingRecord,
  MultiVectorEmbeddingStream,
} from "../retrieval.types.js";

import {
  loadCurrentLiveEligibleQuestionVersions,
  loadCurrentLiveEligibleQuestionVersionsById,
} from "../dense/dense-corpus.service.js";

import colbertConfig from "../../../../../../infrastructure/retrieval/colbert/colbert.config.js";
import QuestionMultiVectorEmbedding from "../../../../models/question-multi-vector-embedding.model.js";

const colbertRepresentationVersion = "colbert-v1";
const colbertModel = colbertConfig.model;

const loadCurrentEligibleQuestionVersions = async (): Promise<
  EligibleQuestionVersion[]
> => loadCurrentLiveEligibleQuestionVersions();

const streamMultiVectorEmbeddings = ({ model }: { model: string }) =>
  QuestionMultiVectorEmbedding.find({
    model,
    representationVersion: colbertRepresentationVersion,
  })
    .select(
      "questionId version vectors model dimensions tokenCount representationVersion",
    )
    .lean<MultiVectorEmbeddingRecord>()
    .cursor() as MultiVectorEmbeddingStream;

const defaultColbertCorpus: MultiVectorCorpusSource = {
  loadCurrentEligibleQuestionVersions,
  loadCurrentEligibleQuestionVersionsById:
    loadCurrentLiveEligibleQuestionVersionsById,
  streamMultiVectorEmbeddings,
};

export {
  colbertModel,
  colbertRepresentationVersion,
  defaultColbertCorpus,
  loadCurrentEligibleQuestionVersions,
  loadCurrentLiveEligibleQuestionVersionsById,
  streamMultiVectorEmbeddings,
};
