import { Queue } from "bullmq";

import { redisMessagingClientConnection } from "../../../infrastructure/redis/redis.config.js";

const aiAnswerPlannerQueue = new Queue("aiAnswerPlanner", {
  connection: redisMessagingClientConnection,
});

export default aiAnswerPlannerQueue;
