import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  mockAuthUnitModules,
  resetAuthUnitTestEnvironment,
  mockAuthUnitTestEnvironment as authUnitTestEnvironment,
} from "../../../../helpers/auth/mockAuthUnitTestEnvironment.js";

vi.mock(
  "../../../../../src/infrastructure/database/prisma.config.js",
  () => mockAuthUnitModules.prismaConfig,
);
vi.mock(
  "../../../../../src/infrastructure/redis/redis.config.js",
  () => mockAuthUnitModules.redisConfig,
);
vi.mock(
  "../../../../../src/features/notification/models/notification.model.js",
  () => mockAuthUnitModules.notificationModel,
);
vi.mock(
  "../../../../../src/features/user/models/userInterest.model.js",
  () => mockAuthUnitModules.userInterestModel,
);
vi.mock(
  "../../../../../src/features/media/services/deleteSingleImage.service.js",
  () => mockAuthUnitModules.deleteSingleImageService,
);
vi.mock(
  "../../../../../src/features/auth/utils/buildDeletedUserData.util.js",
  () => mockAuthUnitModules.buildDeletedUserData,
);
vi.mock(
  "../../../../../src/infrastructure/cache/clearCache.util.js",
  () => mockAuthUnitModules.clearCacheUtil,
);
vi.mock(
  "../../../../../src/features/moderation/utils/clearModerationCachesForUser.util.js",
  () => mockAuthUnitModules.clearModerationCacheUtil,
);

const {
  default: deleteAccount,
  purgeAccountData,
  softDeleteAccount,
} = await import(
  "../../../../../src/features/user/services/processAccountDeletion.service.js"
);

describe("deleteAccount service", () => {
  beforeEach(() => {
    resetAuthUnitTestEnvironment();
  });

  it("purges account data", async () => {
    await purgeAccountData({
      userId: "user_1",
      profilePictureKey: "profile-key",
    });

    expect(
      authUnitTestEnvironment.deleteSingleImageService,
    ).toHaveBeenCalledWith({
      objectKey: "profile-key",
    });
    expect(authUnitTestEnvironment.clearNotificationCache).toHaveBeenCalledWith(
      "user_1",
    );
    expect(
      authUnitTestEnvironment.clearModerationCachesForUser,
    ).toHaveBeenCalledWith("user_1");
  });

  it("soft deletes accounts", async () => {
    authUnitTestEnvironment.prismaUserFindUnique.mockResolvedValue({
      id: "user_1",
      status: "ACTIVE",
      isDeleted: false,
      deletedAt: null,
      accountDeletionCompletedAt: null,
    });
    authUnitTestEnvironment.buildDeletedUserData.mockResolvedValue({
      status: "DELETED",
      isDeleted: true,
    });
    authUnitTestEnvironment.prismaUserUpdate.mockResolvedValue({
      id: "user_1",
      accountDeletionCompletedAt: new Date(),
    });

    const result = await softDeleteAccount("user_1");

    expect(result?.id).toBe("user_1");
    expect(authUnitTestEnvironment.prismaUserUpdate).toHaveBeenCalled();
  });

  it("runs the full delete account flow", async () => {
    authUnitTestEnvironment.prismaUserFindUnique.mockResolvedValue({
      id: "user_1",
      status: "ACTIVE",
      isDeleted: false,
      deletedAt: null,
      accountDeletionCompletedAt: null,
    });
    authUnitTestEnvironment.buildDeletedUserData.mockResolvedValue({
      status: "DELETED",
      isDeleted: true,
    });
    authUnitTestEnvironment.prismaUserUpdate.mockResolvedValue({
      id: "user_1",
      accountDeletionCompletedAt: new Date(),
    });

    await deleteAccount({
      userId: "user_1",
      profilePictureKey: "profile-key",
    });

    expect(authUnitTestEnvironment.clearNotificationCache).toHaveBeenCalledWith(
      "user_1",
    );
    expect(
      authUnitTestEnvironment.clearModerationCachesForUser,
    ).toHaveBeenCalledWith("user_1");
  });
});
