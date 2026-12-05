import { Queue } from "bullmq";

import { redisMessagingClientConnection } from "../../../infrastructure/redis/redis.config.js";

const moderationMetricsQueue = new Queue("moderationMetricsQueue", {
  connection: redisMessagingClientConnection,
});

export default moderationMetricsQueue;
