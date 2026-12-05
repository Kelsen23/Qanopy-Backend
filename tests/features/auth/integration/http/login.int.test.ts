import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

import { createAuthTestApp } from "../../../../helpers/create-test-app.js";
import { createAuthServiceModuleMock } from "../../../../helpers/auth/create-auth-service-module-mock.js";
import { mockAuthLimiters } from "../../../../helpers/auth/mock-auth-limiters.js";
import { mockAuthMiddlewares } from "../../../../helpers/auth/mock-auth-middlewares.js";

const mocks = vi.hoisted(() => ({
  loginService: vi.fn(),
}));

vi.mock("../../../../../src/features/auth/services/auth.service.js", () => ({
  ...createAuthServiceModuleMock({
    login: mocks.loginService,
  }),
}));

vi.mock(
  "../../../../../src/features/auth/api/http/middleware/auth.rate-limiters.js",
  () => mockAuthLimiters,
);

vi.mock(
  "../../../../../src/features/auth/api/http/middleware/auth.middleware.js",
  () => mockAuthMiddlewares,
);

const app = await createAuthTestApp();

describe("POST /api/auth/login", () => {
  beforeEach(() => {
    process.env.JWT_SECRET = "test-jwt-secret";
    mocks.loginService.mockReset();
  });

  it("logs in a user and sets the auth cookie", async () => {
    mocks.loginService.mockResolvedValue({
      user: {
        id: "user_1",
        tokenVersion: 2,
        username: "testUser",
        email: "test@example.com",
        otpExpireAt: null,
        otpResendAvailableAt: null,
        isVerified: true,
      },
    });

    const response = await request(app).post("/api/auth/login").send({
      email: "test@example.com",
      password: "Password1!",
    });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      message: "Successfully logged in",
      user: {
        username: "testUser",
        email: "test@example.com",
        otpExpireAt: null,
        otpResendAvailableAt: null,
        isVerified: true,
      },
    });
    expect(response.headers["set-cookie"]).toBeDefined();
    expect(mocks.loginService).toHaveBeenCalledWith({
      email: "test@example.com",
      password: "Password1!",
    });
  });

  it("rejects invalid payloads", async () => {
    const response = await request(app).post("/api/auth/login").send({
      email: "not-an-email",
      password: "123",
    });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe("Validation Failed");
    expect(mocks.loginService).not.toHaveBeenCalled();
  });

  it("returns service errors", async () => {
    const error = new Error("Invalid credentials") as Error & {
      statusCode?: number;
    };
    error.statusCode = 400;

    mocks.loginService.mockRejectedValue(error);

    const response = await request(app).post("/api/auth/login").send({
      email: "test@example.com",
      password: "Password1!",
    });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe("Invalid credentials");
  });
});
