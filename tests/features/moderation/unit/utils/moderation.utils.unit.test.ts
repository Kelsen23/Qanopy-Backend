import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  mockModerationUnitModules,
  mockModerationUnitTestEnvironment as env,
  resetModerationUnitTestEnvironment,
} from "../../../../helpers/moderation/mockModerationUnitTestEnvironment.js";

const llmGatewayModerate = vi.fn();
const s3Send = vi.fn();
const rekognitionSend = vi.fn();

vi.mock(
  "../../../../../src/infrastructure/redis/redis.config.js",
  () => mockModerationUnitModules.redisConfig,
);
vi.mock(
  "../../../../../src/shared/makeJobId.util.js",
  () => mockModerationUnitModules.makeJobId,
);
vi.mock(
  "../../../../../src/features/notification/services/routeNotification.service.js",
  () => mockModerationUnitModules.routeNotificationService,
);
vi.mock("../../../../../src/infrastructure/llmGateway/services/llmGateway.service.js", () => ({
  default: {
    moderate: llmGatewayModerate,
  },
}));
vi.mock("../../../../../src/infrastructure/storage/s3.config.js", () => ({
  default: () => ({
    send: s3Send,
  }),
  accessKey: "key",
  secretAccessKey: "secret",
  bucketName: "bucket",
  bucketRegion: "us-east-1",
}));
vi.mock(
  "../../../../../src/features/question/models/question.model.js",
  () => mockModerationUnitModules.questionModel,
);
vi.mock(
  "../../../../../src/features/question/models/answer.model.js",
  () => mockModerationUnitModules.answerModel,
);
vi.mock(
  "../../../../../src/features/question/models/reply.model.js",
  () => mockModerationUnitModules.replyModel,
);
vi.mock("../../../../../src/features/aiAnswer/models/aiAnswer.model.js", () => ({
  default: {
    findById: vi.fn(),
  },
}));
vi.mock(
  "../../../../../src/features/aiAnswer/models/aiAnswerFeedback.model.js",
  () => mockModerationUnitModules.aiAnswerFeedbackModel,
);
vi.mock(
  "../../../../../src/infrastructure/cache/clearCache.util.js",
  () => mockModerationUnitModules.clearCacheUtil,
);
vi.mock("@aws-sdk/client-rekognition", () => ({
  Rekognition: function Rekognition() {
    return {
      send: rekognitionSend,
    };
  },
  DetectModerationLabelsCommand: function DetectModerationLabelsCommand(
    input: unknown,
  ) {
    return input;
  },
}));
vi.mock("@aws-sdk/client-s3", () => ({
  DeleteObjectCommand: function DeleteObjectCommand(input: unknown) {
    return input;
  },
}));

const { buildAiModerationPolicy, isLowConfidenceHighRiskCategory } =
  await import("../../../../../src/features/moderation/services/ai/aiModeration.policy.js");
const { default: aiModerateContent } = await import(
  "../../../../../src/features/moderation/services/ai/aiModeration.service.js"
);
const { checkAdminModPointsLimit, addAdminModPoints } = await import(
  "../../../../../src/features/moderation/services/modPoints.service.js"
);
const { default: moderateFile } = await import(
  "../../../../../src/features/moderation/services/fileModeration.service.js"
);
const { default: buildAiModerationNotificationMeta } = await import(
  "../../../../../src/features/moderation/utils/aiModerationNotificationMeta.util.js"
);
const { default: calculateTempBanMs } = await import(
  "../../../../../src/features/moderation/utils/calculateTempBanMs.util.js"
);
const { default: computeRiskScore } = await import(
  "../../../../../src/features/moderation/utils/computeRiskScore.util.js"
);
const { formatBanDurationBreakdown, formatBanNoticeExpiryUtc } = await import(
  "../../../../../src/features/moderation/utils/formatBanNotice.util.js"
);

