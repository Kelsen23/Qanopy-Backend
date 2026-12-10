import { beforeEach, describe, expect, it, vi } from "vitest";

const redisDel = vi.fn();
const redisGet = vi.fn();
const redisSet = vi.fn();
const redisEval = vi.fn();
const redisHgetall = vi.fn();
const redisScan = vi.fn();
const getRedisCacheClient = vi.fn(() => ({
  get: redisGet,
  set: redisSet,
  del: redisDel,
  eval: redisEval,
  hgetall: redisHgetall,
  scan: redisScan,
  multi: () => ({
    hset: vi.fn().mockReturnThis(),
    expire: vi.fn().mockReturnThis(),
    exec: vi.fn(async () => []),
  }),
}));
const updateUserStats = vi.fn();
const questionFindByIdAndUpdate = vi.fn();
const answerFindByIdAndUpdate = vi.fn();

vi.mock("../../../../../../src/infrastructure/redis/redis.config.js", () => ({
  getRedisCacheClient,
}));

vi.mock("../../../../../../src/features/question/models/question.model.js", () => ({
  default: {
    findByIdAndUpdate: questionFindByIdAndUpdate,
  },
}));

vi.mock("../../../../../../src/features/question/models/answer.model.js", () => ({
  default: {
    findByIdAndUpdate: answerFindByIdAndUpdate,
  },
}));

vi.mock("../../../../../../src/features/user/utils/update-user-stats.util.js", () => ({
  default: updateUserStats,
}));

const { default: processStatsJob } = await import(
  "../../../../../../src/features/user/services/worker/stats.service.js"
);

describe("stats worker service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    redisGet.mockResolvedValue(null);
    redisSet.mockResolvedValue("OK");
    redisEval.mockResolvedValue(1);
    redisHgetall.mockResolvedValue({});
    redisScan.mockResolvedValue(["0", []]);
  });

  it("updates prisma stats and clears the user cache", async () => {
    await processStatsJob("ASK_QUESTION", {
      userId: "user_1",
      action: "ASK_QUESTION",
    });

    expect(updateUserStats).toHaveBeenCalledWith("user_1", {
      questionsAsked: { increment: 1 },
    });
    expect(redisDel).toHaveBeenCalledWith("user:user_1");
    expect(questionFindByIdAndUpdate).not.toHaveBeenCalled();
    expect(answerFindByIdAndUpdate).not.toHaveBeenCalled();
  });

  it("updates mongo-only reply stats without touching the user cache", async () => {
    await processStatsJob("GIVE_REPLY", {
      userId: "user_1",
      action: "GIVE_REPLY",
      answerId: "answer_1",
    });

    expect(updateUserStats).not.toHaveBeenCalled();
    expect(answerFindByIdAndUpdate).toHaveBeenCalledWith("answer_1", {
      $inc: { replyCount: 1 },
    });
    expect(redisDel).not.toHaveBeenCalled();
  });

  it("updates both prisma and question mongo stats for answer creation", async () => {
    await processStatsJob("GIVE_ANSWER", {
      userId: "user_1",
      action: "GIVE_ANSWER",
      questionId: "question_1",
    });

    expect(updateUserStats).toHaveBeenCalledWith("user_1", {
      answersGiven: { increment: 1 },
      reputationPoints: { increment: 2 },
    });
    expect(questionFindByIdAndUpdate).toHaveBeenCalledWith("question_1", {
      $inc: { answerCount: 1 },
    });
    expect(redisDel).toHaveBeenNthCalledWith(1, "user:user_1");
    expect(redisDel).toHaveBeenNthCalledWith(2, "question:question_1");
  });

  it("skips replayed reputation jobs with the same event id", async () => {
    redisHgetall.mockResolvedValueOnce({}).mockResolvedValueOnce({
      prisma: "1",
    });

    await processStatsJob("CHANGE_REPUTATION_POINTS", {
      userId: "user_1",
      action: "RECEIVE_UPVOTE_QUESTION",
      eventId: "vote__1",
    });

    await processStatsJob("CHANGE_REPUTATION_POINTS", {
      userId: "user_1",
      action: "RECEIVE_UPVOTE_QUESTION",
      eventId: "vote__1",
    });

    expect(updateUserStats).toHaveBeenCalledTimes(1);
    expect(redisSet).toHaveBeenCalledTimes(2);
    expect(redisHgetall).toHaveBeenCalledTimes(2);
  });

  it("rejects unknown actions and missing mongo target ids", async () => {
    await expect(
      processStatsJob("NOT_REAL", {
        userId: "user_1",
        action: "NOT_REAL",
      }),
    ).rejects.toThrow("Unknown action: NOT_REAL");

    await expect(
      processStatsJob("GIVE_REPLY", {
        userId: "user_1",
        action: "GIVE_REPLY",
      }),
    ).rejects.toThrow("Mongo target ID missing for action");
  });
});
