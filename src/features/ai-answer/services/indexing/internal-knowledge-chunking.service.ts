import type { EmbeddingTokenizer } from "../../../../infrastructure/llm-gateway/utils/embedding-tokenizer.util.js";

type InternalKnowledgeChunkingSettings = {
  chunkTargetTokens: number;
  chunkOverlapTokens: number;
};

type InternalKnowledgeChunkingInput = {
  questionTitle: string;
  answerBody: string;
  tokenizer: EmbeddingTokenizer;
  settings: InternalKnowledgeChunkingSettings;
};

type InternalKnowledgeChunkDraft = {
  chunkIndex: number;
  text: string;
  embeddingInput: string;
  headingPath: string[];
  chunkerVersion: string;
};

type MarkdownBlock = {
  text: string;
  headingPath: string[];
};

const INTERNAL_KNOWLEDGE_CHUNK_OVERLAP_TOKENS = 64;
const INTERNAL_KNOWLEDGE_CHUNK_TARGET_TOKENS = 512;
const markdownHeadingPattern = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/;
const markdownListPattern = /^\s*(?:[-+*]|\d+[.)])\s+/;

const validateChunkingInput = ({
  questionTitle,
  answerBody,
  settings,
}: Pick<
  InternalKnowledgeChunkingInput,
  "questionTitle" | "answerBody" | "settings"
>) => {
  if (!questionTitle.trim()) {
    throw new Error("Internal knowledge chunking requires a question title");
  }

  if (!answerBody.trim()) {
    throw new Error("Internal knowledge chunking requires a non-empty answer");
  }

  if (
    !Number.isSafeInteger(settings.chunkTargetTokens) ||
    settings.chunkTargetTokens < 128 ||
    settings.chunkTargetTokens > 8192 ||
    !Number.isSafeInteger(settings.chunkOverlapTokens) ||
    settings.chunkOverlapTokens < 0 ||
    settings.chunkOverlapTokens >= settings.chunkTargetTokens
  ) {
    throw new Error("Internal knowledge chunking settings are invalid");
  }
};

const getInternalKnowledgeChunkerVersion = ({
  chunkTargetTokens,
  chunkOverlapTokens,
}: InternalKnowledgeChunkingSettings) =>
  `structure-aware-v1-${chunkTargetTokens}-${chunkOverlapTokens}`;

const createEmbeddingPrefix = (questionTitle: string, headingPath: string[]) =>
  `Question: ${questionTitle.trim()}\nSection: ${headingPath.join(" > ")}\nAnswer passage:\n`;

const getBodyTokenCapacity = ({
  questionTitle,
  headingPath,
  tokenizer,
  targetTokens,
}: {
  questionTitle: string;
  headingPath: string[];
  tokenizer: EmbeddingTokenizer;
  targetTokens: number;
}) => {
  const prefix = createEmbeddingPrefix(questionTitle, headingPath);
  const capacity = targetTokens - tokenizer.encode(prefix).length;

  if (capacity < 1) {
    throw new Error(
      "Question and section context exceed the internal knowledge chunk target",
    );
  }

  return { prefix, capacity };
};

const makeChunk = ({
  chunkIndex,
  text,
  headingPath,
  questionTitle,
  chunkerVersion,
  tokenizer,
  targetTokens,
}: {
  chunkIndex: number;
  text: string;
  headingPath: string[];
  questionTitle: string;
  chunkerVersion: string;
  tokenizer: EmbeddingTokenizer;
  targetTokens: number;
}): InternalKnowledgeChunkDraft => {
  const normalizedText = text.trim();
  const embeddingPrefix = createEmbeddingPrefix(questionTitle, headingPath);
  const embeddingInput = `${embeddingPrefix}${normalizedText}`;

  if (
    !normalizedText ||
    tokenizer.encode(embeddingInput).length > targetTokens
  ) {
    throw new Error("Internal knowledge chunk exceeded its token target");
  }

  return {
    chunkIndex,
    text: normalizedText,
    embeddingInput,
    headingPath,
    chunkerVersion,
  };
};

