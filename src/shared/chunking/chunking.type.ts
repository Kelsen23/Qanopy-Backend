type ChunkingContentType =
  | "PROSE"
  | "CODE"
  | "TABLE"
  | "WARNING"
  | "LIST"
  | "OTHER";

type ChunkingContentBlock = {
  type: ChunkingContentType;
  text: string;
  headingPath?: string[];
  blockId?: string;
  language?: string;
};

type CodeFragmentMetadata = {
  blockId: string;
  language?: string;
  startOffset: number;
  endOffset: number;
  fragmentIndex: number;
  fragmentCount: number;
};

type StructureAwareChunkingSettings = {
  chunkTargetTokens: number;
  chunkOverlapTokens: number;
};

type StructureAwareChunkDraft = {
  chunkIndex: number;
  chunkHash: string;
  text: string;
  embeddingInput: string;
  headingPath: string[];
  contentType: ChunkingContentType;
  chunkerVersion: string;
  codeFragment?: CodeFragmentMetadata;
};

export type {
  ChunkingContentBlock,
  ChunkingContentType,
  CodeFragmentMetadata,
  StructureAwareChunkDraft,
  StructureAwareChunkingSettings,
};
