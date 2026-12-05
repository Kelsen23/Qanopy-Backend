import { z } from "zod";

import { requiredString } from "../../../../infrastructure/config/validations/shared.js";

const authConfigSchema = z.object({
  JWT_SECRET: requiredString("JWT_SECRET"),
});

const googleOAuthConfigSchema = z.object({
  GOOGLE_CLIENT_ID: requiredString("GOOGLE_CLIENT_ID"),
  GOOGLE_CLIENT_SECRET: requiredString("GOOGLE_CLIENT_SECRET"),
});

export { authConfigSchema, googleOAuthConfigSchema };
