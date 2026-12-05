import { z } from "zod";

import { requiredString } from "../../../../infrastructure/config/validations/shared.js";

const emailIdentityConfigSchema = z.object({
  QANOPY_EMAIL: requiredString("QANOPY_EMAIL"),
  SUPPORT_EMAIL: requiredString("SUPPORT_EMAIL"),
});

export { emailIdentityConfigSchema };
