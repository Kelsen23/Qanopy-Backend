import verifyQuestionSecurity from "../ai/security-verifier.service.js";
import { queueAiSuggestionUnlockedNotification } from "../../../ai-answer/services/notifications/unlock-notification.service.js";
import { queueContentPipelineRoute } from "../pipeline-router/pipeline-routing.service.js";
import {
  findOneAndUpdateQuestionProcessingState,
  updateQuestionProcessingState,
} from "../processing-state/question-processing-state.service.js";
import queueQuestionGatewayAudit from "../question-eligibility-gate/queue-question-gateway-audit.service.js";
import {
  buildFailClosedSecurityVerifierResult,
  buildSecurityVerifierMetadata,
  questionGatewayAuditDecisionBySecurityDecision,
  securityVerifierStatusByDecision,
  type ProcessSecurityVerifierJobData,
} from "../security-verifier/security-verifier.shared.js";
import routeNotification from "../../../notification/services/route-notification.service.js";

import { getRedisCacheClient } from "../../../../infrastructure/redis/redis.config.js";

import { makeJobId } from "../../../../shared/make-job-id.util.js";
import { clearQuestionDiscoveryCache } from "../../../../infrastructure/cache/clear-cache.util.js";

import QuestionVersion from "../../models/question-version.model.js";
import Question from "../../models/question.model.js";
import QuestionProcessingState from "../../models/question-processing-state.model.js";

const resetSecurityVerifierProcessing = async (
  questionId: string,
  version: number,
) => {
  await updateQuestionProcessingState({
    questionId,
    questionVersion: version,
    match: {
      securityVerifierStatus: "PROCESSING",
    },
    set: {
      securityVerifierStatus: "PENDING",
      securityVerifierUpdatedAt: null,
      securityVerifierSourceVersion: version,
    },
  });
};

const queueSecurityVerifierSideEffects = async ({
  questionId,
  version,
  userId,
  securityVerifierStatus,
}: {
  questionId: string;
  version: number;
  userId: string;
  securityVerifierStatus: "ALLOWED" | "ALLOWED_WITH_CONSTRAINTS" | "REJECTED";
}) => {
  await getRedisCacheClient().del(`question:${questionId}`);
  await clearQuestionDiscoveryCache();

  await queueContentPipelineRoute({
    contentType: "QUESTION",
    contentId: questionId,
    version,
  });

  if (securityVerifierStatus === "REJECTED") {
    await routeNotification({
      recipientId: userId,
      event: "QUESTION_ELIGIBILITY_UPDATE",
      target: {
        entityType: "QUESTION",
        entityId: questionId,
        questionVersion: version,
      },
      meta: {
        questionId,
        questionVersion: version,
        securityVerifierStatus,
      },
    });

    return;
  }

  await queueAiSuggestionUnlockedNotification({
    questionId,
    version,
    userId,
  });
};

const resumeSecurityVerifierSideEffects = async ({
  questionId,
  version,
}: ProcessSecurityVerifierJobData) => {
  const [question, processingState] = await Promise.all([
    Question.findOne({
      _id: questionId,
      currentVersion: version,
      isActive: true,
      isDeleted: false,
    })
      .select("userId")
      .lean<{ userId: string }>(),
    QuestionProcessingState.findOne({
      questionId,
      questionVersion: version,
    })
      .select(
        "questionEligibilityStatus securityVerifierSourceVersion securityVerifierStatus",
      )
      .lean<{
        questionEligibilityStatus: string;
        securityVerifierSourceVersion: number;
        securityVerifierStatus:
          | "ALLOWED"
          | "ALLOWED_WITH_CONSTRAINTS"
          | "REJECTED";
      }>(),
  ]);

  if (!question) return;
  if (!processingState) throw new Error("Question processing state missing");
  if (
    processingState.questionEligibilityStatus !== "ALLOWED" ||
    processingState.securityVerifierSourceVersion !== version ||
    !["ALLOWED", "ALLOWED_WITH_CONSTRAINTS", "REJECTED"].includes(
      processingState.securityVerifierStatus,
    )
  ) {
    return;
  }

  await queueSecurityVerifierSideEffects({
    questionId,
    version,
    userId: String(question.userId),
    securityVerifierStatus: processingState.securityVerifierStatus,
  });
};

