import { getContentTypeLabel } from "../../../../shared/content/content-type-label.util.js";
import HttpError from "../../../../infrastructure/http/utils/http-error.util.js";

import Question from "../../../question/models/question.model.js";
import QuestionVersion from "../../../question/models/question-version.model.js";
import Answer from "../../../question/models/answer.model.js";
import Reply from "../../../question/models/reply.model.js";
import AiAnswerFeedback from "../../../ai-answer/models/ai-answer-feedback.model.js";

type AdminModerationTargetType =
  | "QUESTION"
  | "ANSWER"
  | "REPLY"
  | "AI_ANSWER_FEEDBACK";

const contentModelMap = {
  QUESTION: Question,
  ANSWER: Answer,
  REPLY: Reply,
  AI_ANSWER_FEEDBACK: AiAnswerFeedback,
} as const;

const assertAdminModerationTargetReady = async ({
  targetType,
  targetId,
  targetContentVersion,
}: {
  targetType: AdminModerationTargetType;
  targetId: string;
  targetContentVersion?: number | null;
}) => {
  const model = contentModelMap[targetType] as any;

  const foundContent = await model
    .findById(targetId)
    .select("currentVersion isActive")
    .lean();

  if (!foundContent || !foundContent.isActive) {
    throw new HttpError(`${getContentTypeLabel(targetType)} not found`, 404);
  }

  if (targetType !== "QUESTION") {
    return;
  }

  const versionToCheck = Number(
    targetContentVersion ?? foundContent.currentVersion ?? 1,
  );

  const foundVersion = await QuestionVersion.findOne({
    questionId: targetId,
    version: versionToCheck,
  })
    .select("_id")
    .lean();

  if (!foundVersion) {
    throw new HttpError("Question version not found", 404);
  }
};

export default assertAdminModerationTargetReady;
