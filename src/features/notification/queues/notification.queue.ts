import { Queue } from "bullmq";

import { redisMessagingClientConnection } from "../../../infrastructure/redis/redis.config.js";

const notificationQueue = new Queue("notificationQueue", {
  connection: redisMessagingClientConnection,
});

export default notificationQueue;
