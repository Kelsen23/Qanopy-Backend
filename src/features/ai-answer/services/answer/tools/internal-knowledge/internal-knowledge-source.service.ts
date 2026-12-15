import type {
  InternalKnowledgeAnswerCandidate,
  InternalKnowledgeAnswerSnapshot,
  InternalKnowledgeQuestionVersion,
  InternalKnowledgeSimilarQuestionEdge,
} from "./internal-knowledge.types.js";

import {
  aiAnswerSimilarQuestionResultLimit,
  aiAnswerSimilarQuestionScoreThreshold,
} from "../../../../../question/services/similar-questions/similar-questions.shared.js";
import {
  loadEligibleCurrentCandidateVersions,
  loadReadySimilarQuestionEdges,
} from "./mongo-candidate-source.service.js";
import { loadLatestPublishedAiAnswers } from "./mongo-ai-answer-source.service.js";

const makeQuestionVersionIdentity = ({
  questionId,
  questionVersion,
}: InternalKnowledgeQuestionVersion) =>
  `${questionId.toLowerCase()}:${questionVersion}`;

type InternalKnowledgeSourceInput = {
  sourceQuestionId: string;
  sourceQuestionVersion: number;
  retrievalVersion: string;
};

type InternalKnowledgeSourceDependencies = {
  loadReadySimilarQuestionEdges: (
    input: InternalKnowledgeSourceInput,
  ) => Promise<InternalKnowledgeSimilarQuestionEdge[] | null>;
  loadEligibleCurrentCandidateVersions: (
    references: InternalKnowledgeQuestionVersion[],
    excludedQuestionId: string,
  ) => Promise<InternalKnowledgeQuestionVersion[]>;
  loadLatestPublishedAiAnswers: (
    candidates: InternalKnowledgeQuestionVersion[],
  ) => Promise<InternalKnowledgeAnswerSnapshot[]>;
};

const defaultDependencies: InternalKnowledgeSourceDependencies = {
  loadReadySimilarQuestionEdges,
  loadEligibleCurrentCandidateVersions,
  loadLatestPublishedAiAnswers,
};

const loadInternalKnowledgeAnswerCandidates = async (
  {
    sourceQuestionId,
    sourceQuestionVersion,
    retrievalVersion,
  }: InternalKnowledgeSourceInput,
  dependencies: InternalKnowledgeSourceDependencies = defaultDependencies,
): Promise<{
  status: "READY" | "SIMILAR_QUESTIONS_UNAVAILABLE";
  candidates: InternalKnowledgeAnswerCandidate[];
}> => {
  const edges = await dependencies.loadReadySimilarQuestionEdges({
    sourceQuestionId,
    sourceQuestionVersion,
    retrievalVersion,
  });

  if (!edges) {
    return { status: "SIMILAR_QUESTIONS_UNAVAILABLE", candidates: [] };
  }

  const usableEdges = edges
    .filter(
      (edge) =>
        edge.questionId.toLowerCase() !== sourceQuestionId.toLowerCase() &&
        Number.isFinite(edge.score) &&
        edge.score >= aiAnswerSimilarQuestionScoreThreshold,
    )
    .sort((left, right) => left.rank - right.rank)
    .slice(0, aiAnswerSimilarQuestionResultLimit);
  const eligibleVersions =
    await dependencies.loadEligibleCurrentCandidateVersions(
      usableEdges.map(({ questionId, questionVersion }) => ({
        questionId,
        questionVersion,
      })),
      sourceQuestionId,
    );
  const eligibleIdentities = new Set(
    eligibleVersions.map(makeQuestionVersionIdentity),
  );
  const currentEdges = usableEdges.filter(({ questionId, questionVersion }) =>
    eligibleIdentities.has(
      makeQuestionVersionIdentity({ questionId, questionVersion }),
    ),
  );
  const currentCandidates = currentEdges.map(
    ({ questionId, questionVersion }) => ({ questionId, questionVersion }),
  );
  const answers =
    await dependencies.loadLatestPublishedAiAnswers(currentCandidates);
  const answerByIdentity = new Map(
    answers.map((answer) => [makeQuestionVersionIdentity(answer), answer]),
  );
  const candidates = currentEdges.flatMap((edge) => {
    const answer = answerByIdentity.get(makeQuestionVersionIdentity(edge));

    return answer
      ? [
          {
            question: {
              questionId: edge.questionId,
              questionVersion: edge.questionVersion,
              similarQuestionRank: edge.rank,
              similarQuestionScore: edge.score,
            },
            answer,
          },
        ]
      : [];
  });

  return { status: "READY", candidates };
};

export { loadInternalKnowledgeAnswerCandidates };
export type {
  InternalKnowledgeSourceDependencies,
  InternalKnowledgeSourceInput,
};
