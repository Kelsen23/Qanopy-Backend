import { Queue } from "bullmq";

import { redisMessagingClientConnection } from "../../../infrastructure/redis/redis.config.js";

const contentFinalizeQueue = new Queue("contentFinalizeQueue", {
  connection: redisMessagingClientConnection,
});

export default contentFinalizeQueue;
