import mongoose from "mongoose";

import { queueQuestionContentFinalize } from "../content-finalize/content-finalize-queue.service.js";
import { findOneAndUpdateQuestionProcessingState } from "../processing-state/question-processing-state.service.js";
import { toPublicQuestion } from "../question.response.js";

import { getRedisCacheClient } from "../../../../infrastructure/redis/redis.config.js";

import HttpError from "../../../../infrastructure/http/utils/http-error.util.js";
import {
  clearQuestionDiscoveryCache,
  clearVersionHistoryCache,
} from "../../../../infrastructure/cache/clear-cache.util.js";

import Question from "../../models/question.model.js";

const editQuestion = async (
  userId: string,
  questionId: string,
  reqBody: { title: string; body: string; tags: string[] },
) => {
  const { title, body, tags } = reqBody;

  const cachedQuestion = await getRedisCacheClient().get(
    `question:${questionId}`,
  );
  const foundQuestion = cachedQuestion
    ? JSON.parse(cachedQuestion)
    : await Question.findById(questionId).lean();

  if (!foundQuestion) throw new HttpError("Question not found", 404);

  if (foundQuestion.isDeleted || !foundQuestion.isActive)
    throw new HttpError("Question not active", 410);

  const hasSameTags =
    tags.length === foundQuestion.tags.length &&
    [...tags].sort().join(",") === [...foundQuestion.tags].sort().join(",");

  if (
    title === foundQuestion.title &&
    body === foundQuestion.body &&
    hasSameTags
  )
    throw new HttpError(
      "In order to edit the question, at least one field must be different from the old one",
      400,
    );

  if (foundQuestion.userId?.toString() !== userId)
    throw new HttpError("Unauthorized to edit question", 403);

  const newVersion = Number(foundQuestion.currentVersion ?? 0) + 1;
  const session = await mongoose.startSession();

  let editedQuestion: any;
  let editedProcessingState: any;

  try {
    await session.withTransaction(async () => {
      editedQuestion = await Question.findOneAndUpdate(
        {
          _id: foundQuestion._id || foundQuestion.id,
          currentVersion: foundQuestion.currentVersion,
          isActive: true,
          isDeleted: false,
        },
        {
          title,
          body,
          tags,
          currentVersion: newVersion,
          basedOnVersion: foundQuestion.currentVersion,
          lastRollbackVersion: null,
        },
        { returnDocument: "after", session },
      );

      if (!editedQuestion) throw new HttpError("Question changed", 409);

      editedProcessingState = await findOneAndUpdateQuestionProcessingState({
        questionId: editedQuestion._id,
        questionVersion: foundQuestion.currentVersion,
        set: {
          questionVersion: newVersion,
          moderationStatus: "PENDING",
          moderationUpdatedAt: null,
          moderationSourceVersion: newVersion,
          questionEligibilityStatus: "PENDING",
          questionEligibilityUpdatedAt: null,
          questionEligibilitySourceVersion: newVersion,
          securityVerifierStatus: "NOT_REQUIRED",
          securityVerifierUpdatedAt: null,
          securityVerifierSourceVersion: newVersion,
          embeddingStatus: "NOT_STARTED",
          similarQuestionsStatus: "NOT_STARTED",
          similarQuestionsComputedAt: null,
          similarQuestionsComputedVersion: null,
        },
        session,
      });

      if (!editedProcessingState) {
        throw new Error("Question processing state missing or stale");
      }
    });
  } finally {
    await session.endSession();
  }

  await queueQuestionContentFinalize({
    userId,
    entityId: String(editedQuestion?._id),
    version: newVersion,
    basedOnVersion: newVersion - 1,
    title,
    body,
    tags,
    moderationStatus: "PENDING",
    moderationUpdatedAt: null,
  });

  await getRedisCacheClient().del(`question:${editedQuestion?._id}`);
  await clearQuestionDiscoveryCache();
  await clearVersionHistoryCache(questionId);

  const { aiAnswerAutoGeneration: _aiAnswerAutoGeneration, ...publicQuestion } =
    toPublicQuestion(editedQuestion, editedProcessingState);

  return {
    message: "Successfully edited question",
    editedQuestion: publicQuestion,
  };
};

export default editQuestion;
