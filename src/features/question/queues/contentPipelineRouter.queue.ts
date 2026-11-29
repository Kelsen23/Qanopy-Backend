import { Queue } from "bullmq";

import { redisMessagingClientConnection } from "../../../infrastructure/redis/redis.config.js";

const contentPipelineRouter = new Queue("contentPipelineRouter", {
  connection: redisMessagingClientConnection,
});

export default contentPipelineRouter;
