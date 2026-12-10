import crypto from "crypto";

import type { Prisma } from "../../../../../generated/prisma/client.js";

import type {
  AdminStrikeActionTaken,
  StrikeModerationContext,
  StrikeTargetType,
  TargetContentState,
} from "./shared.js";

import assertAdminModerationTargetReady from "../assert-admin-moderation-target-ready.service.js";
import runSideEffectWithRetry from "../run-side-effect-with-retry.service.js";
import getTargetContentState from "./get-target-content-state.service.js";
import finalizeStrikeReview from "./finalize-strike-review.service.js";
import moderateStrikeIgnore from "./moderate-strike-ignore.service.js";
import moderateStrikeBanPerm from "./moderate-strike-ban-perm.service.js";
import moderateStrikeBanTemp from "./moderate-strike-ban-temp.service.js";
import moderateStrikeWarn from "./moderate-strike-warn.service.js";

import prisma from "../../../../../infrastructure/database/prisma.config.js";

import { clearStrikesCache } from "../../../../../infrastructure/cache/clear-cache.util.js";
import HttpError from "../../../../../infrastructure/http/utils/http-error.util.js";

const adminModerateStrike = async ({
  targetId,
  reviewedBy,
  reviewComment,
  actionTaken,
  title,
  reasons,
  banDurationMs,
  warningDurationMs,
}: {
  targetId: string;
  reviewedBy: string;
  reviewComment?: string;
  actionTaken: AdminStrikeActionTaken;
  title: string;
  reasons: string[];
  banDurationMs?: number;
  warningDurationMs?: number;
}) => {
  const preCheckStrike = await prisma.moderationStrike.findUnique({
    where: { id: targetId },
    select: {
      id: true,
      userId: true,
      targetType: true,
      targetContentId: true,
      targetContentVersion: true,
      aiDecision: true,
      aiConfidence: true,
      aiReasons: true,
      severity: true,
      riskScore: true,
    },
  });

  if (!preCheckStrike) {
    throw new HttpError("Strike not found", 404);
  }

  const preCheckTargetType = preCheckStrike.targetType as StrikeTargetType;
  const preCheckTargetContentState = await getTargetContentState(
    preCheckTargetType,
    preCheckStrike.targetContentId,
    preCheckStrike.userId,
  );

  if (
    preCheckTargetContentState.exists &&
    !preCheckTargetContentState.ownerMatches
  ) {
    throw new HttpError("Strike target content owner mismatch", 409);
  }

  await assertAdminModerationTargetReady({
    targetType: preCheckTargetType,
    targetId: preCheckStrike.targetContentId,
    targetContentVersion: preCheckStrike.targetContentVersion,
  });

  const reviewedAt = new Date();
  const claimToken = crypto.randomUUID();

  const transactionResult = await prisma.$transaction(
    async (tx: Prisma.TransactionClient) => {
      const foundStrike = await tx.moderationStrike.findUnique({
        where: { id: targetId },
      });

      if (!foundStrike) {
        throw new HttpError("Strike not found", 404);
      }

      if (foundStrike.actionTaken !== "PENDING") {
        throw new HttpError("Strike already reviewed", 409);
      }

      const claimedStrike = await tx.moderationStrike.updateMany({
        where: {
          id: foundStrike.id,
          actionTaken: "PENDING",
          OR: [{ reviewedBy: null }, { claimExpiresAt: { lte: reviewedAt } }],
        },
        data: {
          reviewedBy,
          reviewedAt,
          reviewComment: reviewComment ?? null,
          claimedAt: reviewedAt,
          claimExpiresAt: new Date(reviewedAt.getTime() + 24 * 60 * 60 * 1000),
          claimToken,
        },
      });

      if (claimedStrike.count === 0) {
        throw new HttpError("Strike already reviewed", 409);
      }

      const targetUser = await tx.user.findUnique({
        where: { id: foundStrike.userId },
        select: { id: true },
      });

      const isTargetUserPresent = Boolean(targetUser);

      if (targetUser?.id === reviewedBy) {
        throw new HttpError("Self-moderation not allowed", 403);
      }

      return {
        foundStrike,
        targetUserExists: isTargetUserPresent,
      };
    },
  );

  const { foundStrike, targetUserExists } = transactionResult;
  const targetType = foundStrike.targetType as StrikeTargetType;
  const targetContentState = (await getTargetContentState(
    targetType,
    foundStrike.targetContentId,
    foundStrike.userId,
  )) as TargetContentState;

  const decisionId = crypto.randomUUID();
  const context: StrikeModerationContext = {
    strikeId: foundStrike.id,
    targetUserId: foundStrike.userId,
    targetContentId: foundStrike.targetContentId,
    targetType,
    targetContentVersion: foundStrike.targetContentVersion ?? null,
    reviewedBy,
    reviewComment,
    actionTaken,
    title,
    reasons,
    decisionId,
    claimToken,
    targetUserExists,
    originalAiDecision: foundStrike.aiDecision ?? null,
    originalAiConfidence: foundStrike.aiConfidence ?? null,
    originalAiReasons: foundStrike.aiReasons ?? [],
    severity: foundStrike.severity ?? null,
    riskScore: foundStrike.riskScore ?? null,
  };

  try {
    const isRemovingContent =
      (actionTaken === "BAN_PERM" || actionTaken === "BAN_TEMP") &&
      targetContentState.canRemove;

    switch (actionTaken) {
      case "BAN_TEMP":
        await moderateStrikeBanTemp(
          title,
          reasons,
          banDurationMs as number,
          context,
          targetContentState,
        );
        break;

      case "BAN_PERM":
        await moderateStrikeBanPerm(
          title,
          reasons,
          context,
          targetContentState,
        );
        break;

      case "WARN":
        await moderateStrikeWarn(
          title,
          reasons,
          warningDurationMs as number,
          context,
          targetContentState,
        );
        break;

      case "IGNORE":
        await moderateStrikeIgnore(title, reasons, context, targetContentState);
        break;
    }

    await finalizeStrikeReview({
      strikeMongoId: foundStrike.id,
      reviewedBy,
      claimToken,
      actionTaken,
      isRemovingContent,
    });

    await runSideEffectWithRetry(
      "clearStrikesCache",
      async () => {
        await clearStrikesCache();
      },
      {
        decisionId,
        strikeId: foundStrike.id,
        actionTaken,
        targetUserId: foundStrike.userId,
      },
    );
  } catch (error) {
    await prisma.moderationStrike.updateMany({
      where: {
        id: foundStrike.id,
        reviewedBy,
        claimToken,
      },
      data: {
        reviewedBy: null,
        reviewedAt: null,
        reviewComment: null,
        claimedAt: null,
        claimExpiresAt: null,
        claimToken: null,
      },
    });

    await runSideEffectWithRetry(
      "clearStrikesCache",
      async () => {
        await clearStrikesCache();
      },
      {
        decisionId,
        strikeId: foundStrike.id,
        actionTaken,
        targetUserId: foundStrike.userId,
      },
    );

    throw error;
  }
};

export default adminModerateStrike;
