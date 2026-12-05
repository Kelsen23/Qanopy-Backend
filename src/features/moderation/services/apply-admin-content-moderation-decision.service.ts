import mongoose from "mongoose";

import { syncQuestionModerationStatusFromVersions } from "./question-moderation-status.service.js";
import { queueContentPipelineRoute } from "../../question/services/pipeline-router/pipeline-routing.service.js";

import { getContentTypeLabel } from "../../../shared/content/content-type-label.util.js";
import HttpError from "../../../infrastructure/http/utils/http-error.util.js";
import clearModeratedContentCache from "../utils/clear-moderated-content-cache.util.js";

import Question from "../../question/models/question.model.js";
import Answer from "../../question/models/answer.model.js";
import Reply from "../../question/models/reply.model.js";
import QuestionVersion from "../../question/models/question-version.model.js";
import AiAnswerFeedback from "../../ai-answer/models/ai-answer-feedback.model.js";

const applyAdminContentModerationDecisionService = async (
  contentId: string,
  contentType: "QUESTION" | "ANSWER" | "REPLY" | "AI_ANSWER_FEEDBACK",
  moderationStatus: "APPROVED" | "FLAGGED" | "REJECTED",
  version?: number,
) => {
  const moderationUpdatedAt = new Date();
  const session = await mongoose.startSession();

  let effectiveVersion: number | undefined = version;
  try {
    await session.withTransaction(async () => {
      if (contentType === "QUESTION") {
        const questionForVersion = await Question.findById(contentId)
          .select("currentVersion isActive")
          .session(session);

        if (!questionForVersion || !questionForVersion.isActive) {
          throw new HttpError("Question not found", 404);
        }

        if (effectiveVersion === undefined) {
          effectiveVersion = questionForVersion.currentVersion as number;
        }

        const existingQuestionVersion = await QuestionVersion.findOne({
          questionId: contentId,
          version: effectiveVersion,
        })
          .select("_id")
          .session(session);

        if (!existingQuestionVersion) {
          throw new HttpError("Question version not found", 404);
        }

        const updatedQuestionVersion = await QuestionVersion.findOneAndUpdate(
          { questionId: contentId, version: effectiveVersion },
          { moderationStatus, moderationUpdatedAt },
          { returnDocument: "after", session },
        );

        if (!updatedQuestionVersion) {
          throw new HttpError("Question version not found", 404);
        }

        await syncQuestionModerationStatusFromVersions({
          questionId: contentId,
          moderationUpdatedAt,
          session,
        });

        return;
      }

      const model =
        contentType === "ANSWER"
          ? Answer
          : contentType === "REPLY"
            ? Reply
            : AiAnswerFeedback;
      const contentModel = model as any;

      const existingContent = await contentModel
        .findById(contentId)
        .select("moderationStatus moderationRevision isActive")
        .session(session);

      if (!existingContent || !existingContent.isActive) {
        throw new HttpError(
          `${getContentTypeLabel(contentType)} not found`,
          404,
        );
      }

      if (effectiveVersion === undefined) {
        effectiveVersion = existingContent.moderationRevision as number;
      }

      const updatedContent = await contentModel.findOneAndUpdate(
        {
          _id: contentId,
          moderationRevision: effectiveVersion,
          isActive: true,
        },
        { moderationStatus, moderationUpdatedAt },
        { returnDocument: "after", session },
      );

      if (!updatedContent || !updatedContent.isActive) {
        throw new HttpError(
          `${getContentTypeLabel(contentType)} not found`,
          404,
        );
      }
    });

    if (effectiveVersion !== undefined || contentType !== "QUESTION") {
      await clearModeratedContentCache(
        contentType,
        contentId,
        effectiveVersion,
      );
    }

    if (contentType === "QUESTION" && effectiveVersion !== undefined) {
      await queueContentPipelineRoute({
        contentType: "QUESTION",
        contentId,
        version: effectiveVersion,
      });
    }
  } finally {
    session.endSession();
  }
};

export default applyAdminContentModerationDecisionService;
