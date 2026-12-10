import routeNotification from "../../../../notification/services/route-notification.service.js";
import removeModeratedContent from "../../remove-moderated-content.service.js";
import runSideEffectWithRetry from "../run-side-effect-with-retry.service.js";
import assertReportClaimIsCurrent from "./assert-report-claim-is-current.service.js";
import type { ReportContentModerationInput } from "./shared.js";

import { makeJobId } from "../../../../../shared/make-job-id.util.js";

import moderationAuditQueue from "../../../queues/moderation-audit.queue.js";

const queueReportContentRemoval = async (
  meta: Record<string, unknown>,
  {
    reportMongoId,
    reportId,
    reportTargetUserId,
    reportContentId,
    reportContentVersion,
    targetType,
    reviewedBy,
    claimToken,
    decisionId,
    actionTaken,
  }: ReportContentModerationInput,
) => {
  await assertReportClaimIsCurrent({
    reportMongoId,
    reviewedBy,
    claimToken,
  });

  const contentRemovalResult = await runSideEffectWithRetry(
    "removeModeratedContent",
    async () => {
      return removeModeratedContent(
        targetType,
        reportContentId,
        targetType === "QUESTION"
          ? (reportContentVersion ?? undefined)
          : undefined,
      );
    },
    { reportMongoId, reviewedBy, claimToken, decisionId, reportId },
  );

  if (!contentRemovalResult.success || !contentRemovalResult.result?.removed) {
    return;
  }

  await runSideEffectWithRetry(
    "moderationAuditQueue:add:REMOVE_CONTENT",
    async () => {
      await moderationAuditQueue.add(
        "REMOVE_CONTENT",
        {
          decisionId,
          targetType: "CONTENT",
          targetId: reportContentId,
          targetUserId: reportTargetUserId,
          actorType: "ADMIN_MODERATION",
          adminId: reviewedBy,
          actionTaken: "REMOVE",
          meta,
        },
        {
          removeOnComplete: true,
          removeOnFail: false,
          jobId: makeJobId("moderationAudit", decisionId, "removeContent"),
        },
      );
    },
    { reportMongoId, reviewedBy, claimToken, decisionId, reportId },
  );

  await runSideEffectWithRetry(
    "queueNotification:REMOVE_CONTENT",
    async () => {
      await routeNotification({
        recipientId: reportTargetUserId,
        event: "REMOVE_CONTENT",
        target: {
          entityType: targetType,
          entityId: reportContentId,
        },
        meta: {
          reportId,
          targetType,
          actionTaken,
        },
      });
    },
    { reportMongoId, reviewedBy, claimToken, decisionId, reportId },
  );
};

export default queueReportContentRemoval;
