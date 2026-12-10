import type { QueueQuestionGatewayAuditInput } from "./question-gateway-audit.shared.js";

import { makeJobId } from "../../../../shared/make-job-id.util.js";

import questionGatewayAuditQueue from "../../queues/question-gateway-audit.queue.js";

const queueQuestionGatewayAudit = async (
  data: QueueQuestionGatewayAuditInput,
) =>
  questionGatewayAuditQueue.add("QUESTION_ELIGIBILITY_GATE_ACTION_LOG", data, {
    removeOnComplete: true,
    removeOnFail: false,
    jobId: makeJobId(
      "questionGatewayAudit",
      data.questionId,
      data.version,
      data.decisionId,
    ),
  });

export default queueQuestionGatewayAudit;