const parseMarkdownBlocks = (answerBody: string): MarkdownBlock[] => {
  const blocks: MarkdownBlock[] = [];
  const headingPath: string[] = [];
  const lines = answerBody.split(/\r?\n/);
  let currentLines: string[] = [];
  let currentKind: "prose" | "list" | "code" | undefined;
  let isInsideCodeFence = false;
  let codeFenceMarker = "";

  const flush = () => {
    const text = currentLines.join("\n").trim();

    if (text) blocks.push({ text, headingPath: [...headingPath] });

    currentLines = [];
    currentKind = undefined;
  };

  for (const line of lines) {
    const heading = line.match(markdownHeadingPattern);
    const fence = line.match(/^\s{0,3}(```+|~~~+).*/);

    if (isInsideCodeFence) {
      const marker = line.match(/^\s{0,3}(```+|~~~+)/)?.[1];

      currentLines.push(line);

      if (
        marker &&
        marker[0] === codeFenceMarker[0] &&
        marker.length >= codeFenceMarker.length
      ) {
        flush();
        isInsideCodeFence = false;
        codeFenceMarker = "";
      }

      continue;
    }

    if (fence?.[1]) {
      flush();
      isInsideCodeFence = true;
      codeFenceMarker = fence[1];
      currentKind = "code";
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

    const kind = markdownListPattern.test(line) ? "list" : "prose";

    if (currentKind && currentKind !== kind) flush();
    currentKind = kind;
    currentLines.push(line);
  }

  flush();

  return blocks;
};

const createInternalKnowledgeStructureAwareChunks = (
  input: InternalKnowledgeChunkingInput,
): InternalKnowledgeChunkDraft[] => {
  validateChunkingInput(input);

  const { questionTitle, answerBody, tokenizer, settings } = input;
  const blocks = parseMarkdownBlocks(answerBody);
  const chunkerVersion = getInternalKnowledgeChunkerVersion(settings);
  const chunks: InternalKnowledgeChunkDraft[] = [];
  let currentText = "";
  let currentHeadingPath: string[] = [];

  const flush = () => {
    if (!currentText.trim()) return;

    chunks.push(
      makeChunk({
        chunkIndex: chunks.length,
        text: currentText,
        headingPath: currentHeadingPath,
        questionTitle,
        chunkerVersion,
        tokenizer,
        targetTokens: settings.chunkTargetTokens,
      }),
    );
    currentText = "";
    currentHeadingPath = [];
  };

  for (const block of blocks) {
    const { prefix, capacity } = getBodyTokenCapacity({
      questionTitle,
      headingPath: block.headingPath,
      tokenizer,
      targetTokens: settings.chunkTargetTokens,
    });
    const blockTokens = tokenizer.encode(block.text);

    if (blockTokens.length > capacity) {
      flush();
      let tokenOffset = 0;

      while (tokenOffset < blockTokens.length) {
        const endOffset = Math.min(tokenOffset + capacity, blockTokens.length);
        const text = tokenizer.decode(
          blockTokens.slice(tokenOffset, endOffset),
        );

        chunks.push(
          makeChunk({
            chunkIndex: chunks.length,
            text,
            headingPath: block.headingPath,
            questionTitle,
            chunkerVersion,
            tokenizer,
            targetTokens: settings.chunkTargetTokens,
          }),
        );

        if (endOffset === blockTokens.length) break;

        const overlap = Math.min(settings.chunkOverlapTokens, capacity - 1);
        tokenOffset = Math.max(tokenOffset + 1, endOffset - overlap);
      }

      continue;
    }

    if (
      currentText &&
      JSON.stringify(currentHeadingPath) ===
        JSON.stringify(block.headingPath) &&
      tokenizer.encode(`${currentText}\n\n${block.text}`).length <= capacity
    ) {
      currentText = `${currentText}\n\n${block.text}`;
      continue;
    }

    flush();
    currentText = block.text;
    currentHeadingPath = block.headingPath;

    if (
      tokenizer.encode(`${prefix}${currentText}`).length >
      settings.chunkTargetTokens
    ) {
      throw new Error(
        "Internal knowledge structure-aware chunk exceeded its token target",
      );
    }
  }

  flush();
  return chunks;
};

export {
  createInternalKnowledgeStructureAwareChunks,
  getInternalKnowledgeChunkerVersion,
  INTERNAL_KNOWLEDGE_CHUNK_OVERLAP_TOKENS,
  INTERNAL_KNOWLEDGE_CHUNK_TARGET_TOKENS,
};
export type {
  InternalKnowledgeChunkDraft,
  InternalKnowledgeChunkingInput,
  InternalKnowledgeChunkingSettings,
};
