import type { Queue } from "bullmq";

import type {
  ModeratablePipelineRouterJobData,
  PipelineRouterJobData,
} from "./pipeline-router.shared.js";

import ensureJobIsQueued from "../../../../infrastructure/queues/utils/ensure-job-is-queued.util.js";
import { makeJobId } from "../../../../shared/make-job-id.util.js";

import contentModerationQueue from "../../../moderation/queues/content-moderation.queue.js";
import contentPipelineRouter from "../../queues/content-pipeline-router.queue.js";
import questionEmbeddingQueue from "../../queues/question-embedding.queue.js";
import questionEligibilityGateQueue from "../../queues/question-eligibility-gate.queue.js";
import questionSecurityVerifierQueue from "../../queues/question-security-verifier.queue.js";
import similarQuestionsSearchQueue from "../../queues/similar-questions-search.queue.js";

export type QuestionPipelineStep =
  | "ELIGIBILITY_GATE"
  | "QUESTION_SECURITY_VERIFIER"
  | "EMBED"
  | "SIMILAR";

const queueJobIfNeeded = async ({
  queue,
  jobName,
  data,
  jobId,
}: {
  queue: Pick<Queue, "add" | "getJob">;
  jobName: string;
  data: Record<string, unknown>;
  jobId: string;
}) => {
  const isAlreadyQueued = await ensureJobIsQueued({
    queue,
    jobId,
  });

  if (isAlreadyQueued) return;

  return queue.add(jobName, data, {
    jobId,
    removeOnComplete: true,
    removeOnFail: false,
  });
};

const makeContentPipelineRouterJobId = (job: PipelineRouterJobData) =>
  job.contentType === "QUESTION"
    ? makeJobId("contentPipelineRouter", job.contentId, job.version)
    : job.contentType === "AI_ANSWER"
      ? makeJobId(
          "contentPipelineRouter",
          job.contentType,
          job.contentId,
          job.routeKey,
        )
      : makeJobId(
          "contentPipelineRouter",
          job.contentType,
          job.contentId,
          job.moderationRevision,
        );

const queueAiAnswerRoute = (generationId: string, routeKey?: string) =>
  queueContentPipelineRoute({
    contentType: "AI_ANSWER",
    contentId: generationId,
    routeKey,
  });

const queueContentPipelineRoute = async (job: PipelineRouterJobData) =>
  queueJobIfNeeded({
    queue: contentPipelineRouter,
    jobName: job.contentType,
    data:
      job.contentType === "QUESTION"
        ? { contentId: job.contentId, version: job.version }
        : job.contentType === "AI_ANSWER"
          ? { contentId: job.contentId, routeKey: job.routeKey }
          : {
              contentId: job.contentId,
              moderationRevision: job.moderationRevision,
            },
    jobId: makeContentPipelineRouterJobId(job),
  });

const queueContentModerationRoute = async (
  job: ModeratablePipelineRouterJobData,
) =>
  queueJobIfNeeded({
    queue: contentModerationQueue,
    jobName: job.contentType,
    data:
      job.contentType === "QUESTION"
        ? { contentId: job.contentId, version: job.version }
        : {
            contentId: job.contentId,
            moderationRevision: job.moderationRevision,
          },
    jobId:
      job.contentType === "QUESTION"
        ? makeJobId("contentModeration", job.contentId, job.version)
        : makeJobId(
            "contentModeration",
            job.contentType,
            job.contentId,
            job.moderationRevision,
          ),
  });

const queueQuestionPipelineStep = async ({
  questionId,
  version,
  step,
  refresh = false,
}: {
  questionId: string;
  version: number;
  step: QuestionPipelineStep;
  refresh?: boolean;
}) => {
  if (step === "ELIGIBILITY_GATE") {
    return queueJobIfNeeded({
      queue: questionEligibilityGateQueue,
      jobName: "ELIGIBILITY_GATE",
      data: { questionId, version },
      jobId: makeJobId("questionEligibilityGate", questionId, version),
    });
  }

  if (step === "QUESTION_SECURITY_VERIFIER") {
    return queueJobIfNeeded({
      queue: questionSecurityVerifierQueue,
      jobName: "QUESTION_SECURITY_VERIFIER",
      data: { questionId, version },
      jobId: makeJobId("questionSecurityVerifier", questionId, version),
    });
  }

  if (step === "EMBED") {
    return queueJobIfNeeded({
      queue: questionEmbeddingQueue,
      jobName: "QUESTION_EMBEDDING",
      data: { questionId, version },
      jobId: makeJobId("questionEmbedding", questionId, version),
    });
  }

  return queueJobIfNeeded({
    queue: similarQuestionsSearchQueue,
    jobName: "SIMILAR_QUESTION_SEARCH",
    data: { questionId, version, ...(refresh ? { refresh: true } : {}) },
    jobId: makeJobId("similarQuestionSearch", questionId, version),
  });
};

export {
  queueContentModerationRoute,
  queueContentPipelineRoute,
  queueAiAnswerRoute,
  queueQuestionPipelineStep,
};
