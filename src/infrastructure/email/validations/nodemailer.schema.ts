import { z } from "zod";

import { requiredString } from "../../config/validations/shared.js";

const nodemailerConfigSchema = z.object({
  SMTP_HOST: requiredString("SMTP_HOST"),
  SENDER_EMAIL: requiredString("SENDER_EMAIL"),
  SENDER_PASS: requiredString("SENDER_PASS"),
});

export { nodemailerConfigSchema };
