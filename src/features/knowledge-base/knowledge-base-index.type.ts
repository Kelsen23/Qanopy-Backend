import type {
  ChunkingContentBlock,
  StructureAwareChunkDraft,
} from "../../shared/chunking/chunking.type.js";

type KnowledgeBaseIndexJobData = {
  documentId: string;
  revisionId: string;
};

type KnowledgeBaseContentBlock = ChunkingContentBlock;
type KnowledgeBaseChunkDraft = StructureAwareChunkDraft;

export type {
  KnowledgeBaseChunkDraft,
  KnowledgeBaseContentBlock,
  KnowledgeBaseIndexJobData,
};
