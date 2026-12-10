import { Queue } from "bullmq";

import { redisMessagingClientConnection } from "../../../infrastructure/redis/redis.config.js";

const questionVersioningQueue = new Queue("questionVersioningQueue", {
  connection: redisMessagingClientConnection,
});

export default questionVersioningQueue;
