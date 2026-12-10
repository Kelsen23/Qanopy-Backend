import { Queue } from "bullmq";

import { redisMessagingClientConnection } from "../../../infrastructure/redis/redis.config.js";

const questionSecurityVerifierQueue = new Queue(
  "questionSecurityVerifierQueue",
  {
    connection: redisMessagingClientConnection,
  },
);

export default questionSecurityVerifierQueue;
