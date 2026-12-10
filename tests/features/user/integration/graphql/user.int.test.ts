import { beforeEach, describe, expect, it, vi } from "vitest";

import type { UserGraphqlContext } from "../../../../helpers/user/execute-user-graphql.js";

const getFlattenedUserById = vi.fn();

vi.mock("../../../../../src/features/user/services/user-data.service.js", async () => {
  const actual = await vi.importActual<
    typeof import("../../../../../src/features/user/services/user-data.service.js")
  >("../../../../../src/features/user/services/user-data.service.js");

  return {
    ...actual,
    getFlattenedUserById,
  };
});

const { default: executeUserGraphql } = await import(
  "../../../../helpers/user/execute-user-graphql.js"
);

const query = `
  query User($id: String!) {
    user(id: $id) {
      id
      username
      email
      role
      profile {
        displayName
        bio
        profilePictureUrl
        profilePictureKey
      }
      stats {
        reputationPoints
        questionsAsked
        answersGiven
        acceptedAnswers
        bestAnswers
      }
      statusState {
        status
        isDeleted
      }
      createdAt
    }
  }
`;

type UserQueryResult = {
  user: {
    id: string;
    username: string;
    email: string;
    role: string;
    profile: {
      displayName: string | null;
      bio: string | null;
      profilePictureUrl: string | null;
      profilePictureKey: string | null;
    };
    stats: {
      reputationPoints: number;
      questionsAsked: number;
      answersGiven: number;
      acceptedAnswers: number;
      bestAnswers: number;
    };
    statusState: {
      status: string;
      isDeleted: boolean;
    };
    createdAt: string;
  } | null;
};

describe("GraphQL user query", () => {
  const redisGet = vi.fn();
  const redisSet = vi.fn();

  const contextValue: UserGraphqlContext = {
    user: {
      id: "user_1",
    },
    prisma: {
      user: {},
    },
    getRedisCacheClient: () => ({
      get: redisGet,
      set: redisSet,
    }),
    loaders: {
      userLoader: {
        loadMany: vi.fn(),
      },
    },
  };

  beforeEach(() => {
    redisGet.mockReset();
    redisSet.mockReset();
    getFlattenedUserById.mockReset();
  });

  it("returns a sanitized user from cache without prisma lookup", async () => {
    redisGet.mockResolvedValue(
      JSON.stringify({
        id: "user_1",
        username: "cachedUser",
        email: "cached@example.com",
        role: "USER",
        auth: {
          authProvider: "LOCAL",
          isVerified: true,
        },
        profile: {
          displayName: "Cached User",
          bio: "Cached bio",
          profilePictureUrl: null,
          profilePictureKey: null,
        },
        stats: {
          reputationPoints: 11,
          questionsAsked: 3,
          answersGiven: 4,
          acceptedAnswers: 1,
          bestAnswers: 1,
        },
        statusState: {
          status: "ACTIVE",
          isDeleted: false,
        },
        createdAt: "2026-01-01T00:00:00.000Z",
      }),
    );

    const result = await executeUserGraphql<UserQueryResult>({
      query,
      variables: {
        id: "user_1",
      },
      contextValue,
    });

    expect(result.errors).toBeUndefined();
    expect(result.data?.user).toEqual({
      id: "user_1",
      username: "cachedUser",
      email: "cached@example.com",
      role: "USER",
      profile: {
        displayName: "Cached User",
        bio: "Cached bio",
        profilePictureUrl: null,
        profilePictureKey: null,
      },
      stats: {
        reputationPoints: 11,
        questionsAsked: 3,
        answersGiven: 4,
        acceptedAnswers: 1,
        bestAnswers: 1,
      },
      statusState: {
        status: "ACTIVE",
        isDeleted: false,
      },
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    expect(redisGet).toHaveBeenCalledWith("user:user_1");
    expect(getFlattenedUserById).not.toHaveBeenCalled();
  });

  it("loads, sanitizes, and caches users on a cache miss", async () => {
    redisGet.mockResolvedValue(null);
    redisSet.mockResolvedValue("OK");
    getFlattenedUserById.mockResolvedValue({
      id: "user_1",
      username: "freshUser",
      email: "fresh@example.com",
      role: "USER",
      createdAt: "2026-02-01T00:00:00.000Z",
      password: "hashed-password",
      tokenVersion: 3,
      otp: "123456",
      deletedAt: null,
      auth: {
        authProvider: "LOCAL",
        isVerified: true,
      },
      profile: {
        displayName: "Fresh User",
        bio: "Fresh bio",
      },
      stats: {
        reputationPoints: 0,
        questionsAsked: 7,
        answersGiven: 9,
        acceptedAnswers: 0,
        bestAnswers: 2,
      },
      statusState: {
        status: "ACTIVE",
        isDeleted: false,
      },
    });

    const result = await executeUserGraphql<UserQueryResult>({
      query,
      variables: {
        id: "user_1",
      },
      contextValue,
    });

    expect(result.errors).toBeUndefined();
    expect(result.data?.user).toEqual({
      id: "user_1",
      username: "freshUser",
      email: "fresh@example.com",
      role: "USER",
      profile: {
        displayName: "Fresh User",
        bio: "Fresh bio",
        profilePictureUrl: null,
        profilePictureKey: null,
      },
      stats: {
        reputationPoints: 0,
        questionsAsked: 7,
        answersGiven: 9,
        acceptedAnswers: 0,
        bestAnswers: 2,
      },
      statusState: {
        status: "ACTIVE",
        isDeleted: false,
      },
      createdAt: "2026-02-01T00:00:00.000Z",
    });
    expect(getFlattenedUserById).toHaveBeenCalledWith("user_1");
    expect(redisSet).toHaveBeenCalledWith(
      "user:user_1",
      expect.any(String),
      "EX",
      60 * 20,
    );
    expect(JSON.parse(redisSet.mock.calls[0][1])).toEqual({
      id: "user_1",
      username: "freshUser",
      email: "fresh@example.com",
      role: "USER",
      createdAt: "2026-02-01T00:00:00.000Z",
      auth: {
        authProvider: "LOCAL",
        isVerified: true,
      },
      profile: {
        displayName: "Fresh User",
        bio: "Fresh bio",
        profilePictureUrl: null,
        profilePictureKey: null,
      },
      stats: {
        reputationPoints: 0,
        questionsAsked: 7,
        answersGiven: 9,
        acceptedAnswers: 0,
        bestAnswers: 2,
      },
      statusState: {
        status: "ACTIVE",
        isDeleted: false,
      },
    });
  });

  it("returns not found errors when the user does not exist", async () => {
    redisGet.mockResolvedValue(null);
    getFlattenedUserById.mockResolvedValue(null);

    const result = await executeUserGraphql<UserQueryResult>({
      query,
      variables: {
        id: "missing_user",
      },
      contextValue,
    });

    expect(result.data?.user).toBeNull();
    expect(result.errors?.[0]?.message).toBe("User not found");
  });
});
