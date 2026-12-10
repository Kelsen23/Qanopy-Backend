import type { Response } from "express";

import type AuthenticatedRequest from "../../../../../infrastructure/http/authenticated-request.type.js";

import createFeedbackOnAiAnswerService from "../../../services/answer/create-feedback-on-ai-answer.service.js";
import editFeedbackOnAiAnswerService from "../../../services/answer/edit-feedback-on-ai-answer.service.js";
import generateAiAnswerRequestService from "../../../services/answer/generate-ai-answer-request.service.js";
import retryBlockedAiAnswerGenerationService from "../../../services/answer/retry-blocked-ai-answer-generation.service.js";
import getAiAnswerSettingsService from "../../../services/settings/get-ai-answer-settings.service.js";
import updateAiAnswerSettingsService from "../../../services/settings/update-ai-answer-settings.service.js";

import asyncHandler from "../../../../../infrastructure/http/middleware/async-handler.middleware.js";

const generateAiAnswer = asyncHandler(
  async (req: AuthenticatedRequest, res: Response) => {
    const { id: userId } = req.user;
    const { questionId } = req.params;

    const result = await generateAiAnswerRequestService(
      userId,
      questionId,
      req.body.version,
    );

    return res.status(200).json(result);
  },
);

const retryBlockedAiAnswerGeneration = asyncHandler(
  async (req: AuthenticatedRequest, res: Response) => {
    const { id: userId } = req.user;
    const { questionId } = req.params;

    const result = await retryBlockedAiAnswerGenerationService({
      userId,
      questionId,
      questionVersion: req.body.version,
    });

    return res.status(200).json({ request: result });
  },
);

const getAiAnswerSettings = asyncHandler(
  async (req: AuthenticatedRequest, res: Response) => {
    const { id: userId } = req.user;
    const { questionId } = req.params;

    const settings = await getAiAnswerSettingsService(userId, questionId);

    return res.status(200).json({ settings });
  },
);

const updateAiAnswerSettings = asyncHandler(
  async (req: AuthenticatedRequest, res: Response) => {
    const { id: userId } = req.user;
    const { questionId } = req.params;

    const result = await updateAiAnswerSettingsService({
      userId,
      questionId,
      aiAnswerAutoGeneration: req.body.aiAnswerAutoGeneration,
    });

    return res.status(200).json(result);
  },
);

const createFeedbackOnAiAnswer = asyncHandler(
  async (req: AuthenticatedRequest, res: Response) => {
    const { id: userId } = req.user;

    const result = await createFeedbackOnAiAnswerService(userId, req.body);

    return res.status(201).json(result);
  },
);

const editFeedbackOnAiAnswer = asyncHandler(
  async (req: AuthenticatedRequest, res: Response) => {
    const { id: userId } = req.user;

    const result = await editFeedbackOnAiAnswerService(userId, req.body);

    return res.status(200).json(result);
  },
);

export {
  createFeedbackOnAiAnswer,
  editFeedbackOnAiAnswer,
  generateAiAnswer,
  getAiAnswerSettings,
  retryBlockedAiAnswerGeneration,
  updateAiAnswerSettings,
};
