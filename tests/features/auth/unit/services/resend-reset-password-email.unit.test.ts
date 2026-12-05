import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  mockAuthUnitModules,
  resetAuthUnitTestEnvironment,
  mockAuthUnitTestEnvironment as authUnitTestEnvironment,
} from "../../../../helpers/auth/mock-auth-unit-test-environment.js";

vi.mock(
  "../../../../../src/infrastructure/database/prisma.config.js",
  () => mockAuthUnitModules.prismaConfig,
);
vi.mock(
  "../../../../../src/infrastructure/redis/redis.config.js",
  () => mockAuthUnitModules.redisConfig,
);
vi.mock("bcrypt", () => mockAuthUnitModules.bcrypt);
vi.mock(
  "../../../../../src/features/email/queues/email.queue.js",
  () => mockAuthUnitModules.emailQueue,
);
vi.mock(
  "../../../../../src/shared/make-job-id.util.js",
  () => mockAuthUnitModules.makeJobId,
);
vi.mock(
  "../../../../../src/features/email/utils/render-template.util.js",
  () => mockAuthUnitModules.renderTemplate,
);
vi.mock(
  "../../../../../src/features/auth/services/unverified-account-cleanup.service.js",
  () => mockAuthUnitModules.unverifiedAccountCleanup,
);

const { default: resendResetPasswordEmail } = await import(
  "../../../../../src/features/auth/services/resend-reset-password-email.service.js"
);

describe("resendResetPasswordEmail service", () => {
  beforeEach(() => {
    resetAuthUnitTestEnvironment();
    authUnitTestEnvironment.isExpiredUnverifiedLocalUser.mockReturnValue(false);
    authUnitTestEnvironment.cleanupExpiredUnverifiedUserById.mockResolvedValue(
      false,
    );
    authUnitTestEnvironment.otpEmailHtml.mockReturnValue("<otp-email>");
    authUnitTestEnvironment.makeUniqueJobId.mockReturnValue("job-id");
  });

  it("rejects missing users", async () => {
    authUnitTestEnvironment.prismaUserFindFirst.mockResolvedValue(null);

    await expect(
      resendResetPasswordEmail({
        email: "alice@example.com",
        deviceInfo: { browser: "Chrome", os: "Linux" },
      }),
    ).rejects.toMatchObject({
      message: "Invalid credentials",
      statusCode: 404,
    });
  });

  it("rejects resend cooldown", async () => {
    authUnitTestEnvironment.prismaUserFindFirst.mockResolvedValue({
      id: "user_1",
      authProvider: "LOCAL",
      isVerified: true,
      createdAt: new Date(),
      email: "alice@example.com",
      username: "alice",
      resetPasswordOtp: "hashed-otp",
      resetPasswordOtpExpireAt: new Date(Date.now() + 10_000),
      resetPasswordOtpResendAvailableAt: new Date(Date.now() + 10_000),
    });

    await expect(
      resendResetPasswordEmail({
        email: "alice@example.com",
        deviceInfo: { browser: "Chrome", os: "Linux" },
      }),
    ).rejects.toMatchObject({
      message: "OTP resend will soon be available, please wait",
      statusCode: 400,
    });
  });

  it("queues a resend reset password email", async () => {
    authUnitTestEnvironment.prismaUserFindFirst.mockResolvedValue({
      id: "user_1",
      authProvider: "LOCAL",
      isVerified: true,
      createdAt: new Date(),
      email: "alice@example.com",
      username: "alice",
      resetPasswordOtp: "hashed-otp",
      resetPasswordOtpExpireAt: new Date(Date.now() - 1_000),
      resetPasswordOtpResendAvailableAt: new Date(Date.now() - 1_000),
    });
    authUnitTestEnvironment.prismaUserUpdate.mockResolvedValue({
      id: "user_1",
      authProvider: "LOCAL",
      isVerified: true,
      createdAt: new Date(),
      email: "alice@example.com",
      username: "alice",
      resetPasswordOtp: "hashed-new-otp",
      resetPasswordOtpExpireAt: new Date(),
      resetPasswordOtpResendAvailableAt: new Date(),
    });

    const result = await resendResetPasswordEmail({
      email: "alice@example.com",
      deviceInfo: { browser: "Chrome", os: "Linux", ip: "127.0.0.1" },
    });

    expect(result).toEqual({ sent: true });
    expect(authUnitTestEnvironment.otpEmailHtml).toHaveBeenCalledWith({
      purpose: "resetPassword",
      username: "alice",
      otp: expect.any(String),
      deviceName: "Chrome on Linux",
      deviceIp: "127.0.0.1",
    });
    expect(authUnitTestEnvironment.emailQueueAdd).toHaveBeenCalledWith(
      "RESEND_RESET_PASSWORD_EMAIL",
      expect.objectContaining({
        email: "alice@example.com",
        userId: "user_1",
        purpose: "RESET_PASSWORD",
        subject: "Reset Password Request",
        htmlContent: "<otp-email>",
      }),
      expect.objectContaining({
        jobId: "job-id",
        removeOnComplete: true,
        removeOnFail: false,
      }),
    );
  });
});
