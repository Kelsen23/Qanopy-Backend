import type { QueueQuestionGatewayAuditInput } from "./questionGatewayAudit.shared.js";

import { makeJobId } from "../../../../shared/makeJobId.util.js";

import questionGatewayAuditQueue from "../../queues/questionGatewayAudit.queue.js";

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
