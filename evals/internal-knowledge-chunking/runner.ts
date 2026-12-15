import type {
  ChunkingContentBlock,
  ChunkingContentType,
  ChunkingJudgeInput,
  PreparedChunkingJudgeCase,
} from "../shared/chunking-judge/schema.js";

import type { EmbeddingTokenizer } from "../../src/infrastructure/llm-gateway/utils/embedding-tokenizer.util.js";
import type { InternalKnowledgeChunkingSettings } from "../../src/features/ai-answer/services/indexing/internal-knowledge-chunking.service.js";

import {
  createInternalKnowledgeStructureAwareChunks,
  getInternalKnowledgeChunkerVersion,
} from "../../src/features/ai-answer/services/indexing/internal-knowledge-chunking.service.js";
import type { InternalKnowledgeChunkingEvalCase } from "./schema.js";

const MIN_SHARED_CHUNK_TEXT_CHARACTERS = 24;

const markdownHeadingPattern = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/;
const markdownListPattern = /^\s*(?:[-+*]|\d+[.)])\s+/;
const markdownFencePattern = /^\s{0,3}(```+|~~~+)/;

const classifyBlock = (text: string): ChunkingContentType => {
  if (markdownFencePattern.test(text)) return "CODE";
  if (text.split(/\r?\n/).every((line) => /^\s*\|.*\|\s*$/.test(line))) {
    return "TABLE";
  }
  if (/^\s*(?:>|⚠️?\s*)?(?:warning|caution|danger)\b/i.test(text)) {
    return "WARNING";
  }
  if (text.split(/\r?\n/).every((line) => markdownListPattern.test(line))) {
    return "LIST";
  }
  return "PROSE";
};

const parseAnswerBlocks = (
  answerBody: string,
  caseId: string,
): ChunkingContentBlock[] => {
  const blocks: ChunkingContentBlock[] = [];
  const headingPath: string[] = [];
  let currentLines: string[] = [];
  let currentKind: ChunkingContentType | undefined;
  let fenceMarker: string | undefined;

  const flush = () => {
    const text = currentLines.join("\n").trim();
    if (text) {
      blocks.push({
        blockId: `${caseId}-source-${String(blocks.length + 1).padStart(3, "0")}`,
        type: currentKind ?? classifyBlock(text),
        headingPath: [...headingPath],
        text,
      });
    }
    currentLines = [];
    currentKind = undefined;
  };

  for (const line of answerBody.split(/\r?\n/)) {
    const heading = line.match(markdownHeadingPattern);
    const fence = line.match(markdownFencePattern)?.[1];

    if (fenceMarker) {
      currentLines.push(line);
      if (
        fence &&
        fence[0] === fenceMarker[0] &&
        fence.length >= fenceMarker.length
      ) {
        flush();
        fenceMarker = undefined;
      }
      continue;
    }

    if (fence) {
      flush();
      currentKind = "CODE";
      fenceMarker = fence;
      currentLines.push(line);
      continue;
    }

    if (heading?.[1] && heading[2]) {
      flush();
      const level = heading[1].length;
      headingPath.length = Math.min(level - 1, headingPath.length);
      headingPath.push(heading[2].trim());
      continue;
    }

    if (!line.trim()) {
      flush();
      continue;
    }

    const lineKind = classifyBlock(line);
    if (currentKind && currentKind !== lineKind) flush();
    currentKind = lineKind;
    currentLines.push(line);
  }

  flush();
  return blocks;
};

const getLongestSharedSuffixPrefix = (
  previousText: string,
  currentText: string,
) => {
  const prefixLengths = new Array<number>(currentText.length).fill(0);

  for (
    let index = 1, prefixLength = 0;
    index < currentText.length;
    index += 1
  ) {
    while (
      prefixLength > 0 &&
      currentText[index] !== currentText[prefixLength]
    ) {
      prefixLength = prefixLengths[prefixLength - 1];
    }

    if (currentText[index] === currentText[prefixLength]) prefixLength += 1;
    prefixLengths[index] = prefixLength;
  }

  let sharedLength = 0;
  for (const character of previousText) {
    while (
      sharedLength > 0 &&
      (sharedLength === currentText.length ||
        character !== currentText[sharedLength])
    ) {
      sharedLength = prefixLengths[sharedLength - 1];
    }
    if (character === currentText[sharedLength]) sharedLength += 1;
  }

  return currentText.slice(0, sharedLength);
};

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
  const sourceBlocks = parseAnswerBlocks(evalCase.answerBody, evalCase.id);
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
      contentType: classifyBlock(chunk.text),
      sharedTextWithPrevious: getSharedTextWithPrevious(chunk.chunkIndex),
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
