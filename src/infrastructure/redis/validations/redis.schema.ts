import { z } from "zod";

import { requiredString } from "../../config/validations/shared.js";

const redisConfigSchema = z.object({
  REDIS_CACHE_URL: requiredString("REDIS_CACHE_URL"),
  REDIS_MESSAGING_URL: requiredString("REDIS_MESSAGING_URL"),
});

export { redisConfigSchema };
