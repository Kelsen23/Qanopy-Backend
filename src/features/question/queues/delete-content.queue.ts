import { Queue } from "bullmq";

import { redisMessagingClientConnection } from "../../../infrastructure/redis/redis.config.js";

const deleteContentQueue = new Queue("deleteContentQueue", {
  connection: redisMessagingClientConnection,
});

export default deleteContentQueue;
