import { Queue } from "bullmq";

import { redisMessagingClientConnection } from "../../../infrastructure/redis/redis.config.js";

const aiAnswerPaymentQueue = new Queue("aiAnswerPayment", {
  connection: redisMessagingClientConnection,
});

export default aiAnswerPaymentQueue;
