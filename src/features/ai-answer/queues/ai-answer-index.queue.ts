import { Queue } from "bullmq";

import { createAiAnswerIndexJobData } from "../services/indexing/internal-knowledge-index.service.js";

import { redisMessagingClientConnection } from "../../../infrastructure/redis/redis.config.js";

const aiAnswerIndexQueue = new Queue("aiAnswerIndexQueue", {
  connection: redisMessagingClientConnection,
  defaultJobOptions: {
    attempts: 5,
    backoff: { type: "exponential", delay: 1000 },
    removeOnComplete: true,
    removeOnFail: false,
  },
});

const queueAiAnswerIndex = async (aiAnswerId: string) => {
  const jobData = await createAiAnswerIndexJobData(aiAnswerId);
  const identity = `${jobData.contentHash}:${jobData.chunkerVersion}:${jobData.model}:${jobData.representationVersion}`;

  const jobId = `aiAnswerIndex-${aiAnswerId}-${Buffer.from(identity).toString("base64url")}`;
  const existingJob = await aiAnswerIndexQueue.getJob(jobId);

  if (existingJob) {
    if ((await existingJob.getState()) === "failed") {
      await existingJob.retry("failed");
    }

    return existingJob;
  }

  return aiAnswerIndexQueue.add("index", jobData, { jobId });
};

export { aiAnswerIndexQueue, queueAiAnswerIndex };
