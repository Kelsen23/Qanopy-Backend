import mongoose from "mongoose";

import type {
  InternalKnowledgeAnswerSnapshot,
  InternalKnowledgeQuestionVersion,
} from "./internal-knowledge.types.js";

import AiAnswer from "../../../../models/ai-answer.model.js";

const makeAnswerIdentity = ({
  questionId,
  questionVersion,
}: InternalKnowledgeQuestionVersion) => `${questionId}:${questionVersion}`;

const toMetadataRecord = (metadata: unknown) =>
  metadata !== null && typeof metadata === "object" && !Array.isArray(metadata)
    ? (metadata as Record<string, unknown>)
    : undefined;

const loadLatestPublishedAiAnswers = async (
  candidates: InternalKnowledgeQuestionVersion[],
): Promise<InternalKnowledgeAnswerSnapshot[]> => {
  const validCandidates = candidates.filter(({ questionId }) =>
    mongoose.Types.ObjectId.isValid(questionId),
  );

  if (validCandidates.length === 0) return [];

  const answers = await AiAnswer.find({
    isPublished: true,
    $or: validCandidates.map(({ questionId, questionVersion }) => ({
      questionId: new mongoose.Types.ObjectId(questionId),
      questionVersion,
    })),
  })
    .sort({ aiAnswerVersion: -1 })
    .select("_id questionId questionVersion aiAnswerVersion body meta")
    .lean();
  const latestByCandidate = new Map<string, InternalKnowledgeAnswerSnapshot>();

  for (const answer of answers) {
    const snapshot: InternalKnowledgeAnswerSnapshot = {
      id: String(answer._id),
      questionId: String(answer.questionId),
      questionVersion: answer.questionVersion,
      aiAnswerVersion: answer.aiAnswerVersion,
      body: answer.body,
      ...(toMetadataRecord(answer.meta)
        ? { metadata: toMetadataRecord(answer.meta) }
        : {}),
    };
    const identity = makeAnswerIdentity(snapshot);

    if (!latestByCandidate.has(identity))
      latestByCandidate.set(identity, snapshot);
  }

  return validCandidates.flatMap((candidate) => {
    const answer = latestByCandidate.get(makeAnswerIdentity(candidate));
    return answer ? [answer] : [];
  });
};

export { loadLatestPublishedAiAnswers };
