import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  mockAuthUnitTestEnvironment as authUnitTestEnvironment,
  mockAuthUnitModules,
  resetAuthUnitTestEnvironment,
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
vi.mock(
  "../../../../../src/features/user/services/badge/queue-badge-award.service.js",
  () => mockAuthUnitModules.queueBadgeAwardService,
);

const { default: register } = await import(
  "../../../../../src/features/auth/services/register.service.js"
);

describe("register service", () => {
  beforeEach(() => {
    resetAuthUnitTestEnvironment();
    authUnitTestEnvironment.isExpiredUnverifiedLocalUser.mockReturnValue(false);
    authUnitTestEnvironment.cleanupExpiredUnverifiedUserById.mockResolvedValue(
      false,
    );
    authUnitTestEnvironment.otpEmailHtml.mockReturnValue("<otp-email>");
    authUnitTestEnvironment.makeUniqueJobId.mockReturnValue("job-id");
    vi.spyOn(Math, "random").mockReturnValue(0.123456);
    vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("rejects duplicate emails unless the user is expired and unverified", async () => {
    authUnitTestEnvironment.prismaUserFindFirst.mockResolvedValue({
      id: "user_1",
      createdAt: new Date("2020-01-01"),
      authProvider: "LOCAL",
      isVerified: true,
    });

    await expect(
      register({
        username: "alice",
        email: "alice@example.com",
        password: "Password1!",
        deviceInfo: { browser: "Chrome", os: "Linux" },
      }),
    ).rejects.toMatchObject({
      message: "Email is already in use",
      statusCode: 400,
    });
  });

  it("registers a user, caches it, and queues a verification email", async () => {
    authUnitTestEnvironment.prismaUserFindFirst.mockResolvedValue(null);
    authUnitTestEnvironment.prismaUserFindUnique.mockResolvedValue(null);
    authUnitTestEnvironment.prismaUserCreate.mockResolvedValue({
      id: "user_1",
      username: "alice",
      email: "alice@example.com",
      password: "hashed:Password1!:10",
      otp: "hashed:211110:6",
      otpExpireAt: new Date(1_700_000_120_000),
      otpResendAvailableAt: new Date(1_700_000_030_000),
      authProvider: "LOCAL",
      isVerified: false,
      status: "PENDING",
      isDeleted: false,
    });

    const result = await register({
      username: "alice",
      email: "alice@example.com",
      password: "Password1!",
      deviceInfo: {
        browser: "Chrome",
        os: "Linux",
        ip: "127.0.0.1",
      },
    });

    expect(authUnitTestEnvironment.bcryptHash).toHaveBeenNthCalledWith(
      1,
      "Password1!",
      10,
    );
    expect(authUnitTestEnvironment.bcryptHash).toHaveBeenNthCalledWith(
      2,
      "211110",
      6,
    );
    expect(authUnitTestEnvironment.prismaTransaction).toHaveBeenCalled();
    expect(authUnitTestEnvironment.prismaUserCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        username: "alice",
        email: "alice@example.com",
        auth: {
          create: expect.objectContaining({
            password: "hashed:Password1!:10",
            otp: "hashed:211110:6",
            otpExpireAt: new Date(1_700_000_120_000),
            otpResendAvailableAt: new Date(1_700_000_030_000),
          }),
        },
        stats: { create: { registeredStage: "DEMO" } },
        statusState: { create: {} },
        emailChange: { create: {} },
        creditPeriodUsages: {
          create: expect.arrayContaining([
            expect.objectContaining({ periodType: "DAILY" }),
            expect.objectContaining({ periodType: "WEEKLY" }),
          ]),
        },
        moderationStats: { create: {} },
        notificationSettings: { create: {} },
      }),
      include: expect.any(Object),
    });
    expect(authUnitTestEnvironment.redisStore.get("user:user_1")).toBeTruthy();
    expect(authUnitTestEnvironment.otpEmailHtml).toHaveBeenCalledWith({
      purpose: "verification",
      username: "alice",
      otp: "211110",
      deviceName: "Chrome on Linux",
      deviceIp: "127.0.0.1",
    });
    expect(authUnitTestEnvironment.emailQueueAdd).toHaveBeenCalledWith(
      "SEND_VERIFICATION_EMAIL",
      expect.objectContaining({
        email: "alice@example.com",
        userId: "user_1",
        purpose: "VERIFY_EMAIL",
        subject: "Verify Email",
        htmlContent: "<otp-email>",
      }),
      expect.objectContaining({
        removeOnComplete: true,
        removeOnFail: false,
        jobId: "job-id",
      }),
    );
    expect(result.user.id).toBe("user_1");
    expect(result.otpExpireAt).toEqual(new Date(1_700_000_120_000));
    expect(authUnitTestEnvironment.queueBadgeAward).toHaveBeenCalledWith({
      userId: "user_1",
    });
  });

  it("cleans up expired unverified users instead of blocking registration", async () => {
    authUnitTestEnvironment.prismaUserFindFirst.mockResolvedValue({
      id: "user_old",
      createdAt: new Date("2020-01-01"),
      authProvider: "LOCAL",
      isVerified: false,
    });
    authUnitTestEnvironment.isExpiredUnverifiedLocalUser.mockReturnValue(true);
    authUnitTestEnvironment.cleanupExpiredUnverifiedUserById.mockResolvedValue(
      true,
    );
    authUnitTestEnvironment.prismaUserFindUnique.mockResolvedValue(null);
    authUnitTestEnvironment.prismaUserCreate.mockResolvedValue({
      id: "user_2",
      username: "alice",
      email: "alice@example.com",
      password: "hashed:Password1!:10",
      otp: "hashed:223456:6",
      otpExpireAt: new Date(1_700_000_120_000),
      otpResendAvailableAt: new Date(1_700_000_030_000),
      authProvider: "LOCAL",
      isVerified: false,
      status: "PENDING",
      isDeleted: false,
    });

    await register({
      username: "alice",
      email: "alice@example.com",
      password: "Password1!",
      deviceInfo: { browser: "Chrome", os: "Linux" },
    });

    expect(
      authUnitTestEnvironment.cleanupExpiredUnverifiedUserById,
    ).toHaveBeenCalledWith("user_old");
    expect(authUnitTestEnvironment.queueBadgeAward).toHaveBeenCalledWith({
      userId: "user_2",
    });
  });
});
