import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

import { createAuthTestApp } from "../../../../helpers/create-test-app.js";
import { createAuthServiceModuleMock } from "../../../../helpers/auth/create-auth-service-module-mock.js";
import {
  createMockGetDeviceInfoModule,
  defaultMockDeviceInfo,
} from "../../../../helpers/mock-get-device-info.js";
import { mockAuthLimiters } from "../../../../helpers/auth/mock-auth-limiters.js";
import { mockAuthMiddlewares } from "../../../../helpers/auth/mock-auth-middlewares.js";

const mocks = vi.hoisted(() => ({
  registerService: vi.fn(),
}));

vi.mock("../../../../../src/features/auth/services/auth.service.js", () => ({
  ...createAuthServiceModuleMock({
    register: mocks.registerService,
  }),
}));

vi.mock("../../../../../src/features/auth/utils/get-device-info.util.js", () =>
  createMockGetDeviceInfoModule(defaultMockDeviceInfo),
);

vi.mock(
  "../../../../../src/features/auth/api/http/middleware/auth.rate-limiters.js",
  () => mockAuthLimiters,
);

vi.mock(
  "../../../../../src/features/auth/api/http/middleware/auth.middleware.js",
  () => mockAuthMiddlewares,
);

const app = await createAuthTestApp();

describe("POST /api/auth/register", () => {
  beforeEach(() => {
    process.env.JWT_SECRET = "test-jwt-secret";
    mocks.registerService.mockReset();
  });

  it("registers a user and sets the auth cookie", async () => {
    const otpExpireAt = new Date(Date.now() + 120_000);
    const otpResendAvailableAt = new Date(Date.now() + 30_000);

    mocks.registerService.mockResolvedValue({
      user: {
        id: "user_1",
        tokenVersion: 0,
        username: "testUser",
        email: "test@example.com",
        isVerified: false,
      },
      otpExpireAt,
      otpResendAvailableAt,
    });

    const response = await request(app).post("/api/auth/register").send({
      username: "testUser",
      email: "test@example.com",
      password: "Password1!",
    });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      message: "Successfully registered",
      user: {
        username: "testUser",
        email: "test@example.com",
        otpExpireAt: otpExpireAt.toISOString(),
        otpResendAvailableAt: otpResendAvailableAt.toISOString(),
        isVerified: false,
      },
    });
    expect(response.headers["set-cookie"]).toBeDefined();
    expect(mocks.registerService).toHaveBeenCalledWith({
      username: "testUser",
      email: "test@example.com",
      password: "Password1!",
      deviceInfo: {
        browser: "Chrome",
        os: "Linux",
        ip: "127.0.0.1",
      },
    });
  });

  it("rejects invalid payloads", async () => {
    const response = await request(app).post("/api/auth/register").send({
      username: "tu",
      email: "not-an-email",
      password: "123",
    });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe("Validation Failed");
    expect(mocks.registerService).not.toHaveBeenCalled();
  });

  it("cleans usernames through zod before calling the service", async () => {
    const otpExpireAt = new Date(Date.now() + 120_000);
    const otpResendAvailableAt = new Date(Date.now() + 30_000);

    mocks.registerService.mockResolvedValue({
      user: {
        id: "user_1",
        tokenVersion: 0,
        username: "Alice Smith",
        email: "test@example.com",
        isVerified: false,
      },
      otpExpireAt,
      otpResendAvailableAt,
    });

    const response = await request(app).post("/api/auth/register").send({
      username: "  Ａlice\u200b\tSmith  ",
      email: "test@example.com",
      password: "Password1!",
    });

    expect(response.status).toBe(200);
    expect(mocks.registerService).toHaveBeenCalledWith({
      username: "Alice Smith",
      email: "test@example.com",
      password: "Password1!",
      deviceInfo: {
        browser: "Chrome",
        os: "Linux",
        ip: "127.0.0.1",
      },
    });
  });
});
