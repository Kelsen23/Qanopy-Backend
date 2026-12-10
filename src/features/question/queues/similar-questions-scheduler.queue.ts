import { Queue } from "bullmq";

import { redisMessagingClientConnection } from "../../../infrastructure/redis/redis.config.js";

const similarQuestionsSchedulerQueue = new Queue(
  "similarQuestionsSchedulerQueue",
  { connection: redisMessagingClientConnection },
);

export default similarQuestionsSchedulerQueue;
