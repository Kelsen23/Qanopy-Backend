import adminModerateReportService from "./admin/report/admin-report-moderation.service.js";
import adminModerateStrikeService from "./admin/strike/admin-strike-moderation.service.js";
import {
  addAdminModPoints,
  checkAdminModPointsLimit,
} from "./mod-points.service.js";

type ModerationType = "REPORT" | "STRIKE";
type ModerationActionTaken = "BAN_TEMP" | "BAN_PERM" | "WARN" | "IGNORE";

interface ModerateInput {
  userId: string;
  type: ModerationType;
  targetId: string;
  reviewComment?: string;
  actionTaken: ModerationActionTaken;
  title: string;
  reasons: string[];
  banDurationMs?: number;
  warningDurationMs?: number;
}

const moderate = async ({
  userId,
  type,
  actionTaken,
  ...payload
}: ModerateInput) => {
  await checkAdminModPointsLimit(userId);

  if (type === "REPORT") {
    await adminModerateReportService({
      ...payload,
      actionTaken,
      reviewedBy: userId,
    });
  } else {
    await adminModerateStrikeService({
      ...payload,
      actionTaken,
      reviewedBy: userId,
    });
  }

  await addAdminModPoints(userId, actionTaken);

  return {
    message: `Successfully moderated ${type.toLowerCase()}`,
  };
};

export default moderate;
