import { invalidateSimilarQuestions } from "../similar-questions/similar-questions-state.service.js";

import { getRedisCacheClient } from "../../../../infrastructure/redis/redis.config.js";

import {
  clearAiAnswerFeedbackCache,
  clearAnswerCache,
  clearQuestionDiscoveryCache,
  clearReplyCache,
} from "../../../../infrastructure/cache/clear-cache.util.js";
import { getContentTypeLabel } from "../../../../shared/content/content-type-label.util.js";
import HttpError from "../../../../infrastructure/http/utils/http-error.util.js";
import { makeJobId } from "../../../../shared/make-job-id.util.js";

import AiAnswer from "../../../ai-answer/models/ai-answer.model.js";
import AiAnswerFeedback from "../../../ai-answer/models/ai-answer-feedback.model.js";
import Answer from "../../models/answer.model.js";
import Question from "../../models/question.model.js";
import Reply from "../../models/reply.model.js";

import statsQueue from "../../../user/queues/stats.queue.js";

type TargetType = "QUESTION" | "ANSWER" | "REPLY" | "AI_ANSWER_FEEDBACK";

const modelMap = {
  QUESTION: Question,
  ANSWER: Answer,
  REPLY: Reply,
  AI_ANSWER_FEEDBACK: AiAnswerFeedback,
} as const;

const actionMap = {
  QUESTION: "DELETE_QUESTION",
  ANSWER: "DELETE_ANSWER",
  REPLY: "DELETE_REPLY",
} as const;

const deleteContent = async (
  userId: string,
  targetType: string,
  targetId: string,
) => {
  const model = modelMap[targetType as TargetType] as any;
  let foundContent: any;

  if (targetType === "QUESTION") {
    const cachedQuestion = await getRedisCacheClient().get(
      `question:${targetId}`,
    );
    foundContent = cachedQuestion
      ? JSON.parse(cachedQuestion)
      : await model.findById(targetId).lean();
  } else {
    foundContent = await model.findById(targetId).lean();
  }

  if (!foundContent) {
    throw new HttpError(`${getContentTypeLabel(targetType)} not found`, 404);
  }

  if (foundContent.userId?.toString() !== userId) {
    throw new HttpError(
      `Unauthorized to delete ${getContentTypeLabel(targetType)}`,
      403,
    );
  }

  if (foundContent.isDeleted || !foundContent.isActive) {
    throw new HttpError(`${getContentTypeLabel(targetType)} not active`, 410);
  }

  if (targetType === "QUESTION") {
    await model.findByIdAndUpdate(foundContent._id || foundContent.id, {
      $set: { isDeleted: true, isActive: false },
    });
    await invalidateSimilarQuestions(
      String(foundContent._id || foundContent.id),
      Number(foundContent.currentVersion),
    );

    await statsQueue.add(
      "DELETE_QUESTION",
      {
        userId,
        action: actionMap.QUESTION,
      },
      {
        removeOnComplete: true,
        removeOnFail: false,
        jobId: makeJobId("stats", "deleteQuestion", targetId),
      },
    );
    await getRedisCacheClient().del(`question:${targetId}`);
    await clearQuestionDiscoveryCache();
  } else if (targetType === "ANSWER") {
    await model.findByIdAndUpdate(foundContent._id || foundContent.id, {
      $set: { isDeleted: true, isActive: false },
    });

    await statsQueue.add(
      "DELETE_ANSWER",
      {
        userId,
        action: actionMap.ANSWER,
        mongoTargetId: foundContent.questionId as string,
      },
      {
        removeOnComplete: true,
        removeOnFail: false,
        jobId: makeJobId("stats", "deleteAnswer", targetId),
      },
    );
    await getRedisCacheClient().del(`question:${foundContent.questionId}`);
    await clearAnswerCache(foundContent.questionId as string);
    await clearQuestionDiscoveryCache();
  } else if (targetType === "REPLY") {
    await model.findByIdAndUpdate(foundContent._id || foundContent.id, {
      $set: { isDeleted: true, isActive: false },
    });

    const foundAnswer = await Answer.findById(foundContent.answerId).lean();

    if (!foundAnswer) {
      throw new HttpError("Parent answer not found", 404);
    }

    await statsQueue.add(
      "DELETE_REPLY",
      {
        userId: foundContent.userId as string,
        action: actionMap.REPLY,
        mongoTargetId: foundAnswer._id,
      },
      {
        removeOnComplete: true,
        removeOnFail: false,
        jobId: makeJobId("stats", "deleteReply", targetId),
      },
    );

    await getRedisCacheClient().del(`question:${foundAnswer.questionId}`);
    await clearAnswerCache(foundAnswer.questionId as string);
    await clearReplyCache(foundAnswer._id as string);
  } else if (targetType === "AI_ANSWER_FEEDBACK") {
    await model.findByIdAndUpdate(foundContent._id || foundContent.id, {
      $set: { isDeleted: true, isActive: false },
    });

    await clearAiAnswerFeedbackCache(
      String(foundContent.aiAnswerId),
      String(foundContent._id || foundContent.id),
    );

    const foundAiAnswer = await AiAnswer.findById(foundContent.aiAnswerId)
      .select("questionId")
      .lean();

    if (foundAiAnswer) {
      await getRedisCacheClient().del(`question:${foundAiAnswer.questionId}`);
    }
  }

  return {
    message: `Successfully deleted ${getContentTypeLabel(targetType)}`,
  };
};

export default deleteContent;
