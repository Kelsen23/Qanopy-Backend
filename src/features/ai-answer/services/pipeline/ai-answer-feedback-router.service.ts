import { routePendingModerationContent } from "../../../question/services/pipeline-router/moderation-router.shared.js";

import AiAnswerFeedback from "../../models/ai-answer-feedback.model.js";

const aiAnswerFeedbackRouter = async (
  aiAnswerFeedbackId: string,
  moderationRevision?: number,
) => {
  await routePendingModerationContent({
    contentType: "AI_ANSWER_FEEDBACK",
    contentId: aiAnswerFeedbackId,
    moderationRevision,
    model: AiAnswerFeedback,
    select: "_id moderationStatus moderationRevision",
  });
};

export default aiAnswerFeedbackRouter;
