import type { QuestionEmbeddingJobData } from "../embedding/dense/question-embedding.shared.js";

import generateEmbedding from "../ai/generate-embedding.service.js";
import runQuestionEmbeddingReadySideEffects from "../embedding/dense/question-embedding-side-effects.service.js";
import {
  finalizeQuestionEmbedding,
  loadCurrentQuestionVersionForEmbedding,
  loadReadyQuestionForEmbeddingSideEffects,
  lockQuestionForEmbedding,
  resetQuestionEmbeddingProcessing,
} from "../embedding/dense/question-embedding-state.service.js";
import buildQuestionEmbeddingInput from "../embedding/dense/question-embedding-text.service.js";
import { denseRepresentationVersion } from "../embedding/dense/question-embedding.shared.js";

import { getLlmFeatureRoute } from "../../../../infrastructure/llm-gateway/llm-gateway.config.js";

import QuestionEmbedding from "../../models/question-embedding.model.js";

const runReadySideEffectsIfCurrent = async ({
  questionId,
  version,
}: {
  questionId: string;
  version: number;
}) => {
  const readyQuestion = await loadReadyQuestionForEmbeddingSideEffects(
    questionId,
    version,
  );

  if (!readyQuestion) return;

  await runQuestionEmbeddingReadySideEffects({
    questionId,
    version,
    userId: String(readyQuestion.userId),
  });
};

const processQuestionEmbeddingJob = async ({
  questionId,
  version,
}: QuestionEmbeddingJobData) => {
  const locked = await lockQuestionForEmbedding(questionId, version);

  if (!locked) {
    await runReadySideEffectsIfCurrent({ questionId, version });
    return;
  }

  const questionVersion = await loadCurrentQuestionVersionForEmbedding(
    questionId,
    version,
  );

  if (!questionVersion) {
    await resetQuestionEmbeddingProcessing(questionId, version);
    return;
  }

  const { text } = buildQuestionEmbeddingInput({
    title: questionVersion.title,
    body: questionVersion.body,
  });

  const existingEmbedding = await QuestionEmbedding.findOne({
    questionId,
    version,
    model: getLlmFeatureRoute("embeddings").primary.model,
    representationVersion: denseRepresentationVersion,
  }).lean();

  if (existingEmbedding?.vector?.length) {
    const updated = await finalizeQuestionEmbedding({
      questionId,
      version,
      embedding: existingEmbedding.vector,
      model: existingEmbedding.model,
    });

    if (updated.questionUpdated) {
      await runReadySideEffectsIfCurrent({ questionId, version });
    }

    return;
  }

  let generated;
  try {
    generated = await generateEmbedding(text);
  } catch (error) {
    await resetQuestionEmbeddingProcessing(questionId, version);
    throw error;
  }

  const updated = await finalizeQuestionEmbedding({
    questionId,
    version,
    embedding: generated.embedding,
    model: generated.model,
  });

  if (!updated.questionUpdated) return;

  await runReadySideEffectsIfCurrent({ questionId, version });
};

export default processQuestionEmbeddingJob;
