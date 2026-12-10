import express from "express";

import {
  acceptAnswer,
  createAnswerOnQuestion,
  createQuestion,
  createReplyOnAnswer,
  deleteContent,
  editQuestion,
  rollbackVersion,
  generateQuestionSuggestion,
  markAnswerAsBest,
  unacceptAnswer,
  unmarkAnswerAsBest,
  unvote,
  vote,
} from "../controllers/question.controller.js";
import isAuthenticated, {
  isVerified,
  requireActiveUser,
} from "../../../../auth/api/http/middleware/auth.middleware.js";
import {
  answerIdSchema,
  contentTargetSchema,
  createAnswerOnQuestionSchema,
  createQuestionSchema,
  editQuestionSchema,
  createReplyOnAnswerSchema,
  questionIdSchema,
  questionVersionSchema,
  voteTargetSchema,
  voteSchema,
} from "../../../validations/question.schema.js";
import {
  acceptAnswerLimiterMiddleware,
  createAnswerOnQuestionLimiterMiddleware,
  createQuestionLimiterMiddleware,
  createReplyOnAnswerLimiterMiddleware,
  deleteContentLimiterMiddleware,
  editQuestionLimiterMiddleware,
  generateSuggestionLimiterMiddleware,
  markAnswerAsBestLimiterMiddleware,
  rollbackVersionLimiterMiddleware,
  unmarkAnswerAsBestLimiterMiddleware,
  unacceptAnswerLimiterMiddleware,
  unvoteLimiterMiddleware,
  voteLimiterMiddleware,
} from "../middleware/question.rate-limiters.js";
import validate from "../../../../../infrastructure/http/middleware/validate.middleware.js";

const router = express.Router();

router
  .route("/")
  .post(
    isAuthenticated,
    isVerified,
    requireActiveUser,
    createQuestionLimiterMiddleware,
    validate("body", createQuestionSchema),
    createQuestion,
  );

router
  .route("/:questionId/answer")
  .post(
    isAuthenticated,
    isVerified,
    requireActiveUser,
    createAnswerOnQuestionLimiterMiddleware,
    validate("params", questionIdSchema),
    validate("body", createAnswerOnQuestionSchema),
    createAnswerOnQuestion,
  );

router
  .route("/answer/:answerId/reply")
  .post(
    isAuthenticated,
    isVerified,
    requireActiveUser,
    createReplyOnAnswerLimiterMiddleware,
    validate("params", answerIdSchema),
    validate("body", createReplyOnAnswerSchema),
    createReplyOnAnswer,
  );

router
  .route("/vote")
  .post(
    isAuthenticated,
    isVerified,
    requireActiveUser,
    voteLimiterMiddleware,
    validate("body", voteSchema),
    vote,
  );

router
  .route("/vote/:targetType/:targetId")
  .delete(
    isAuthenticated,
    isVerified,
    requireActiveUser,
    unvoteLimiterMiddleware,
    validate("params", voteTargetSchema),
    unvote,
  );

router
  .route("/answer/:answerId/accept")
  .put(
    isAuthenticated,
    isVerified,
    requireActiveUser,
    acceptAnswerLimiterMiddleware,
    validate("params", answerIdSchema),
    acceptAnswer,
  )
  .delete(
    isAuthenticated,
    isVerified,
    requireActiveUser,
    unacceptAnswerLimiterMiddleware,
    validate("params", answerIdSchema),
    unacceptAnswer,
  );

router
  .route("/answer/:answerId/best")
  .put(
    isAuthenticated,
    isVerified,
    requireActiveUser,
    markAnswerAsBestLimiterMiddleware,
    validate("params", answerIdSchema),
    markAnswerAsBest,
  )
  .delete(
    isAuthenticated,
    isVerified,
    requireActiveUser,
    unmarkAnswerAsBestLimiterMiddleware,
    validate("params", answerIdSchema),
    unmarkAnswerAsBest,
  );

router
  .route("/:questionId")
  .patch(
    isAuthenticated,
    isVerified,
    requireActiveUser,
    editQuestionLimiterMiddleware,
    validate("params", questionIdSchema),
    validate("body", editQuestionSchema),
    editQuestion,
  );

router
  .route("/:questionId/versions/:version/rollback")
  .post(
    isAuthenticated,
    isVerified,
    requireActiveUser,
    rollbackVersionLimiterMiddleware,
    validate("params", questionVersionSchema),
    rollbackVersion,
  );

router
  .route("/content/:targetType/:targetId")
  .delete(
    isAuthenticated,
    isVerified,
    requireActiveUser,
    deleteContentLimiterMiddleware,
    validate("params", contentTargetSchema),
    deleteContent,
  );

router
  .route("/:questionId/versions/:version/ai/suggestion")
  .post(
    isAuthenticated,
    isVerified,
    requireActiveUser,
    generateSuggestionLimiterMiddleware,
    validate("params", questionVersionSchema),
    generateQuestionSuggestion,
  );

export default router;
