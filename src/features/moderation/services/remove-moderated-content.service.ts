import { invalidateSimilarQuestions } from "../../question/services/similar-questions/similar-questions-state.service.js";

import HttpError from "../../../infrastructure/http/utils/http-error.util.js";
import { getRedisCacheClient } from "../../../infrastructure/redis/redis.config.js";
import {
  clearAnswerCache,
  clearQuestionDiscoveryCache,
  clearReplyCache,
  clearVersionHistoryCache,
} from "../../../infrastructure/cache/clear-cache.util.js";
import { getContentTypeLabel } from "../../../shared/content/content-type-label.util.js";

import Question from "../../question/models/question.model.js";
import Answer from "../../question/models/answer.model.js";
import Reply from "../../question/models/reply.model.js";
import AiAnswerFeedback from "../../ai-answer/models/ai-answer-feedback.model.js";

type ModeratedTargetType =
  | "QUESTION"
  | "ANSWER"
  | "REPLY"
  | "AI_ANSWER_FEEDBACK";

const modelMap = {
  QUESTION: Question,
  ANSWER: Answer,
  REPLY: Reply,
  AI_ANSWER_FEEDBACK: AiAnswerFeedback,
} as const;

const removeModeratedContent = async (
  targetType: string,
  targetId: string,
  questionVersion?: number,
) => {
  const validTargetTypes: ModeratedTargetType[] = [
    "QUESTION",
    "ANSWER",
    "REPLY",
    "AI_ANSWER_FEEDBACK",
  ];

  if (!validTargetTypes.includes(targetType as ModeratedTargetType)) {
    throw new HttpError("Invalid target type", 400);
  }

  const model = modelMap[targetType as ModeratedTargetType] as any;
  const foundContent = await model.findById(targetId).lean();

  if (!foundContent) {
    throw new HttpError(`${getContentTypeLabel(targetType)} not found`, 404);
  }

  if (
    targetType === "QUESTION" &&
    typeof questionVersion === "number" &&
    Number(foundContent.currentVersion) !== questionVersion
  ) {
    await getRedisCacheClient().del(
      `v:${questionVersion}:question:${targetId}`,
    );
    await clearVersionHistoryCache(targetId);

    return {
      message:
        "Question version is no longer current, parent question left active",
      removed: false,
    };
  }

  if (!foundContent.isActive) {
    return {
      message: `${getContentTypeLabel(targetType)} already inactive`,
      removed: false,
    };
  }

  await model.findByIdAndUpdate(foundContent._id || foundContent.id, {
    $set: { isActive: false },
  });

  if (targetType === "QUESTION") {
    await invalidateSimilarQuestions(
      targetId,
      Number(foundContent.currentVersion),
    );
    await getRedisCacheClient().del(`question:${targetId}`);
    await clearVersionHistoryCache(targetId);
    await clearQuestionDiscoveryCache();
  } else if (targetType === "ANSWER") {
    await getRedisCacheClient().del(`question:${foundContent.questionId}`);
    await clearAnswerCache(String(foundContent.questionId));
    await clearQuestionDiscoveryCache();
  } else if (targetType === "REPLY") {
    const foundAnswer = await Answer.findById(foundContent.answerId)
      .select("questionId")
      .lean();

    if (foundAnswer) {
      await getRedisCacheClient().del(`question:${foundAnswer.questionId}`);
      await clearAnswerCache(String(foundAnswer.questionId));
      await clearReplyCache(String(foundContent.answerId));
    }
  }

  return {
    message: `Successfully removed moderated ${getContentTypeLabel(targetType)}`,
    removed: true,
  };
};

export default removeModeratedContent;
