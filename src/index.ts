import dotenv from "dotenv";
import cors from "cors";
import bodyParser from "body-parser";
import http from "http";
import path from "path";

import { ApolloServer } from "@apollo/server";
import { expressMiddleware } from "@as-integrations/express5";

import type AuthenticatedRequest from "./infrastructure/http/authenticated-request.type.js";
import type { User } from "./generated/prisma/client.js";

import prisma from "./infrastructure/database/prisma.config.js";
import connectMongoDB from "./infrastructure/database/mongodb.config.js";
import { getRedisCacheClient } from "./infrastructure/redis/redis.config.js";

import closeAllRedisConnections from "./infrastructure/redis/utils/close-all-redis-connections.util.js";

import { appEnvSchema } from "./infrastructure/config/config.schema.js";
import createUserLoader from "./features/user/api/graphql/dataloaders/user.loader.js";
import createQuestionProcessingStateLoader from "./features/question/api/graphql/dataloaders/question-processing-state.loader.js";
import createAiAnswerAvailabilityLoader from "./features/ai-answer/api/graphql/dataloaders/ai-answer-availability.loader.js";
import typeDefs from "./api/graphql/type-defs/index.js";
import resolvers from "./api/graphql/resolvers/index.js";
import authenticateGraphQLUser from "./features/auth/api/http/middleware/graphql-auth.middleware.js";
import initSocket from "./infrastructure/realtime/socket-server.js";
import createApp from "./app.js";

dotenv.config({ path: path.resolve(process.cwd(), ".env") });
const appEnv = appEnvSchema.parse(process.env);

const apolloServer = new ApolloServer({
  typeDefs,
  resolvers,
});

await apolloServer.start();

const app = await createApp();
const server = http.createServer(app);

initSocket(server);

connectMongoDB(appEnv.MONGO_URI);

app.use(
  "/graphql",
  cors<cors.CorsRequest>({
    credentials: true,
  }),
  bodyParser.json(),
  expressMiddleware(apolloServer, {
    context: async ({ req }) => {
      const user: User = await authenticateGraphQLUser(
        req as AuthenticatedRequest,
      );

      return {
        token: req.headers.authorization,
        prisma,
        getRedisCacheClient,
        user,
        loaders: {
          userLoader: createUserLoader(),
          questionProcessingStateLoader: createQuestionProcessingStateLoader(),
          aiAnswerAvailabilityLoader: createAiAnswerAvailabilityLoader(),
        },
      };
    },
  }),
);

const port = appEnv.PORT;

server.on("error", (err) => {
  console.error("Server failed to start:", err);
  process.exit(1);
});

process.on("SIGTERM", async () => {
  await closeAllRedisConnections();
  process.exit(0);
});

process.on("SIGINT", async () => {
  await closeAllRedisConnections();
  process.exit(0);
});

server.listen(port, () =>
  console.log(`Server running on http://localhost:${port}`),
);
