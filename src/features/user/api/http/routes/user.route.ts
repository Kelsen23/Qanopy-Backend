import express from "express";

import {
  deleteAccount,
  deleteProfilePicture,
  getCredits,
  getNotificationSettings,
  markNotificationsAsSeen,
  resendEmailChange,
  sendEmailChange,
  updateNotificationSettings,
  updateProfile,
  updateProfilePicture,
  verifyEmailChange,
} from "../controllers/user.controller.js";

import isAuthenticated, {
  isVerified,
  requireActiveUser,
} from "../../../../auth/api/http/middleware/auth.middleware.js";

import {
  userAccountDeletionLimiterMiddleware,
  userEmailChangeResendLimiterMiddleware,
  userEmailChangeSendLimiterMiddleware,
  userEmailChangeVerifyLimiterMiddleware,
  userNotificationSettingsLimiterMiddleware,
  userNotificationsSeenLimiterMiddleware,
  userProfilePictureDeleteLimiterMiddleware,
  userProfilePictureUpdateLimiterMiddleware,
  userProfileUpdateLimiterMiddleware,
} from "../middleware/user.rate-limiters.js";

import validate from "../../../../../infrastructure/http/middleware/validate.middleware.js";

import {
  markNotificationsAsSeenSchema,
  sendEmailChangeSchema,
  updateNotificationSettingsSchema,
  updateProfilePictureSchema,
  updateProfileSchema,
  verifyEmailChangeSchema,
} from "../../../validations/user.schema.js";

const router = express.Router();

router
  .route("/picture")
  .put(
    isAuthenticated,
    isVerified,
    requireActiveUser,
    userProfilePictureUpdateLimiterMiddleware,
    validate("body", updateProfilePictureSchema),
    updateProfilePicture,
  )
  .delete(
    isAuthenticated,
    isVerified,
    requireActiveUser,
    userProfilePictureDeleteLimiterMiddleware,
    deleteProfilePicture,
  );

router
  .route("/profile")
  .patch(
    isAuthenticated,
    isVerified,
    requireActiveUser,
    userProfileUpdateLimiterMiddleware,
    validate("body", updateProfileSchema),
    updateProfile,
  );

router
  .route("/email/change/send")
  .post(
    isAuthenticated,
    requireActiveUser,
    userEmailChangeSendLimiterMiddleware,
    validate("body", sendEmailChangeSchema),
    sendEmailChange,
  );

router
  .route("/email/change/resend")
  .post(
    isAuthenticated,
    requireActiveUser,
    userEmailChangeResendLimiterMiddleware,
    resendEmailChange,
  );

router
  .route("/email/change/verify")
  .post(
    isAuthenticated,
    requireActiveUser,
    userEmailChangeVerifyLimiterMiddleware,
    validate("body", verifyEmailChangeSchema),
    verifyEmailChange,
  );

router
  .route("/account")
  .delete(isAuthenticated, userAccountDeletionLimiterMiddleware, deleteAccount);

router
  .route("/credits")
  .get(isAuthenticated, isVerified, requireActiveUser, getCredits);

router
  .route("/notifications/settings")
  .get(isAuthenticated, isVerified, requireActiveUser, getNotificationSettings)
  .put(
    isAuthenticated,
    isVerified,
    requireActiveUser,
    userNotificationSettingsLimiterMiddleware,
    validate("body", updateNotificationSettingsSchema),
    updateNotificationSettings,
  );

router
  .route("/notifications/seen")
  .patch(
    isAuthenticated,
    isVerified,
    requireActiveUser,
    userNotificationsSeenLimiterMiddleware,
    validate("body", markNotificationsAsSeenSchema),
    markNotificationsAsSeen,
  );

export default router;
