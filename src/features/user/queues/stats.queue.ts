import { Queue } from "bullmq";

import { redisMessagingClientConnection } from "../../../infrastructure/redis/redis.config.js";

const statsQueue = new Queue("statsQueue", {
  connection: redisMessagingClientConnection,
});

export default statsQueue;
