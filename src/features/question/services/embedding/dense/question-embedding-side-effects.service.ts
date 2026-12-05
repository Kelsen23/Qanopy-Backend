import { queueAiAnswerUnlockedNotification } from "../../../../ai-answer/services/notifications/unlock-notification.service.js";
import { queueContentPipelineRoute } from "../../pipeline-router/pipeline-routing.service.js";

import { getRedisCacheClient } from "../../../../../infrastructure/redis/redis.config.js";

import { clearQuestionDiscoveryCache } from "../../../../../infrastructure/cache/clear-cache.util.js";

const runQuestionEmbeddingReadySideEffects = async ({
  questionId,
  version,
  userId,
}: {
  questionId: string;
  version: number;
  userId: string;
}) => {
  await queueContentPipelineRoute({
    contentType: "QUESTION",
    contentId: questionId,
    version,
  });

  await queueAiAnswerUnlockedNotification({
    questionId,
    version,
    userId,
  });

  await getRedisCacheClient().del(`question:${questionId}`);
  await clearQuestionDiscoveryCache();
};

export default runQuestionEmbeddingReadySideEffects;
