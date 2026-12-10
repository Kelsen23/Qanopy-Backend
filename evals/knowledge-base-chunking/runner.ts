import type { KnowledgeBaseChunkingSettings } from "../../src/features/knowledge-base/services/indexing/knowledge-base-chunking.service.js";
import {
  createKnowledgeBaseChunks,
  getKnowledgeBaseChunkerVersion,
} from "../../src/features/knowledge-base/services/indexing/knowledge-base-chunking.service.js";
import type { KnowledgeBaseTokenizer } from "../../src/features/knowledge-base/utils/knowledge-base-tokenizer.util.js";

import type {
  KnowledgeBaseChunkingEvalCase,
  KnowledgeBaseChunkingEvalCaseSet,
} from "./schema.js";

type KnowledgeBaseChunkingJudgeInput = {
  sourceDocument: {
    documentId: string;
    title: string;
    blocks: KnowledgeBaseChunkingEvalCase["input"]["blocks"];
  };
  chunks: {
    chunkIndex: number;
    text: string;
    embeddingInput: string;
    prefix: string;
    headingPath: string[];
    contentType: KnowledgeBaseChunkingEvalCase["input"]["blocks"][number]["type"];
    sharedTextWithPrevious: string | null;
  }[];
};

type KnowledgeBaseChunkingPreparedCase = {
  caseId: string;
  description: string;
  tags: string[];
  judgeInput: KnowledgeBaseChunkingJudgeInput;
};

const MIN_SHARED_CHUNK_TEXT_CHARACTERS = 24;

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

  for (let index = 0; index < previousText.length; index += 1) {
    const character = previousText[index];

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

const prepareKnowledgeBaseChunkingCase = (
  evalCase: KnowledgeBaseChunkingEvalCase,
  tokenizer: KnowledgeBaseTokenizer,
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
    })),
  };
};

const prepareKnowledgeBaseChunkingDataset = ({
  cases,
  tokenizer,
  settings,
}: {
  cases: KnowledgeBaseChunkingEvalCaseSet;
  tokenizer: KnowledgeBaseTokenizer;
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
