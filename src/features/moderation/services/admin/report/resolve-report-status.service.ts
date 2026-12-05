import routeNotification from "../../../../notification/services/route-notification.service.js";
import runSideEffectWithRetry from "../run-side-effect-with-retry.service.js";
import assertReportClaimIsCurrent from "./assert-report-claim-is-current.service.js";
import type { AdminReportActionTaken } from "../shared.js";
import type { ReportStatusUpdateInput } from "./shared.js";

import HttpError from "../../../../../infrastructure/http/utils/http-error.util.js";
import { makeJobId } from "../../../../../shared/make-job-id.util.js";

import Report from "../../../models/report.model.js";

import moderationAuditQueue from "../../../queues/moderation-audit.queue.js";

const resolveReportStatus = async (
  status: "RESOLVED" | "DISMISSED",
  actionTaken: AdminReportActionTaken,
  meta: Record<string, unknown>,
  {
    reportMongoId,
    reviewedBy,
    decisionId,
    reportId,
    reportContentId,
    targetType,
    reporterUserId,
    shouldRemoveContent,
    claimToken,
  }: ReportStatusUpdateInput,
) => {
  await assertReportClaimIsCurrent({
    reportMongoId,
    reviewedBy,
    claimToken,
  });

  const updatedReport = await Report.findOneAndUpdate(
    {
      _id: reportMongoId,
      status: "PENDING",
      reviewedBy,
      claimToken,
      claimExpiresAt: { $gt: new Date() },
    },
    {
      status,
      actionTaken,
      isRemovingContent: shouldRemoveContent,
    },
    { returnDocument: "after" },
  );

  if (!updatedReport) {
    throw new HttpError("Report already resolved", 409);
  }

  await runSideEffectWithRetry(
    "moderationAuditQueue:add:UPDATE_REPORT_STATUS",
    async () => {
      await moderationAuditQueue.add(
        "UPDATE_REPORT_STATUS",
        {
          decisionId,
          targetType: "REPORT",
          targetId: updatedReport.id,
          targetUserId: updatedReport.targetUserId,
          actorType: "ADMIN_MODERATION",
          adminId: reviewedBy,
          actionTaken,
          meta,
        },
        {
          removeOnComplete: true,
          removeOnFail: false,
          jobId: makeJobId("moderationAudit", decisionId, "updateReportStatus"),
        },
      );
    },
    { reportMongoId, reviewedBy, claimToken, decisionId, reportId },
  );

  await runSideEffectWithRetry(
    "queueNotification:REPORT_UPDATE",
    async () => {
      await routeNotification({
        recipientId: reporterUserId,
        event: "REPORT_UPDATE",
        target: {
          entityType: "REPORT",
          entityId: reportId,
        },
        meta: {
          reportId,
          status,
          actionTaken,
          isRemovingContent: updatedReport.isRemovingContent,
          targetContentId: reportContentId,
          targetContentType: targetType,
        },
      });
    },
    { reportMongoId, reviewedBy, claimToken, decisionId, reportId },
  );
};

export default resolveReportStatus;
