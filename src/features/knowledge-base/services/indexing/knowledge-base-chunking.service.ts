import type { StructureAwareChunkingSettings } from "../../../../shared/chunking/chunking.type.js";
import { createStructureAwareChunks } from "../../../../shared/chunking/structure-aware-chunking.service.js";
import type { KnowledgeBaseChunkDraft } from "../../knowledge-base-index.type.js";

import knowledgeBaseIndexConfig from "../../config/knowledge-base-index.config.js";

import type { EmbeddingTokenizer } from "../../../../infrastructure/llm-gateway/utils/embedding-tokenizer.util.js";

type KnowledgeBaseChunkingSettings = StructureAwareChunkingSettings;

type ChunkKnowledgeRevisionInput = {
  title: string;
  content: unknown;
  tokenizer: EmbeddingTokenizer;
  settings?: KnowledgeBaseChunkingSettings;
};

const getKnowledgeBaseChunkerVersion = ({
  chunkTargetTokens,
  chunkOverlapTokens,
}: KnowledgeBaseChunkingSettings) =>
  `structure-v4-${chunkTargetTokens}-${chunkOverlapTokens}`;

const createKnowledgeBaseChunks = ({
  title,
  content,
  tokenizer,
  settings = knowledgeBaseIndexConfig,
}: ChunkKnowledgeRevisionInput): KnowledgeBaseChunkDraft[] =>
  createStructureAwareChunks({
    title,
    content,
    tokenizer,
    settings,
    chunkerVersion: getKnowledgeBaseChunkerVersion(settings),
  });

export { createKnowledgeBaseChunks, getKnowledgeBaseChunkerVersion };
export type { KnowledgeBaseChunkingSettings };
