type InternalKnowledgeQuestionVersion = {
  questionId: string;
  questionVersion: number;
};

type InternalKnowledgeSimilarQuestionEdge = InternalKnowledgeQuestionVersion & {
  rank: number;
  score: number;
};

type InternalKnowledgeAnswerSnapshot = InternalKnowledgeQuestionVersion & {
  id: string;
  aiAnswerVersion: number;
  body: string;
  metadata?: Record<string, unknown>;
};

type InternalKnowledgeAnswerCandidate = {
  question: InternalKnowledgeQuestionVersion & {
    similarQuestionRank: number;
    similarQuestionScore: number;
  };
  answer: InternalKnowledgeAnswerSnapshot;
};

export type {
  InternalKnowledgeAnswerCandidate,
  InternalKnowledgeAnswerSnapshot,
  InternalKnowledgeQuestionVersion,
  InternalKnowledgeSimilarQuestionEdge,
};
