import {
  generationPlanMetadataSchema,
  generationPlanSchema,
} from "../../../ai-answer/validations/generation-plan.schema.js";

import { calculateAIAnswerPlanCharge } from "./calculate-credit-charge.service.js";
import hasCreditCapacity from "./has-credit-capacity.service.js";

import { queueAiAnswerRoute } from "../../../question/services/pipeline-router/pipeline-routing.service.js";

import AiAnswerGeneration from "../../../ai-answer/models/ai-answer-generation.model.js";
import AiAnswerGenerationPlan from "../../../ai-answer/models/ai-answer-generation-plan.model.js";
import Question from "../../../question/models/question.model.js";

const reactivateBlockedAiAnswerGenerations = async (userId: string) => {
  const generations = await AiAnswerGeneration.find({
    userId,
    generationReason: "INITIAL_AUTO",
    paymentStatus: "BLOCKED_INSUFFICIENT_TOKENS",
  })
    .select(
      "_id questionId questionVersion aiAnswerVersion generationPlanId reservedAmount",
    )
    .lean();

  for (const generation of generations) {
    const question = await Question.findOne({
      _id: generation.questionId,
      userId,
      currentVersion: generation.questionVersion,
      isActive: true,
      isDeleted: false,
    })
      .select("_id")
      .lean();

    if (!question) continue;

    if (!generation.generationPlanId) continue;

    const plan = await AiAnswerGenerationPlan.findById(
      generation.generationPlanId,
    )
      .select("generationPlan metadata")
      .lean();

    if (!plan) continue;

    const amount =
      generation.reservedAmount ??
      calculateAIAnswerPlanCharge(
        generationPlanSchema.parse(plan.generationPlan),
        generationPlanMetadataSchema.parse(plan.metadata),
      ).amount;

    if (!(await hasCreditCapacity(userId, amount))) continue;

    await queueAiAnswerRoute(String(generation._id), "quota-increased");
  }
};

export default reactivateBlockedAiAnswerGenerations;
