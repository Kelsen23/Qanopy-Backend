import type { Prisma } from "../../../../../generated/prisma/client.js";

import type { ReportModerationContext } from "./shared.js";
import applyUserBan from "../../apply-user-ban.service.js";
import sendBanNoticeEmail from "../../send-ban-notice-email.service.js";
import runSideEffectWithRetry from "../run-side-effect-with-retry.service.js";

import prisma from "../../../../../infrastructure/database/prisma.config.js";

import clearUserCache from "../../../../user/utils/clear-user-cache.util.js";
import { makeJobId } from "../../../../../shared/make-job-id.util.js";
import publishSocketDisconnect from "../../../../../infrastructure/realtime/utils/publish-socket-disconnect.util.js";

import moderationMetricsQueue from "../../../queues/moderation-metrics.queue.js";

const moderateReportBanPerm = async (
  title: string,
  reasons: string[] | undefined,
  context: ReportModerationContext,
  helpers: {
    updateReportStatus: (
      status: "RESOLVED" | "DISMISSED",
      actionTaken: "BAN_TEMP" | "BAN_PERM" | "WARN" | "IGNORE",
      meta: Record<string, unknown>,
    ) => Promise<void>;
    applyContentModerationStatus: () => Promise<void>;
    queueDeleteContentIfNeeded: (
      meta: Record<string, unknown>,
    ) => Promise<void>;
  },
) => {
  if (context.targetUserExists) {
    await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      await applyUserBan(tx, {
        userId: context.reportTargetUserId,
        banType: "PERM",
        title,
        reasons,
        bannedBy: "ADMIN_MODERATION",
      });
    });

    await runSideEffectWithRetry(
      "clearUserCache",
      async () => {
        await clearUserCache(context.reportTargetUserId);
      },
      {
        reportId: context.reportId,
        reportMongoId: context.reportMongoId,
        reviewedBy: context.reviewedBy,
        claimToken: context.claimToken,
        decisionId: context.decisionId,
        targetUserId: context.reportTargetUserId,
        actionTaken: "BAN_PERM",
      },
    );
  }

  const meta = {
    reportId: context.reportId,
    targetContentId: context.reportContentId,
    targetContentType: context.targetType,
    action: "BAN_PERM",
    title,
    reasons,
  };

  await helpers.applyContentModerationStatus();
  await helpers.queueDeleteContentIfNeeded(meta);

  await helpers.updateReportStatus("RESOLVED", "BAN_PERM", meta);

  await runSideEffectWithRetry(
    "moderationMetricsQueue:add",
    async () => {
      await moderationMetricsQueue.add(
        "BAN_PERM",
        {
          userId: context.reportTargetUserId,
          reviewedBy: "ADMIN_MODERATION",
        },
        {
          removeOnComplete: true,
          removeOnFail: false,
          jobId: makeJobId("moderationMetrics", context.decisionId, "BAN_PERM"),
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

  if (context.targetUserExists) {
    await runSideEffectWithRetry(
      "redisPub:socket:disconnect",
      async () => {
        await publishSocketDisconnect(context.reportTargetUserId);
      },
      {
        reportId: context.reportId,
        reportMongoId: context.reportMongoId,
        reviewedBy: context.reviewedBy,
        claimToken: context.claimToken,
        decisionId: context.decisionId,
      },
    );
  }

  await sendBanNoticeEmail({
    userId: context.reportTargetUserId,
    decisionId: context.decisionId,
    actionTaken: "BAN_PERM",
    reasons,
  });
};

export default moderateReportBanPerm;
