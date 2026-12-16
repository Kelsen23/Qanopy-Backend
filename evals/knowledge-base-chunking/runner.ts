import type { KnowledgeBaseChunkingSettings } from "../../src/features/knowledge-base/services/indexing/knowledge-base-chunking.service.js";
import {
  createKnowledgeBaseChunks,
  getKnowledgeBaseChunkerVersion,
} from "../../src/features/knowledge-base/services/indexing/knowledge-base-chunking.service.js";

import type { EmbeddingTokenizer } from "../../src/infrastructure/llm-gateway/utils/embedding-tokenizer.util.js";

import type {
  ChunkingJudgeInput,
  PreparedChunkingJudgeCase,
} from "../shared/chunking-judge/schema.js";
import { getLongestSharedSuffixPrefix } from "../shared/chunking-judge/overlap.js";

import type {
  KnowledgeBaseChunkingEvalCase,
  KnowledgeBaseChunkingEvalCaseSet,
} from "./schema.js";

type KnowledgeBaseChunkingJudgeInput = ChunkingJudgeInput;
type KnowledgeBaseChunkingPreparedCase = PreparedChunkingJudgeCase;

const MIN_SHARED_CHUNK_TEXT_CHARACTERS = 24;

const prepareKnowledgeBaseChunkingCase = (
  evalCase: KnowledgeBaseChunkingEvalCase,
  tokenizer: EmbeddingTokenizer,
  settings: KnowledgeBaseChunkingSettings,
): KnowledgeBaseChunkingJudgeInput => {
  const chunks = createKnowledgeBaseChunks({
    title: evalCase.input.title,
    content: evalCase.input.blocks,
    tokenizer,
    settings,
  });
  const getSharedTextWithPrevious = (chunkIndex: number) => {
    if (chunkIndex === 0) return null;

    const previousText = chunks[chunkIndex - 1].text;
    const currentText = chunks[chunkIndex].text;
    const sharedText = getLongestSharedSuffixPrefix(previousText, currentText);

    if (sharedText.length < MIN_SHARED_CHUNK_TEXT_CHARACTERS) return null;

    if (
      !previousText.endsWith(sharedText) ||
      !currentText.startsWith(sharedText)
    ) {
      throw new Error(
        "Chunk overlap metadata did not match adjacent chunk text",
      );
    }

    return sharedText;
  };

  return {
    sourceDocument: evalCase.input,
    chunks: chunks.map((chunk) => ({
      chunkIndex: chunk.chunkIndex,
      text: chunk.text,
      embeddingInput: chunk.embeddingInput,
      prefix: chunk.embeddingInput.slice(
        0,
        chunk.embeddingInput.length - chunk.text.length,
      ),
      headingPath: chunk.headingPath,
      contentType: chunk.contentType,
      sharedTextWithPrevious: getSharedTextWithPrevious(chunk.chunkIndex),
      codeFragment: chunk.codeFragment,
    })),
  };
};

const prepareKnowledgeBaseChunkingDataset = ({
  cases,
  tokenizer,
  settings,
}: {
  cases: KnowledgeBaseChunkingEvalCaseSet;
  tokenizer: EmbeddingTokenizer;
  settings: KnowledgeBaseChunkingSettings;
}) => ({
  chunkerVersion: getKnowledgeBaseChunkerVersion(settings),
  cases: cases.map((evalCase) => ({
    caseId: evalCase.id,
    description: evalCase.description,
    tags: evalCase.tags,
    judgeInput: prepareKnowledgeBaseChunkingCase(evalCase, tokenizer, settings),
  })),
});

export { prepareKnowledgeBaseChunkingDataset };
export type {
  KnowledgeBaseChunkingJudgeInput,
  KnowledgeBaseChunkingPreparedCase,
};
