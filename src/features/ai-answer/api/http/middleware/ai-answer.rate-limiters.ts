import { RateLimiterRedis } from "rate-limiter-flexible";
import type { Request } from "express";

import { getRedisMessagingClient } from "../../../../../infrastructure/redis/redis.config.js";

import createRateLimiterMiddleware from "../../../../../infrastructure/http/middleware/create-rate-limiter.middleware.js";

const userKeyResolver = (req: Request) =>
  (req as Request & { user?: { id?: string } }).user?.id || req.ip || "unknown";

const generateAiAnswerLimiter = new RateLimiterRedis({
  storeClient: getRedisMessagingClient(),
  keyPrefix: "question:ai:answer",
  points: 10,
  duration: 60 * 30,
});

const updateAiAnswerSettingsLimiter = new RateLimiterRedis({
  storeClient: getRedisMessagingClient(),
  keyPrefix: "question:settings:update",
  points: 12,
  duration: 60 * 60,
});

const createFeedbackOnAiAnswerLimiter = new RateLimiterRedis({
  storeClient: getRedisMessagingClient(),
  keyPrefix: "question:ai:feedback:create",
  points: 15,
  duration: 60 * 15,
});

const editAiFeedbackLimiter = new RateLimiterRedis({
  storeClient: getRedisMessagingClient(),
  keyPrefix: "question:ai:feedback:edit",
  points: 15,
  duration: 60 * 15,
});

const generateAiAnswerLimiterMiddleware = createRateLimiterMiddleware(
  generateAiAnswerLimiter,
  "Too many AI answer requests, please try again later",
  userKeyResolver,
);

const updateAiAnswerSettingsLimiterMiddleware = createRateLimiterMiddleware(
  updateAiAnswerSettingsLimiter,
  "Too many question settings updates, please try again later",
  userKeyResolver,
);

const createFeedbackOnAiAnswerLimiterMiddleware = createRateLimiterMiddleware(
  createFeedbackOnAiAnswerLimiter,
  "Too many AI answer feedback requests, please try again later",
  userKeyResolver,
);

const editAiFeedbackLimiterMiddleware = createRateLimiterMiddleware(
  editAiFeedbackLimiter,
  "Too many AI answer feedback edit requests, please try again later",
  userKeyResolver,
);

export {
  createFeedbackOnAiAnswerLimiterMiddleware,
  editAiFeedbackLimiterMiddleware,
  generateAiAnswerLimiterMiddleware,
  updateAiAnswerSettingsLimiterMiddleware,
};
