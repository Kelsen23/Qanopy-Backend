import { Queue } from "bullmq";

import { redisMessagingClientConnection } from "../../../infrastructure/redis/redis.config.js";

const emailQueue = new Queue("emailQueue", {
  connection: redisMessagingClientConnection,
});

export default emailQueue;
