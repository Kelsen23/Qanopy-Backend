import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  mockAuthUnitModules,
  resetAuthUnitTestEnvironment,
  mockAuthUnitTestEnvironment as authUnitTestEnvironment,
} from "../../../../helpers/auth/mock-auth-unit-test-environment.js";

vi.mock(
  "../../../../../src/infrastructure/redis/redis.config.js",
  () => mockAuthUnitModules.redisConfig,
);
vi.mock(
  "../../../../../src/features/auth/services/unverified-account-cleanup.service.js",
  () => mockAuthUnitModules.unverifiedAccountCleanup,
);
vi.mock(
  "../../../../../src/infrastructure/database/prisma.config.js",
  () => mockAuthUnitModules.prismaConfig,
);

const {
  AUTH_CACHE_TTL_SECONDS,
  getDeviceIp,
  cacheUser,
  cacheAuthUser,
  removeResetPasswordAttempts,
  getRegisteredStage,
  handleExpiredUnverifiedUser,
} = await import("../../../../../src/features/auth/services/auth.shared.js");

describe("auth shared utils", () => {
  beforeEach(() => {
    resetAuthUnitTestEnvironment();
    authUnitTestEnvironment.cleanupExpiredUnverifiedUserById.mockReset();
    authUnitTestEnvironment.isExpiredUnverifiedLocalUser.mockReset();
  });

  it("normalizes device IPs", () => {
    expect(
      getDeviceIp({ browser: "Chrome", os: "Linux", ip: "127.0.0.1" }),
    ).toBe("127.0.0.1");
    expect(
      getDeviceIp({ browser: "Chrome", os: "Linux", ip: ["1.1.1.1"] }),
    ).toBe("1.1.1.1");
    expect(getDeviceIp({ browser: "Chrome", os: "Linux" })).toBe("Unknown IP");
  });

  it("caches user records", async () => {
    await cacheUser({
      id: "user_1",
      email: "alice@example.com",
      password: "secret",
      tokenVersion: 1,
      status: "ACTIVE",
      isVerified: true,
      role: "USER",
      isDeleted: false,
    } as any);

    expect(authUnitTestEnvironment.redisStore.get("user:user_1")).toContain(
      '"email":"alice@example.com"',
    );
    expect(authUnitTestEnvironment.redisSet).toHaveBeenCalledWith(
      "user:user_1",
      expect.any(String),
      "EX",
      AUTH_CACHE_TTL_SECONDS,
    );
  });

  it("caches auth user records", async () => {
    await cacheAuthUser({
      id: "user_1",
      tokenVersion: 1,
      status: "ACTIVE",
      isVerified: true,
      role: "ADMIN",
      isDeleted: false,
    } as any);

    expect(
      authUnitTestEnvironment.redisStore.get("auth:user:user_1"),
    ).toContain('"role":"ADMIN"');
    expect(authUnitTestEnvironment.redisSet).toHaveBeenCalledWith(
      "auth:user:user_1",
      expect.any(String),
      "EX",
      AUTH_CACHE_TTL_SECONDS,
    );
  });

  it("removes reset password attempts", async () => {
    await removeResetPasswordAttempts("user_1");

    expect(authUnitTestEnvironment.redisDel).toHaveBeenCalledWith(
      "auth:reset-password:attempts:user_1",
    );
  });

  it("returns registered stage from app stage config", () => {
    expect(getRegisteredStage()).toBe("DEMO");
  });

  it("only cleans up expired unverified users", async () => {
    authUnitTestEnvironment.isExpiredUnverifiedLocalUser.mockReturnValue(true);

    const isCleaned = await handleExpiredUnverifiedUser({
      id: "user_1",
      createdAt: new Date("2020-01-01"),
      authProvider: "LOCAL",
      isVerified: false,
    } as any);

    expect(isCleaned).toBe(true);
    expect(
      authUnitTestEnvironment.cleanupExpiredUnverifiedUserById,
    ).toHaveBeenCalledWith("user_1");
  });

  it("does not clean up verified users", async () => {
    authUnitTestEnvironment.isExpiredUnverifiedLocalUser.mockReturnValue(false);

    await expect(
      handleExpiredUnverifiedUser({
        id: "user_1",
        createdAt: new Date("2020-01-01"),
        authProvider: "LOCAL",
        isVerified: true,
      } as any),
    ).resolves.toBe(false);
  });
});