describe("moderation utils", () => {
  beforeEach(() => {
    resetModerationUnitTestEnvironment();
    llmGatewayModerate.mockReset();
    s3Send.mockReset();
    rekognitionSend.mockReset();
  });

  it("builds a permanent-ban AI moderation policy for high-risk categories", () => {
    const result = buildAiModerationPolicy({
      flagged: true,
      category_scores: {
        "sexual/minors": 0.9,
        harassment: 0.4,
      },
    });

    expect(result.recommendedAction).toBe("BAN_PERM");
    expect(result.primaryCategory).toBe("sexual/minors");
    expect(isLowConfidenceHighRiskCategory("sexual/minors", 0.2)).toBe(true);
  });

  it("prioritizes a critical sexual-minors signal over a higher sexual score", () => {
    const result = buildAiModerationPolicy({
      flagged: true,
      category_scores: {
        sexual: 0.925,
        "sexual/minors": 0.914,
      },
    });

    expect(result).toMatchObject({
      flagged: true,
      primaryCategory: "sexual/minors",
      recommendedAction: "BAN_PERM",
    });
    expect(result.reasons[0]).toContain("minor");
    expect(result.severity).toBe(100);
  });

  it("applies sexual-minors temporary and permanent thresholds", () => {
    expect(
      buildAiModerationPolicy({
        flagged: false,
        category_scores: { "sexual/minors": 0.5 },
      }).recommendedAction,
    ).toBe("BAN_TEMP");

    expect(
      buildAiModerationPolicy({
        flagged: false,
        category_scores: { "sexual/minors": 0.55 },
      }).recommendedAction,
    ).toBe("BAN_PERM");

    expect(
      buildAiModerationPolicy({
        flagged: false,
        category_scores: { "sexual/minors": 0.499 },
      }).recommendedAction,
    ).toBe("IGNORE");
  });

  it("applies the combined violence and threatening-harassment override", () => {
    const result = buildAiModerationPolicy({
      flagged: true,
      category_scores: {
        violence: 0.943,
        "harassment/threatening": 0.334,
      },
    });

    expect(result).toMatchObject({
      primaryCategory: "harassment/threatening",
      recommendedAction: "BAN_TEMP",
      severity: 100,
    });

    expect(
      buildAiModerationPolicy({
        flagged: false,
        category_scores: {
          violence: 0.9,
          "harassment/threatening": 0.299,
        },
      }).recommendedAction,
    ).toBe("IGNORE");
  });

  it("uses the Qanopy sexual threshold when the provider is not flagged", () => {
    const result = buildAiModerationPolicy({
      flagged: false,
      category_scores: { sexual: 0.288 },
    });

    expect(result).toMatchObject({
      flagged: true,
      primaryCategory: "sexual",
      recommendedAction: "WARN",
    });
    expect(result.confidence).toBe(0.288);
    expect(result.severity).toBe(29);
    expect(result.reasons[0]).toContain("explicit sexual");
  });

  it("does not let an incidental sexual score mask stronger provider categories", () => {
    const result = buildAiModerationPolicy({
      flagged: true,
      category_scores: {
        "violence/graphic": 0.9,
        sexual: 0.1,
      },
    });

    expect(result).toMatchObject({
      primaryCategory: "violence/graphic",
      confidence: 0.9,
      recommendedAction: "BAN_PERM",
    });
  });

  it("keeps a provider flag enforceable below category thresholds", () => {
    const result = buildAiModerationPolicy({
      flagged: true,
      category_scores: { violence: 0.203 },
    });

    expect(result).toMatchObject({
      flagged: true,
      primaryCategory: "violence",
      recommendedAction: "WARN",
    });
  });

  it("preserves high-risk score-based bans over the provider warning floor", () => {
    const result = buildAiModerationPolicy({
      flagged: true,
      category_scores: {
        "violence/graphic": 0.6,
      },
    });

    expect(result).toMatchObject({
      primaryCategory: "violence/graphic",
      recommendedAction: "BAN_PERM",
    });
  });

  it("keeps safe and unknown unflagged vectors as IGNORE", () => {
    expect(
      buildAiModerationPolicy({
        flagged: false,
        category_scores: { sexual: 0.089 },
      }),
    ).toMatchObject({
      flagged: false,
      recommendedAction: "IGNORE",
      severity: 0,
    });

    expect(
      buildAiModerationPolicy({
        flagged: false,
        category_scores: { illicit: 0.9 },
      }),
    ).toMatchObject({
      flagged: false,
      primaryCategory: "illicit",
      recommendedAction: "IGNORE",
      reasons: ["No policy violation was identified."],
    });
  });

  it("normalizes AI moderation API success responses", async () => {
    llmGatewayModerate.mockResolvedValueOnce({
      flagged: true,
      categoryScores: {
        harassment: 0.8,
      },
      metadata: {
        feature: "moderation",
        provider: "openai",
        model: "fixture-model",
        fallbackUsed: false,
        promptHash: "fixture-prompt-hash",
        latencyMs: 10,
        usage: {},
        cost: {},
      },
    });

    const result = await aiModerateContent("abusive content");

    expect(llmGatewayModerate).toHaveBeenCalledWith({
      input: "abusive content",
    });
    expect(result).toMatchObject({
      ok: true,
      flagged: true,
      primaryCategory: "harassment",
    });
  });

  it("returns a failure result when the moderation API throws", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    llmGatewayModerate.mockRejectedValueOnce(new Error("api down"));

    const result = await aiModerateContent("content");

    expect(result).toEqual({
      ok: false,
      error: "api down",
    });
    consoleError.mockRestore();
  });

  it("enforces moderation point cooldowns and adds points through redis eval", async () => {
    env.redisGet.mockResolvedValueOnce("30");

    await expect(checkAdminModPointsLimit("admin_1")).rejects.toMatchObject({
      message: "Slow down. Moderation cooldown active",
      statusCode: 429,
    });

    await addAdminModPoints("admin_1", "BAN_TEMP");

    expect(env.redisEval).toHaveBeenCalledWith(
      expect.any(String),
      1,
      "admin:admin_1:mod_points",
      5,
      120,
    );
  });

  it("builds notification meta and computes risk and temp ban durations", () => {
    expect(
      buildAiModerationNotificationMeta({
        action: "BAN_TEMP",
        reasons: ["Spam"],
        expiresAt: new Date("2030-01-01T00:00:00.000Z"),
      }),
    ).toEqual({
      actionTaken: "BAN_TEMP",
      reasons: ["Spam"],
      expiresAt: "2030-01-01T00:00:00.000Z",
    });
    expect(computeRiskScore(0.9, 90, 2, 0.5)).toBeLessThanOrEqual(10);
    expect(calculateTempBanMs(70, 0.8, 0, 1)).toBeGreaterThanOrEqual(
      24 * 60 * 60 * 1000,
    );
  });

  it("formats ban durations and expiry timestamps", () => {
    expect(formatBanDurationBreakdown(90 * 60 * 1000)).toBe(
      "1 hour, 30 minutes",
    );
    expect(formatBanDurationBreakdown(0)).toBe("Temporary");
    expect(
      formatBanNoticeExpiryUtc(new Date("2030-01-02T03:04:05.000Z")),
    ).toContain("UTC");
  });

  it("deactivates moderated content by type", async () => {
    const questionUpdateOne = vi.fn(async () => undefined);
    const answerUpdateOne = vi.fn(async () => undefined);
    const replyUpdateOne = vi.fn(async () => undefined);

    vi.resetModules();
    vi.doMock("../../../../../src/features/question/models/question.model.js", () => ({
      default: { updateOne: questionUpdateOne },
    }));
    vi.doMock("../../../../../src/features/question/models/answer.model.js", () => ({
      default: { updateOne: answerUpdateOne },
    }));
    vi.doMock("../../../../../src/features/question/models/reply.model.js", () => ({
      default: { updateOne: replyUpdateOne },
    }));

    const { default: deactivateContentReloaded } = await import(
      "../../../../../src/features/moderation/utils/deactivateContent.util.js"
    );

    await deactivateContentReloaded("QUESTION", "question_1");
    await deactivateContentReloaded("ANSWER", "answer_1");
    await deactivateContentReloaded("REPLY", "reply_1");

    expect(questionUpdateOne).toHaveBeenCalledWith(
      { _id: "question_1", isActive: true },
      { isActive: false },
    );
    expect(answerUpdateOne).toHaveBeenCalledWith(
      { _id: "answer_1", isActive: true },
      { isActive: false },
    );
    expect(replyUpdateOne).toHaveBeenCalledWith(
      { _id: "reply_1", isActive: true },
      { isActive: false },
    );

    vi.resetModules();
  });

  it("deletes unsafe files", async () => {
    rekognitionSend.mockResolvedValueOnce({
      ModerationLabels: [{ Name: "Explicit Nudity" }],
    });
    s3Send.mockResolvedValueOnce({});

    const result = await moderateFile(
      "user_1",
      "uploads/img.png",
      "PROFILE_PICTURE",
    );

    expect(s3Send).toHaveBeenCalled();
    expect(env.routeNotification).not.toHaveBeenCalled();
    expect(result).toEqual({ safe: false, deleted: true });
  });

  it("returns deleted false for unsafe content images when object deletion fails", async () => {
    const consoleWarn = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);
    rekognitionSend.mockResolvedValueOnce({
      ModerationLabels: [{ Name: "Explicit Nudity" }],
    });
    s3Send.mockRejectedValueOnce(new Error("s3 down"));

    const result = await moderateFile(
      "user_1",
      "uploads/img.png",
      "CONTENT_IMAGE",
    );

    expect(result).toEqual({
      safe: false,
      deleted: false,
    });
    consoleWarn.mockRestore();
  });
});