const processQuestionSecurityVerifierJob = async ({
  questionId,
  version,
}: ProcessSecurityVerifierJobData) => {
  const lockedState = await findOneAndUpdateQuestionProcessingState({
    questionId,
    questionVersion: version,
    match: {
      questionEligibilityStatus: "ALLOWED",
      securityVerifierStatus: "PENDING",
    },
    set: { securityVerifierStatus: "PROCESSING" },
  });

  if (!lockedState) {
    await resumeSecurityVerifierSideEffects({ questionId, version });
    return;
  }

  let isStatusUpdated = false;
  let isAuditQueued = false;
  try {
    const [question, questionVersion] = await Promise.all([
      Question.findOne({
        _id: questionId,
        currentVersion: version,
        isActive: true,
        isDeleted: false,
      })
        .select("userId")
        .lean<{ userId: string }>(),
      QuestionVersion.findOne({
        questionId,
        version,
        isActive: true,
        moderationStatus: { $in: ["APPROVED", "FLAGGED"] },
      })
        .select("title body tags")
        .lean<{
          title: string;
          body: string;
          tags: string[];
        }>(),
    ]);

    if (!question || !questionVersion) {
      await resetSecurityVerifierProcessing(questionId, version);
      return;
    }

    let shouldFailClosedSynthetically = false;
    const securityResult = await verifyQuestionSecurity({
      title: String(questionVersion.title ?? ""),
      body: String(questionVersion.body ?? ""),
      tags: Array.isArray(questionVersion.tags) ? questionVersion.tags : [],
    }).catch((error) => {
      shouldFailClosedSynthetically = true;
      return buildFailClosedSecurityVerifierResult(error);
    });

    const nextSecurityVerifierStatus =
      securityVerifierStatusByDecision[securityResult.finalSecurityDecision];
    const auditDecisionId = makeJobId(
      "securityVerifierDecision",
      questionId,
      version,
    );
    const updatedAt = new Date();
    const updateResult = await updateQuestionProcessingState({
      questionId,
      questionVersion: version,
      match: {
        questionEligibilityStatus: "ALLOWED",
        securityVerifierStatus: "PROCESSING",
      },
      set: {
        securityVerifierStatus: nextSecurityVerifierStatus,
        securityVerifierUpdatedAt: updatedAt,
        securityVerifierSourceVersion: version,
      },
    });

    if (updateResult.modifiedCount === 0) return;
    isStatusUpdated = true;

    await queueQuestionGatewayAudit({
      decisionId: auditDecisionId,
      questionId,
      version,
      userId: String(question.userId),
      stage: "QUESTION_SECURITY_VERIFIER",
      decision:
        questionGatewayAuditDecisionBySecurityDecision[
          securityResult.finalSecurityDecision
        ],
      questionEligibilityStatus: "ALLOWED",
      securityVerifierStatus: nextSecurityVerifierStatus,
      eligibleForDownstreamProcessing:
        securityResult.downstreamPolicy.eligibleForDownstreamProcessing,
      userFacingReason: securityResult.userFacingReason,
      internalReason: securityResult.internalReason,
      metadata: buildSecurityVerifierMetadata(
        securityResult,
        shouldFailClosedSynthetically,
      ),
    });
    isAuditQueued = true;

    await queueSecurityVerifierSideEffects({
      questionId,
      version,
      userId: String(question.userId),
      securityVerifierStatus: nextSecurityVerifierStatus,
    });
  } catch (error) {
    if (!isStatusUpdated || !isAuditQueued) {
      await resetSecurityVerifierProcessing(questionId, version);
    }

    throw error;
  }
};

export default processQuestionSecurityVerifierJob;
