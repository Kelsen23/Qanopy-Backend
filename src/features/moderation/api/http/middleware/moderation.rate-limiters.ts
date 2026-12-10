import { RateLimiterRedis } from "rate-limiter-flexible";

import { getRedisMessagingClient } from "../../../../../infrastructure/redis/redis.config.js";

import createRateLimiterMiddleware from "../../../../../infrastructure/http/middleware/create-rate-limiter.middleware.js";

import type { Request } from "express";

const userKeyResolver = (req: Request) =>
  (req as Request & { user?: { id?: string } }).user?.id || req.ip || "unknown";

const createReportLimiter = new RateLimiterRedis({
  storeClient: getRedisMessagingClient(),
  keyPrefix: "moderation:user:report:create",
  points: 8,
  duration: 60 * 10,
});

const createReportLimiterMiddleware = createRateLimiterMiddleware(
  createReportLimiter,
  "Too many reports from this account, please try again later",
  userKeyResolver,
);

export { createReportLimiterMiddleware };
