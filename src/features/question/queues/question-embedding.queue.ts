import { Queue } from "bullmq";

import { redisMessagingClientConnection } from "../../../infrastructure/redis/redis.config.js";

const questionEmbeddingQueue = new Queue("questionEmbeddingQueue", {
  connection: redisMessagingClientConnection,
});

export default questionEmbeddingQueue;
