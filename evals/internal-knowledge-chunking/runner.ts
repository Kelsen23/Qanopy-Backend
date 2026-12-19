import type {
  ChunkingJudgeInput,
  PreparedChunkingJudgeCase,
} from "../shared/chunking-judge/schema.js";
import { getLongestSharedSuffixPrefix } from "../shared/chunking-judge/overlap.js";

import type { EmbeddingTokenizer } from "../../src/infrastructure/llm-gateway/utils/embedding-tokenizer.util.js";
import type { InternalKnowledgeChunkingSettings } from "../../src/features/ai-answer/services/indexing/internal-knowledge-chunking.service.js";

import {
  createInternalKnowledgeStructureAwareChunks,
  getInternalKnowledgeChunkerVersion,
  parseInternalKnowledgeAnswerBlocks,
} from "../../src/features/ai-answer/services/indexing/internal-knowledge-chunking.service.js";
import type { InternalKnowledgeChunkingEvalCase } from "./schema.js";

const MIN_SHARED_CHUNK_TEXT_CHARACTERS = 24;

const prepareInternalKnowledgeChunkingCase = (
  evalCase: InternalKnowledgeChunkingEvalCase,
  tokenizer: EmbeddingTokenizer,
  settings: InternalKnowledgeChunkingSettings,
): ChunkingJudgeInput => {
  const chunkInput = {
    questionTitle: evalCase.questionTitle,
    answerBody: evalCase.answerBody,
    tokenizer,
    settings,
  };
  const chunks = createInternalKnowledgeStructureAwareChunks(chunkInput);
  const sourceBlocks = parseInternalKnowledgeAnswerBlocks(evalCase.answerBody);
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
    sourceDocument: {
      documentId: evalCase.id,
      title: evalCase.questionTitle,
      blocks: sourceBlocks,
    },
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

const prepareInternalKnowledgeChunkingDataset = ({
  cases,
  tokenizer,
  settings,
}: {
  cases: InternalKnowledgeChunkingEvalCase[];
  tokenizer: EmbeddingTokenizer;
  settings: InternalKnowledgeChunkingSettings;
}) => ({
  chunkerVersion: getInternalKnowledgeChunkerVersion(settings),
  cases: cases.map(
    (evalCase): PreparedChunkingJudgeCase => ({
      caseId: evalCase.id,
      description: evalCase.description,
      tags: evalCase.tags,
      judgeInput: prepareInternalKnowledgeChunkingCase(
        evalCase,
        tokenizer,
        settings,
      ),
    }),
  ),
});

export { prepareInternalKnowledgeChunkingDataset };
