import EligibilityGateActionLog from "../../models/eligibility-gate-action-log.model.js";

import type { QueueQuestionGatewayAuditInput } from "./question-gateway-audit.shared.js";

const processQuestionGatewayAuditJob = async (
  jobData: QueueQuestionGatewayAuditInput,
) => {
  await EligibilityGateActionLog.updateOne(
    { decisionId: jobData.decisionId },
    { $setOnInsert: jobData },
    { upsert: true },
  );
};

export default processQuestionGatewayAuditJob;
