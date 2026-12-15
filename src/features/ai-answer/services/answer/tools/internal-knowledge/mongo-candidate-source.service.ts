import mongoose from "mongoose";

import type {
  InternalKnowledgeQuestionVersion,
  InternalKnowledgeSimilarQuestionEdge,
} from "./internal-knowledge.types.js";

import Question from "../../../../../question/models/question.model.js";
import QuestionVersion from "../../../../../question/models/question-version.model.js";
import SimilarQuestion from "../../../../../question/models/similar-question.model.js";
import {
  aiAnswerSimilarQuestionResultLimit,
  aiAnswerSimilarQuestionScoreThreshold,
} from "../../../../../question/services/similar-questions/similar-questions.shared.js";
import {
  buildProcessingStateLookupStages,
  eligibleQuestionProcessingStateMatch,
} from "../../../../../question/services/processing-state/question-processing-state.query.js";

type LoadSimilarQuestionEdgesInput = {
  sourceQuestionId: string;
  sourceQuestionVersion: number;
  retrievalVersion: string;
};

const loadCurrentSourceIsReady = async ({
  sourceQuestionId,
  sourceQuestionVersion,
}: LoadSimilarQuestionEdgesInput) => {
  if (!mongoose.Types.ObjectId.isValid(sourceQuestionId)) return false;

  const sourceQuestionObjectId = new mongoose.Types.ObjectId(sourceQuestionId);
  const [question, questionVersion] = await Promise.all([
    Question.aggregate([
      {
        $match: {
          _id: sourceQuestionObjectId,
          currentVersion: sourceQuestionVersion,
          isActive: true,
          isDeleted: false,
        },
      },
      ...buildProcessingStateLookupStages({
        match: {
          ...eligibleQuestionProcessingStateMatch,
          similarQuestionsStatus: "READY",
          similarQuestionsComputedVersion: sourceQuestionVersion,
        },
      }),
      { $limit: 1 },
      { $project: { _id: 1 } },
    ]),
    QuestionVersion.exists({
      questionId: sourceQuestionObjectId,
      version: sourceQuestionVersion,
      isActive: true,
      moderationStatus: { $in: ["APPROVED", "FLAGGED"] },
    }),
  ]);

  return question.length > 0 && Boolean(questionVersion);
};

const loadReadySimilarQuestionEdges = async (
  input: LoadSimilarQuestionEdgesInput,
): Promise<InternalKnowledgeSimilarQuestionEdge[] | null> => {
  const sourceIsReady = await loadCurrentSourceIsReady(input);

  if (!sourceIsReady) return null;

  const edges = await SimilarQuestion.find({
    sourceQuestionId: input.sourceQuestionId,
    sourceVersion: input.sourceQuestionVersion,
    retrievalVersion: input.retrievalVersion,
    score: { $gte: aiAnswerSimilarQuestionScoreThreshold },
  })
    .sort({ rank: 1 })
    .limit(aiAnswerSimilarQuestionResultLimit)
    .select("targetQuestionId targetVersion rank score")
    .lean();

  return edges.map((edge) => ({
    questionId: String(edge.targetQuestionId),
    questionVersion: edge.targetVersion,
    rank: edge.rank,
    score: edge.score,
  }));
};

const loadEligibleCurrentCandidateVersions = async (
  references: InternalKnowledgeQuestionVersion[],
  excludedQuestionId: string,
): Promise<InternalKnowledgeQuestionVersion[]> => {
  const candidateIds = [
    ...new Set(
      references
        .map(({ questionId }) => questionId)
        .filter((questionId) => questionId !== excludedQuestionId)
        .filter((questionId) => mongoose.Types.ObjectId.isValid(questionId)),
    ),
  ].map((questionId) => new mongoose.Types.ObjectId(questionId));

  if (candidateIds.length === 0) return [];

  const currentQuestions = await Question.aggregate([
    {
      $match: {
        _id: { $in: candidateIds },
        isActive: true,
        isDeleted: false,
      },
    },
    ...buildProcessingStateLookupStages({
      match: eligibleQuestionProcessingStateMatch,
    }),
    { $project: { _id: 1, currentVersion: 1 } },
  ]);
  const currentVersions: InternalKnowledgeQuestionVersion[] = currentQuestions.map(
    (question) => ({
      questionId: String(question._id),
      questionVersion: question.currentVersion,
    }),
  );

  if (currentVersions.length === 0) return [];

  const eligibleQuestionVersions = await QuestionVersion.find({
    $or: currentVersions.map(({ questionId, questionVersion }) => ({
      questionId: new mongoose.Types.ObjectId(questionId),
      version: questionVersion,
      isActive: true,
      moderationStatus: { $in: ["APPROVED", "FLAGGED"] },
    })),
  })
    .select("questionId version")
    .lean();
  const eligibleIdentities = new Set(
    eligibleQuestionVersions.map(
      ({ questionId, version }) => `${String(questionId)}:${version}`,
    ),
  );

  return currentVersions.filter(({ questionId, questionVersion }) =>
    eligibleIdentities.has(`${questionId}:${questionVersion}`),
  );
};

export {
  loadEligibleCurrentCandidateVersions,
  loadReadySimilarQuestionEdges,
};
