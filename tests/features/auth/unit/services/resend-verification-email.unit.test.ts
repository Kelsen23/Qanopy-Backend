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

const { default: resendVerificationEmail } = await import(
  "../../../../../src/features/auth/services/resend-verification-email.service.js"
);

describe("resendVerificationEmail service", () => {
  beforeEach(() => {
    resetAuthUnitTestEnvironment();
    authUnitTestEnvironment.isExpiredUnverifiedLocalUser.mockReturnValue(false);
    authUnitTestEnvironment.cleanupExpiredUnverifiedUserById.mockResolvedValue(
      false,
    );
    authUnitTestEnvironment.makeUniqueJobId.mockReturnValue("job-id");
    authUnitTestEnvironment.otpEmailHtml.mockReturnValue("<otp-email>");
  });

  it("rejects missing users", async () => {
    authUnitTestEnvironment.prismaUserFindUnique.mockResolvedValue(null);

    await expect(
      resendVerificationEmail({
        userId: "user_1",
        deviceInfo: { browser: "Chrome", os: "Linux" },
      }),
    ).rejects.toMatchObject({
      message: "Invalid credentials",
      statusCode: 404,
    });
  });

  it("rejects resend cooldown", async () => {
    authUnitTestEnvironment.prismaUserFindUnique.mockResolvedValue({
      id: "user_1",
      authProvider: "LOCAL",
      isVerified: false,
      createdAt: new Date(),
      email: "alice@example.com",
      username: "alice",
      otp: "hashed-otp",
      otpExpireAt: new Date(Date.now() + 10_000),
      otpResendAvailableAt: new Date(Date.now() + 10_000),
    });

    await expect(
      resendVerificationEmail({
        userId: "user_1",
        deviceInfo: { browser: "Chrome", os: "Linux" },
      }),
    ).rejects.toMatchObject({
      message: "OTP resend will soon be available, please wait",
      statusCode: 400,
    });
  });

  it("resends and queues a new verification email", async () => {
    authUnitTestEnvironment.prismaUserFindUnique.mockResolvedValue({
      id: "user_1",
      authProvider: "LOCAL",
      isVerified: false,
      createdAt: new Date(),
      email: "alice@example.com",
      username: "alice",
      otp: "hashed-otp",
      otpExpireAt: new Date(Date.now() - 1_000),
      otpResendAvailableAt: new Date(Date.now() - 1_000),
    });
    authUnitTestEnvironment.prismaUserUpdate.mockResolvedValue({
      id: "user_1",
      authProvider: "LOCAL",
      isVerified: false,
      email: "alice@example.com",
      username: "alice",
      otp: "hashed-new-otp",
      otpExpireAt: new Date(),
      otpResendAvailableAt: new Date(),
    });

    const result = await resendVerificationEmail({
      userId: "user_1",
      deviceInfo: { browser: "Chrome", os: "Linux", ip: "127.0.0.1" },
    });

    expect(result.user.id).toBe("user_1");
    expect(authUnitTestEnvironment.otpEmailHtml).toHaveBeenCalledWith({
      purpose: "verification",
      username: "alice",
      otp: expect.any(String),
      deviceName: "Chrome on Linux",
      deviceIp: "127.0.0.1",
    });
    expect(authUnitTestEnvironment.emailQueueAdd).toHaveBeenCalledWith(
      "RESEND_VERIFICATION_EMAIL",
      expect.objectContaining({
        email: "alice@example.com",
        userId: "user_1",
        purpose: "VERIFY_EMAIL",
        subject: "Verify Email",
        htmlContent: "<otp-email>",
      }),
      expect.objectContaining({
        jobId: "job-id",
      }),
    );
  });
});
