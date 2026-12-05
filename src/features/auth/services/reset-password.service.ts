import bcrypt from "bcrypt";

import {
  getDeviceIp,
  handleExpiredUnverifiedUser,
  type DeviceInfo,
  removeResetPasswordAttempts,
} from "./auth.shared.js";
import {
  flattenUser,
  getFlattenedUserByEmail,
  normalizedUserInclude,
} from "../../user/services/user-data.service.js";

import prisma from "../../../infrastructure/database/prisma.config.js";
import { getRedisCacheClient } from "../../../infrastructure/redis/redis.config.js";

import { securityNoticeHtml } from "../../email/utils/render-template.util.js";
import HttpError from "../../../infrastructure/http/utils/http-error.util.js";
import { makeUniqueJobId } from "../../../shared/make-job-id.util.js";
import publishSocketDisconnect from "../../../infrastructure/realtime/utils/publish-socket-disconnect.util.js";

import emailQueue from "../../email/queues/email.queue.js";

type ResetPasswordInput = {
  email: string;
  newPassword: string;
  deviceInfo: DeviceInfo;
};

const resetPassword = async ({
  email,
  newPassword,
  deviceInfo,
}: ResetPasswordInput) => {
  const foundUser = await getFlattenedUserByEmail(email);

  if (!foundUser) throw new HttpError("Invalid credentials", 404);

  if (await handleExpiredUnverifiedUser(foundUser)) {
    throw new HttpError(
      "Email verification expired, please sign up again",
      410,
    );
  }

  if (foundUser.authProvider !== "LOCAL")
    throw new HttpError("Password reset not applicable", 400);

  if (!foundUser.resetPasswordOtpVerified)
    throw new HttpError("OTP not verified", 400);

  const isSamePassword = await bcrypt.compare(
    newPassword,
    foundUser.password as string,
  );

  if (isSamePassword)
    throw new HttpError(
      "New password must be different from the old password",
      400,
    );

  const hashedPassword = await bcrypt.hash(newPassword, 10);

  await prisma.userAuth.update({
    where: { userId: foundUser.id },
    data: {
      password: hashedPassword,
      tokenVersion: { increment: 1 },
      resetPasswordOtp: null,
      resetPasswordOtpExpireAt: null,
      resetPasswordOtpResendAvailableAt: null,
      resetPasswordOtpVerified: null,
    },
  });

  const updatedUser = flattenUser(
    await prisma.user.findUniqueOrThrow({
      where: { id: foundUser.id },
      include: normalizedUserInclude,
    }),
  );

  await getRedisCacheClient().del(`auth:user:${updatedUser.id}`);
  await getRedisCacheClient().del(`user:${updatedUser.id}`);
  await removeResetPasswordAttempts(updatedUser.id);

  await publishSocketDisconnect(updatedUser.id);

  const deviceName = `${deviceInfo.browser} on ${deviceInfo.os}`;
  const htmlContent = securityNoticeHtml(
    updatedUser.username,
    "Password reset completed",
    "Your password reset has been completed successfully.",
    deviceName,
    getDeviceIp(deviceInfo),
  );

  try {
    await emailQueue.add(
      "SEND_PASSWORD_RESET_COMPLETED_EMAIL",
      {
        email: updatedUser.email,
        userId: updatedUser.id,
        purpose: "PASSWORD_RESET_COMPLETED",
        subject: "Password Reset Completed",
        htmlContent,
      },
      {
        removeOnComplete: true,
        removeOnFail: false,
        jobId: makeUniqueJobId(
          "email",
          "SEND_PASSWORD_RESET_COMPLETED_EMAIL",
          updatedUser.id,
          updatedUser.email,
        ),
      },
    );
  } catch (error) {
    console.error("[resetPassword] Failed to enqueue security notice", {
      userId: updatedUser.id,
      email: updatedUser.email,
      error,
    });
  }

  return { user: updatedUser };
};

export default resetPassword;
