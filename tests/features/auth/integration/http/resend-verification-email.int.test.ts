import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

import { createAuthTestApp } from "../../../../helpers/create-test-app.js";
import { createAuthServiceModuleMock } from "../../../../helpers/auth/create-auth-service-module-mock.js";
import { createMockGetDeviceInfoModule } from "../../../../helpers/mock-get-device-info.js";
import { mockAuthLimiters } from "../../../../helpers/auth/mock-auth-limiters.js";
import {
  createMockAuthMiddlewareModule,
  mockAuthContextState,
  resetMockAuthContextState,
} from "../../../../helpers/auth/mock-auth-context.js";

const mocks = vi.hoisted(() => ({
  resendVerificationEmailService: vi.fn(),
}));

vi.mock("../../../../../src/features/auth/services/auth.service.js", () => ({
  ...createAuthServiceModuleMock({
    resendVerificationEmail: mocks.resendVerificationEmailService,
  }),
}));

vi.mock("../../../../../src/features/auth/utils/get-device-info.util.js", () =>
  createMockGetDeviceInfoModule(),
);

vi.mock(
  "../../../../../src/features/auth/api/http/middleware/auth.rate-limiters.js",
  () => mockAuthLimiters,
);

vi.mock("../../../../../src/features/auth/api/http/middleware/auth.middleware.js", () =>
  createMockAuthMiddlewareModule(),
);

const app = await createAuthTestApp();

describe("POST /api/auth/email/resend", () => {
  beforeEach(() => {
    process.env.JWT_SECRET = "test-jwt-secret";
    mocks.resendVerificationEmailService.mockReset();
    resetMockAuthContextState();
    mockAuthContextState.authenticated = true;
    mockAuthContextState.user = {
      id: "user_1",
      tokenVersion: 0,
      status: "ACTIVE",
      isVerified: false,
      role: "USER",
      isDeleted: false,
    };
  });

  it("resends the verification email successfully", async () => {
    mocks.resendVerificationEmailService.mockResolvedValue({
      user: { id: "user_1" },
    });

    const response = await request(app).post("/api/auth/email/resend").send({});

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      message: "Successfully sent another OTP to your email address",
    });
    expect(mocks.resendVerificationEmailService).toHaveBeenCalledWith({
      userId: "user_1",
      deviceInfo: {
        browser: "Chrome",
        os: "Linux",
        ip: "127.0.0.1",
      },
    });
  });

  it("rejects unauthenticated requests", async () => {
    mockAuthContextState.authenticated = false;
    mockAuthContextState.authError = {
      status: 400,
      message: "Not authenticated, no token",
    };

    const response = await request(app).post("/api/auth/email/resend").send({});

    expect(response.status).toBe(400);
    expect(response.body.message).toBe("Not authenticated, no token");
  });

  it("returns service errors", async () => {
    const error = new Error("User already verified") as Error & {
      statusCode?: number;
    };
    error.statusCode = 400;
    mocks.resendVerificationEmailService.mockRejectedValue(error);

    const response = await request(app).post("/api/auth/email/resend").send({});

    expect(response.status).toBe(400);
    expect(response.body.message).toBe("User already verified");
  });
});
