import { Queue } from "bullmq";

import { redisMessagingClientConnection } from "../../../infrastructure/redis/redis.config.js";

const similarQuestionSearchQueue = new Queue("similarQuestionSearchQueue", {
  connection: redisMessagingClientConnection,
});

export default similarQuestionSearchQueue;
