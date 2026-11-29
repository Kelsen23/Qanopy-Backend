import express from "express";

import {
  createReport,
  getBan,
  moderate,
  removeBan,
} from "../controllers/moderation.controller.js";

import isAuthenticated, {
  isAdmin,
  isVerified,
  requireActiveUser,
} from "../../../../auth/api/http/middleware/auth.middleware.js";

import { createReportLimiterMiddleware } from "../middleware/moderation.rate-limiters.js";

import validate from "../../../../../infrastructure/http/middleware/validate.middleware.js";

import {
  moderateSchema,
  removeBanSchema,
  reportSchema,
} from "../../../validations/moderation.schema.js";

const router = express.Router();

router
  .route("/report")
  .post(
    isAuthenticated,
    isVerified,
    requireActiveUser,
    createReportLimiterMiddleware,
    validate("body", reportSchema),
    createReport,
  );

router
  .route("/review")
  .patch(
    isAuthenticated,
    isVerified,
    requireActiveUser,
    isAdmin,
    validate("body", moderateSchema),
    moderate,
  );

router
  .route("/ban/remove")
  .patch(
    isAuthenticated,
    isVerified,
    requireActiveUser,
    isAdmin,
    validate("body", removeBanSchema),
    removeBan,
  );

router.route("/ban/active").get(isAuthenticated, getBan);

export default router;
