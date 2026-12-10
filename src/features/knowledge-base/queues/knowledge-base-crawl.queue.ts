import { Queue } from "bullmq";

import { redisMessagingClientConnection } from "../../../infrastructure/redis/redis.config.js";

const knowledgeBaseCrawlQueue = new Queue("knowledgeBaseCrawlQueue", {
  connection: redisMessagingClientConnection,
});

export default knowledgeBaseCrawlQueue;
