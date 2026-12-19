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

type InternalKnowledgeCodeFragment = {
  blockId: string;
  language?: string;
  startOffset: number;
  endOffset: number;
  fragmentIndex: number;
  fragmentCount: number;
};

type InternalKnowledgePassage = {
  chunkId: string;
  chunkIndex: number;
  text: string;
  headingPath: string[];
  vector?: number[];
  model?: string;
  dimensions?: number;
  codeFragment?: InternalKnowledgeCodeFragment;
  contextChunkIds?: string[];
};

type InternalKnowledgeEvidence = {
  questionId: string;
  questionVersion: number;
  aiAnswerId: string;
  aiAnswerVersion: number;
  chunkId: string;
  chunkIndex: number;
  headingPath: string[];
  contextChunkIds?: string[];
  similarQuestionRank: number;
  similarQuestionScore: number;
  text: string;
  score: number;
  relevanceScore?: number;
};

export type {
  InternalKnowledgeAnswerCandidate,
  InternalKnowledgeAnswerSnapshot,
  InternalKnowledgeCodeFragment,
  InternalKnowledgeEvidence,
  InternalKnowledgePassage,
  InternalKnowledgeQuestionVersion,
  InternalKnowledgeSimilarQuestionEdge,
};
