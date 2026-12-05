import routeNotification from "../../../../notification/services/route-notification.service.js";
import runSideEffectWithRetry from "../run-side-effect-with-retry.service.js";
import type { ReportModerationContext } from "./shared.js";

import prisma from "../../../../../infrastructure/database/prisma.config.js";

import { makeJobId } from "../../../../../shared/make-job-id.util.js";

import moderationMetricsQueue from "../../../queues/moderation-metrics.queue.js";

const moderateReportWarn = async (
  title: string,
  reasons: string[],
  warningDurationMs: number,
  context: ReportModerationContext,
  helpers: {
    updateReportStatus: Function;
    applyContentModerationStatus: () => Promise<void>;
    queueDeleteContentIfNeeded: Function;
  },
) => {
  const expiresAt = new Date(Date.now() + warningDurationMs);

  if (context.targetUserExists) {
    await prisma.warning.create({
      data: {
        userId: context.reportTargetUserId,
        title,
        reasons,
        warnedBy: "ADMIN_MODERATION",
        expiresAt,
      },
    });
  }

  const meta = {
    reportId: context.reportId,
    targetContentId: context.reportContentId,
    targetContentType: context.targetType,
    title,
    reasons,
    expiresAt,
  };

  await helpers.applyContentModerationStatus();
  await helpers.queueDeleteContentIfNeeded(meta);
  await helpers.updateReportStatus("RESOLVED", "WARN", meta);

  await runSideEffectWithRetry(
    "moderationMetricsQueue:add",
    async () => {
      await moderationMetricsQueue.add(
        "WARN",
        {
          userId: context.reportTargetUserId,
          reviewedBy: "ADMIN_MODERATION",
        },
        {
          removeOnComplete: true,
          removeOnFail: false,
          jobId: makeJobId("moderationMetrics", context.decisionId, "WARN"),
        },
      );
    },
    {
      reportId: context.reportId,
      reportMongoId: context.reportMongoId,
      reviewedBy: context.reviewedBy,
      claimToken: context.claimToken,
      decisionId: context.decisionId,
    },
  );

  await runSideEffectWithRetry(
    "queueNotification:WARN",
    async () => {
      await routeNotification({
        recipientId: context.reportTargetUserId,
        event: "WARN",
        target: {
          entityType: "USER",
          entityId: context.reportTargetUserId,
        },
        meta: {
          title,
          reasons,
          expiresAt,
          reportId: context.reportId,
        },
      });
    },
    {
      reportId: context.reportId,
      reportMongoId: context.reportMongoId,
      reviewedBy: context.reviewedBy,
      claimToken: context.claimToken,
      decisionId: context.decisionId,
    },
  );
};

export default moderateReportWarn;
