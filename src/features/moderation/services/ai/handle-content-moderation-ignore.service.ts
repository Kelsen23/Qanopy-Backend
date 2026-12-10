import type { LoadedModerationContent } from "./load-moderation-content.service.js";
import { type ModeratableContentType } from "./content-moderation.shared.js";
import applyContentModerationDecisionService from "../apply-content-moderation-decision.service.js";
import { queueContentPipelineRoute } from "../../../question/services/pipeline-router/pipeline-routing.service.js";

import { makeJobId } from "../../../../shared/make-job-id.util.js";

import moderationMetricsQueue from "../../queues/moderation-metrics.queue.js";
import moderationAuditQueue from "../../queues/moderation-audit.queue.js";

type HandleContentModerationIgnoreInput = {
  contentId: string;
  contentType: ModeratableContentType;
  versionOrRevision?: number;
  baseMeta: Record<string, unknown>;
  decisionId: string;
  content: LoadedModerationContent["content"];
};

const handleContentModerationIgnore = async ({
  contentId,
  contentType,
  versionOrRevision,
  baseMeta,
  decisionId,
  content,
}: HandleContentModerationIgnoreInput) => {
  const moderationApplyResult = await applyContentModerationDecisionService(
    contentId,
    contentType,
    "APPROVED",
    versionOrRevision,
  );

  if (!moderationApplyResult.applied) {
    return;
  }

  const meta = {
    ...baseMeta,
    action: "IGNORE",
  };

  await moderationAuditQueue.add(
    "MOD_ACTION_LOG",
    {
      decisionId,
      targetType: "USER",
      targetId: content.userId,
      targetUserId: content.userId,
      actorType: "AI_MODERATION",
      actionTaken: "IGNORE",
      meta,
    },
    {
      removeOnComplete: true,
      removeOnFail: false,
      jobId: makeJobId("moderationAudit", decisionId, "IGNORE"),
    },
  );

  if (contentType === "QUESTION")
    await queueContentPipelineRoute({
      contentType: "QUESTION",
      contentId,
      version: versionOrRevision as number,
    });

  await moderationMetricsQueue.add(
    "IGNORE",
    {
      userId: content.userId as string,
      reviewedBy: "AI_MODERATION",
    },
    {
      removeOnComplete: true,
      removeOnFail: false,
      jobId: makeJobId("moderationMetrics", decisionId, "IGNORE"),
    },
  );
};

export default handleContentModerationIgnore;
