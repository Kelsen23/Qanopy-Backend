import { Queue } from "bullmq";

import { redisMessagingClientConnection } from "../../../infrastructure/redis/redis.config.js";

const unverifiedAccountCleanupQueue = new Queue(
  "unverifiedAccountCleanupQueue",
  {
    connection: redisMessagingClientConnection,
  },
);

export default unverifiedAccountCleanupQueue;
