import createUserLoader from "../../../src/features/user/api/graphql/dataloaders/user.loader.js";
import authenticateGraphQLUser from "../../../src/features/auth/api/http/middleware/graphql-auth.middleware.js";

import prisma from "../../../src/infrastructure/database/prisma.config.js";
import { getRedisCacheClient } from "../../../src/infrastructure/redis/redis.config.js";

const createGraphqlAuthContext = async (req: {
  cookies?: {
    token?: string;
  };
  headers?: {
    authorization?: string;
  };
}) => {
  const user = await authenticateGraphQLUser(req as any);

  return {
    token: req.headers?.authorization,
    prisma,
    getRedisCacheClient,
    user,
    loaders: {
      userLoader: createUserLoader(),
    },
  };
};

export default createGraphqlAuthContext;
