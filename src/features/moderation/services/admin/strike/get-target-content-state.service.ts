import Question from "../../../../question/models/question.model.js";
import Answer from "../../../../question/models/answer.model.js";
import Reply from "../../../../question/models/reply.model.js";
import AiAnswerFeedback from "../../../../ai-answer/models/ai-answer-feedback.model.js";

import type { StrikeTargetType, TargetContentState } from "./shared.js";

const contentModelMap = {
  QUESTION: Question,
  ANSWER: Answer,
  REPLY: Reply,
  AI_ANSWER_FEEDBACK: AiAnswerFeedback,
} as const;

const getTargetContentState = async (
  targetType: StrikeTargetType,
  targetContentId: string,
  targetUserId: string,
): Promise<TargetContentState> => {
  const model = contentModelMap[targetType] as any;
  const foundContent = await model
    .findById(targetContentId)
    .select("userId isActive isDeleted")
    .lean();

  if (!foundContent) {
    return {
      exists: false,
      isActive: false,
      isDeleted: false,
      ownerMatches: false,
      canRemove: false,
    };
  }

  const hasMatchingOwner = String(foundContent.userId ?? "") === targetUserId;
  const isActive = Boolean(foundContent.isActive);
  const isDeleted = Boolean(foundContent.isDeleted);
  const canRemove = hasMatchingOwner && isActive && !isDeleted;

  return {
    exists: true,
    isActive,
    isDeleted,
    ownerMatches: hasMatchingOwner,
    canRemove,
  };
};

export default getTargetContentState;
