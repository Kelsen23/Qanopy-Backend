import {
  authConfigSchema,
  googleOAuthConfigSchema,
} from "../../../features/auth/validations/config/auth-config.schema.js";
import { emailIdentityConfigSchema } from "../../../features/email/validations/config/email-identity.schema.js";
import { nodemailerConfigSchema } from "../../email/validations/nodemailer.schema.js";
import { redisConfigSchema } from "../../redis/validations/redis.schema.js";
import { s3ConfigSchema } from "../../storage/validations/s3.schema.js";
import { serverConfigSchema } from "./server.schema.js";
import { appStageEnvSchema } from "./app-stage.schema.js";
import { braveSearchEnvSchema } from "../../search/brave/validations/brave-search.schema.js";
import { creditEnvSchema } from "../../../features/user/validations/config/credits.schema.js";
import {
  llmGatewayEnvSchema,
  validateLlmGatewayEnvRules,
} from "../../llm-gateway/validations/llm-gateway.schema.js";
import { mongodbEnvSchema } from "../../database/validations/mongodb.schema.js";
import { prismaConfigSchema } from "../../database/validations/prisma.schema.js";

const appEnvSchema = serverConfigSchema
  .merge(appStageEnvSchema)
  .merge(braveSearchEnvSchema)
  .merge(authConfigSchema)
  .merge(googleOAuthConfigSchema)
  .merge(prismaConfigSchema)
  .merge(redisConfigSchema)
  .merge(nodemailerConfigSchema)
  .merge(emailIdentityConfigSchema)
  .merge(s3ConfigSchema)
  .merge(mongodbEnvSchema)
  .merge(creditEnvSchema)
  .merge(llmGatewayEnvSchema)
  .superRefine((env, ctx) => {
    validateLlmGatewayEnvRules(env, ctx);
  });

export { appEnvSchema };
