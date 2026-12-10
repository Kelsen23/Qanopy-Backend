import { z } from "zod";

import { requiredString } from "../../config/validations/shared.js";

const prismaConfigSchema = z.object({
  DATABASE_URL: requiredString("DATABASE_URL"),
  DIRECT_URL: requiredString("DIRECT_URL"),
});

export { prismaConfigSchema };
