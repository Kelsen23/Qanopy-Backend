import { Queue } from "bullmq";

import { redisMessagingClientConnection } from "../../../infrastructure/redis/redis.config.js";

const similarQuestionsSearchQueue = new Queue("similarQuestionSearchQueue", {
  connection: redisMessagingClientConnection,
});

export default similarQuestionsSearchQueue;
