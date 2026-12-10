import { z } from "zod";

import { requiredString } from "../../config/validations/shared.js";

const s3ConfigSchema = z.object({
  BUCKET_NAME: requiredString("BUCKET_NAME"),
  BUCKET_REGION: requiredString("BUCKET_REGION"),
  ACCESS_KEY: requiredString("ACCESS_KEY"),
  SECRET_ACCESS_KEY: requiredString("SECRET_ACCESS_KEY"),
  CLOUDFRONT_DOMAIN: requiredString("CLOUDFRONT_DOMAIN"),
});

export { s3ConfigSchema };
