type KnowledgeBaseIndexJobData = {
  documentId: string;
  revisionId: string;
};

type KnowledgeBaseContentBlock = {
  type: "PROSE" | "CODE" | "TABLE" | "WARNING" | "LIST" | "OTHER";
  text: string;
  headingPath?: string[];
};

type KnowledgeBaseChunkDraft = {
  chunkIndex: number;
  chunkHash: string;
  text: string;
  embeddingInput: string;
  headingPath: string[];
  contentType: KnowledgeBaseContentBlock["type"];
  chunkerVersion: string;
};

export type {
  KnowledgeBaseChunkDraft,
  KnowledgeBaseContentBlock,
  KnowledgeBaseIndexJobData,
};
