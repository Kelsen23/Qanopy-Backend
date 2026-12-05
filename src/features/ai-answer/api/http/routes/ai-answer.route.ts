import express from "express";

import isAuthenticated, {
  isVerified,
  requireActiveUser,
} from "../../../../auth/api/http/middleware/auth.middleware.js";
import validate from "../../../../../infrastructure/http/middleware/validate.middleware.js";

import {
  createFeedbackOnAiAnswer,
  editFeedbackOnAiAnswer,
  generateAiAnswer,
  getAiAnswerSettings,
  retryBlockedAiAnswerGeneration,
  updateAiAnswerSettings,
} from "../controllers/ai-answer.controller.js";
import {
  createFeedbackOnAiAnswerSchema,
  editAiFeedbackSchema,
  generateAiAnswerSchema,
} from "../../../validations/ai-request.schema.js";
import { updateAiAnswerSettingsSchema } from "../../../validations/ai-answer-settings.schema.js";
import { questionIdSchema } from "../../../../question/validations/question.schema.js";
import {
  createFeedbackOnAiAnswerLimiterMiddleware,
  editAiFeedbackLimiterMiddleware,
  generateAiAnswerLimiterMiddleware,
  updateAiAnswerSettingsLimiterMiddleware,
} from "../middleware/ai-answer.rate-limiters.js";

const router = express.Router();

router
  .route("/:questionId/ai/answer")
  .post(
    isAuthenticated,
    isVerified,
    requireActiveUser,
    generateAiAnswerLimiterMiddleware,
    validate("params", questionIdSchema),
    validate("body", generateAiAnswerSchema),
    generateAiAnswer,
  );

router
  .route("/:questionId/ai/answer/retry")
  .post(
    isAuthenticated,
    isVerified,
    requireActiveUser,
    generateAiAnswerLimiterMiddleware,
    validate("params", questionIdSchema),
    validate("body", generateAiAnswerSchema),
    retryBlockedAiAnswerGeneration,
  );

router
  .route("/:questionId/settings")
  .get(
    isAuthenticated,
    isVerified,
    requireActiveUser,
    validate("params", questionIdSchema),
    getAiAnswerSettings,
  )
  .patch(
    isAuthenticated,
    isVerified,
    requireActiveUser,
    updateAiAnswerSettingsLimiterMiddleware,
    validate("params", questionIdSchema),
    validate("body", updateAiAnswerSettingsSchema),
    updateAiAnswerSettings,
  );

router
  .route("/ai/answer/feedback/create")
  .post(
    isAuthenticated,
    isVerified,
    requireActiveUser,
    createFeedbackOnAiAnswerLimiterMiddleware,
    validate("body", createFeedbackOnAiAnswerSchema),
    createFeedbackOnAiAnswer,
  );

router
  .route("/ai/answer/feedback/edit")
  .patch(
    isAuthenticated,
    isVerified,
    requireActiveUser,
    editAiFeedbackLimiterMiddleware,
    validate("body", editAiFeedbackSchema),
    editFeedbackOnAiAnswer,
  );

export default router;
