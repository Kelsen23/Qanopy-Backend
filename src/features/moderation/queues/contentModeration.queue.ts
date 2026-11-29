import { Queue } from "bullmq";

import { redisMessagingClientConnection } from "../../../infrastructure/redis/redis.config.js";

const contentModerationQueue = new Queue("contentModerationQueue", {
  connection: redisMessagingClientConnection,
});

export default contentModerationQueue;
