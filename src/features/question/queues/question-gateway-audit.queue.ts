import { Queue } from "bullmq";

import { redisMessagingClientConnection } from "../../../infrastructure/redis/redis.config.js";

const questionGatewayAuditQueue = new Queue("questionGatewayAuditQueue", {
  connection: redisMessagingClientConnection,
});

export default questionGatewayAuditQueue;
