import { z } from "zod";

const updateAiAnswerSettingsSchema = z
  .object({
    aiAnswerAutoGeneration: z.boolean(),
  })
  .strict();

export { updateAiAnswerSettingsSchema };
