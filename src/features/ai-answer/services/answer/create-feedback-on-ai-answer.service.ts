import queueUserInterest from "../../../user/services/user-interest/queue-user-interest.service.js";
import { toPublicAiAnswerFeedback } from "../../../question/services/question.response.js";

import HttpError from "../../../../infrastructure/http/utils/http-error.util.js";
import { makeJobId } from "../../../../shared/make-job-id.util.js";

import AiAnswer from "../../models/ai-answer.model.js";
import AiAnswerFeedback from "../../models/ai-answer-feedback.model.js";
import Question from "../../../question/models/question.model.js";
import QuestionVersion from "../../../question/models/question-version.model.js";

import contentFinalizeQueue from "../../../question/queues/content-finalize.queue.js";

const createFeedbackOnAiAnswerService = async (
  userId: string,
  {
    aiAnswerId,
    type,
    body,
    questionVersionAtFeedback,
  }: {
    aiAnswerId: string;
    type: "HELPFUL" | "NOT_HELPFUL";
    body?: string;
    questionVersionAtFeedback: number;
  },
) => {
  const foundAiAnswer = await AiAnswer.findById(aiAnswerId)
    .select("_id questionId isPublished")
    .lean();

  if (!foundAiAnswer) throw new HttpError("AI answer not found", 404);
  if (!foundAiAnswer.isPublished)
    throw new HttpError("AI answer must be published before feedback", 400);

  const foundQuestionVersion = await QuestionVersion.findOne({
    questionId: foundAiAnswer.questionId,
    version: questionVersionAtFeedback,
  })
    .select("_id")
    .lean();

  if (!foundQuestionVersion)
    throw new HttpError("Question version not found", 404);

  const existingFeedback = await AiAnswerFeedback.findOne({
    aiAnswerId,
    userId,
    isActive: true,
    isDeleted: false,
  })
    .select("_id")
    .lean();

  if (existingFeedback)
    throw new HttpError("Feedback already exists for this AI answer", 409);

  const newFeedback = await AiAnswerFeedback.create({
    aiAnswerId,
    userId,
    type,
    body: body ?? null,
    questionVersionAtFeedback,
  });

  await contentFinalizeQueue.add(
    "AI_ANSWER_FEEDBACK",
    {
      userId,
      entityId: String(newFeedback._id),
    },
    {
      removeOnComplete: true,
      removeOnFail: false,
      jobId: makeJobId(
        "contentFinalize",
        "AI_ANSWER_FEEDBACK",
        newFeedback._id,
      ),
    },
  );

  const foundQuestion = (await Question.findById(foundAiAnswer.questionId)
    .select("_id tags isActive isDeleted")
    .lean()) as {
    tags?: string[] | null;
    isActive?: boolean;
    isDeleted?: boolean;
  } | null;

  if (
    foundQuestion?.isActive &&
    !foundQuestion.isDeleted &&
    foundQuestion.tags?.length
  ) {
    queueUserInterest({
      userId,
      tags: foundQuestion.tags,
      action: "AI_ANSWER_FEEDBACK",
    }).catch(() => {});
  }

  return {
    message: "Successfully created AI answer feedback",
    feedback: toPublicAiAnswerFeedback(newFeedback),
  };
};

export default createFeedbackOnAiAnswerService;
