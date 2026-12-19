import type {
  ChunkingContentBlock,
  CodeFragmentMetadata,
  StructureAwareChunkingSettings,
} from "../../../../shared/chunking/chunking.type.js";
import { createStructureAwareChunks } from "../../../../shared/chunking/structure-aware-chunking.service.js";
import type { EmbeddingTokenizer } from "../../../../infrastructure/llm-gateway/utils/embedding-tokenizer.util.js";

type InternalKnowledgeChunkingSettings = StructureAwareChunkingSettings;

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
  contentType: ChunkingContentBlock["type"];
  chunkerVersion: string;
  codeFragment?: CodeFragmentMetadata;
};

type MarkdownBlock = {
  blockId: string;
  type: ChunkingContentBlock["type"];
  text: string;
  headingPath: string[];
  language?: string;
};

const INTERNAL_KNOWLEDGE_CHUNK_OVERLAP_TOKENS = 32;
const INTERNAL_KNOWLEDGE_CHUNK_TARGET_TOKENS = 512;
const markdownHeadingPattern = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/;
const markdownListPattern = /^\s*(?:[-+*]|\d+[.)])\s+/;
const markdownTablePattern = /^\s*\|.*\|\s*$/;
const markdownFencePattern = /^\s{0,3}(```+|~~~+)/;
const warningPattern = /^\s*(?:>\s*)?(?:⚠️?\s*)?(?:warning|caution|danger)\b/i;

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

const classifyMarkdownBlock = (text: string): ChunkingContentBlock["type"] => {
  const lines = text.split(/\r?\n/);

  if (markdownFencePattern.test(lines[0] ?? "")) return "CODE";
  if (lines.every((line) => markdownTablePattern.test(line))) return "TABLE";
  if (lines.every((line) => markdownListPattern.test(line))) return "LIST";
  if (lines.some((line) => warningPattern.test(line))) return "WARNING";

  return "PROSE";
};

const parseInternalKnowledgeAnswerBlocks = (
  answerBody: string,
): MarkdownBlock[] => {
  const blocks: MarkdownBlock[] = [];
  const headingPath: string[] = [];
  const lines = answerBody.split(/\r?\n/);
  let currentLines: string[] = [];
  let currentKind: "prose" | "list" | "code" | undefined;
  let isInsideCodeFence = false;
  let codeFenceMarker = "";
  let codeLanguage: string | undefined;

  const flush = () => {
    const text = currentLines.join("\n").trim();

    if (text) {
      blocks.push({
        blockId: `block-${String(blocks.length + 1).padStart(3, "0")}`,
        type: currentKind === "code" ? "CODE" : classifyMarkdownBlock(text),
        text,
        headingPath: [...headingPath],
        ...(currentKind === "code" && codeLanguage
          ? { language: codeLanguage }
          : {}),
      });
    }

    currentLines = [];
    currentKind = undefined;
    codeLanguage = undefined;
  };

  for (const line of lines) {
    const heading = line.match(markdownHeadingPattern);
    const fence = line.match(/^\s{0,3}(```+|~~~+)/);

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
      codeLanguage =
        line.slice(fence[0].length).trim().split(/\s+/, 1)[0] || undefined;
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
  const content = parseInternalKnowledgeAnswerBlocks(answerBody);
  const chunkerVersion = getInternalKnowledgeChunkerVersion(settings);
  const chunks = createStructureAwareChunks({
    title: questionTitle,
    content,
    tokenizer,
    settings,
    chunkerVersion,
  });

  return chunks.map(
    (chunk): InternalKnowledgeChunkDraft => ({
      chunkIndex: chunk.chunkIndex,
      text: chunk.text,
      embeddingInput: chunk.embeddingInput,
      headingPath: chunk.headingPath,
      contentType: chunk.contentType,
      chunkerVersion,
      codeFragment: chunk.codeFragment,
    }),
  );
};

const getInternalKnowledgeChunkerVersion = ({
  chunkTargetTokens,
  chunkOverlapTokens,
}: InternalKnowledgeChunkingSettings) =>
  `structure-aware-v1-${chunkTargetTokens}-${chunkOverlapTokens}`;

export {
  createInternalKnowledgeStructureAwareChunks,
  parseInternalKnowledgeAnswerBlocks,
  getInternalKnowledgeChunkerVersion,
  INTERNAL_KNOWLEDGE_CHUNK_OVERLAP_TOKENS,
  INTERNAL_KNOWLEDGE_CHUNK_TARGET_TOKENS,
};
export type {
  InternalKnowledgeChunkDraft,
  InternalKnowledgeChunkingInput,
  InternalKnowledgeChunkingSettings,
};
