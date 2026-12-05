import { toPublicAiAnswer } from "../../../question/services/question.response.js";
import requestAiAnswer from "./request-ai-answer.service.js";

import HttpError from "../../../../infrastructure/http/utils/http-error.util.js";

import AiAnswer from "../../models/ai-answer.model.js";

const generateAiAnswerRequest = async (
  userId: string,
  questionId: string,
  version: number,
) => {
  const request = await requestAiAnswer({
    requestedByUserId: userId,
    questionId,
    questionVersion: version,
    generationReason: "INITIAL_MANUAL",
  });

  if (request.status === "ALREADY_ANSWERED") {
    const answer = await AiAnswer.findOne({
      questionId,
      questionVersion: version,
      aiAnswerVersion: 1,
    }).lean();

    if (answer) {
      return {
        message: "AI answer successfully received",
        answer: toPublicAiAnswer(answer),
      };
    }
  }

  if (request.status === "IN_PROGRESS") {
    throw new HttpError("AI Answer generation is already in progress", 409);
  }

  return {
    message: "AI answer generation request accepted",
    request,
  };
};

export default generateAiAnswerRequest;
