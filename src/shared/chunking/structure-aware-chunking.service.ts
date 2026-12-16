import { createHash } from "node:crypto";

import type {
  ChunkingContentBlock,
  CodeFragmentMetadata,
  StructureAwareChunkDraft,
  StructureAwareChunkingSettings,
} from "./chunking.type.js";

import { splitCode } from "./code-chunking.util.js";
import type { CodeChunk } from "./code-chunking.util.js";
import { splitList } from "./list-chunking.util.js";
import { splitProse } from "./prose-chunking.util.js";
import { splitTable } from "./table-chunking.util.js";
import type { EmbeddingTokenizer } from "../../infrastructure/llm-gateway/utils/embedding-tokenizer.util.js";

type ChunkKnowledgeRevisionInput = {
  title: string;
  content: unknown;
  tokenizer: EmbeddingTokenizer;
  settings: StructureAwareChunkingSettings;
  chunkerVersion: string;
};

type ContentGroup = {
  contentType: ChunkingContentBlock["type"];
  headingPath: string[];
  blocks: string[];
  blockId: string;
  language?: string;
};

const contentTypes = new Set<ChunkingContentBlock["type"]>([
  "PROSE",
  "CODE",
  "TABLE",
  "WARNING",
  "LIST",
  "OTHER",
]);

const isContentBlock = (value: unknown): value is ChunkingContentBlock =>
  Boolean(
    value &&
      typeof value === "object" &&
      "type" in value &&
      contentTypes.has(value.type as ChunkingContentBlock["type"]) &&
      "text" in value &&
      typeof value.text === "string" &&
      "headingPath" in value &&
      Array.isArray(value.headingPath) &&
      value.headingPath.every((heading) => typeof heading === "string") &&
      (!("blockId" in value) || typeof value.blockId === "string") &&
      (!("language" in value) || typeof value.language === "string"),
  );

const getContentGroups = (content: unknown) => {
  if (!Array.isArray(content) || !content.every(isContentBlock)) {
    throw new Error("Structure-aware revision contains invalid content blocks");
  }

  const groups: ContentGroup[] = [];

  for (const [blockIndex, block] of content.entries()) {
    const text = block.type === "CODE" ? block.text : block.text.trim();

    if (!text.trim()) continue;

    const currentGroup = groups[groups.length - 1];
    const hasSameHeadingPath =
      currentGroup?.headingPath.length === (block.headingPath ?? []).length &&
      currentGroup.headingPath.every(
        (heading, index) => heading === block.headingPath?.[index],
      );

    if (
      currentGroup &&
      block.type !== "TABLE" &&
      block.type !== "CODE" &&
      currentGroup.contentType === block.type &&
      hasSameHeadingPath
    ) {
      currentGroup.blocks.push(text);
      continue;
    }

    groups.push({
      contentType: block.type,
      headingPath: [...(block.headingPath ?? [])],
      blocks: [text],
      blockId:
        block.blockId ?? `block-${String(blockIndex + 1).padStart(3, "0")}`,
      language: block.language,
    });
  }

  return groups;
};

const buildEmbeddingPrefix = (title: string, headingPath: string[]) => {
  const section = headingPath.length ? headingPath.join(" > ") : "";

  return `Title: ${title}\nSection: ${section}\nContent: `;
};

const fitEmbeddingPrefix = (
  prefix: string,
  targetTokens: number,
  tokenizer: EmbeddingTokenizer,
) => {
  const tokens = tokenizer.encode(prefix);

  if (tokens.length < targetTokens) return prefix;

  return tokenizer.decode(tokens.slice(-(targetTokens - 1)));
};

const createStructureAwareChunks = ({
  title,
  content,
  tokenizer,
  settings,
  chunkerVersion,
}: ChunkKnowledgeRevisionInput): StructureAwareChunkDraft[] => {
  const { chunkTargetTokens, chunkOverlapTokens } = settings;

  if (
    !Number.isSafeInteger(chunkTargetTokens) ||
    chunkTargetTokens < 128 ||
    chunkTargetTokens > 8192 ||
    !Number.isSafeInteger(chunkOverlapTokens) ||
    chunkOverlapTokens < 0 ||
    chunkOverlapTokens >= chunkTargetTokens
  ) {
    throw new Error("Structure-aware chunking settings are invalid");
  }

  const drafts: StructureAwareChunkDraft[] = [];

  const addChunk = (
    group: ContentGroup,
    text: string,
    prefix: string,
    codeFragment?: CodeFragmentMetadata,
  ) => {
    const embeddingInput = `${prefix}${text}`;

    if (tokenizer.encode(embeddingInput).length > chunkTargetTokens) {
      throw new Error("Structure-aware chunk exceeded its token target");
    }

    const chunkHash = createHash("sha256")
      .update(
        JSON.stringify({
          contentType: group.contentType,
          headingPath: group.headingPath,
          text,
        }),
      )
      .digest("hex");

    drafts.push({
      chunkIndex: drafts.length,
      chunkHash,
      text,
      embeddingInput,
      headingPath: group.headingPath,
      contentType: group.contentType,
      chunkerVersion,
      codeFragment,
    });
  };

  for (const group of getContentGroups(content)) {
    const prefix = fitEmbeddingPrefix(
      buildEmbeddingPrefix(title, group.headingPath),
      chunkTargetTokens,
      tokenizer,
    );

    if (group.contentType === "TABLE") {
      const tableChunks = splitTable({
        text: group.blocks.join("\n"),
        prefix,
        targetTokens: chunkTargetTokens,
        tokenizer,
      });

      for (const chunk of tableChunks) {
        addChunk(group, chunk.text, chunk.prefix);
      }

      continue;
    }

    const body = group.blocks.join("\n\n");

    if (group.contentType === "PROSE") {
      const proseChunks = splitProse({
        text: body,
        prefix,
        targetTokens: chunkTargetTokens,
        overlapTokens: chunkOverlapTokens,
        tokenizer,
      });

      for (const chunk of proseChunks) {
        addChunk(group, chunk.text, prefix);
      }

      continue;
    }

    if (group.contentType === "LIST") {
      const listChunks = splitList({
        text: body,
        prefix,
        targetTokens: chunkTargetTokens,
        overlapTokens: chunkOverlapTokens,
        tokenizer,
      });

      for (const chunk of listChunks) {
        addChunk(group, chunk.text, prefix);
      }

      continue;
    }

    if (group.contentType === "CODE") {
      const codeChunks = splitCode({
        text: body,
        prefix,
        targetTokens: chunkTargetTokens,
        overlapTokens: chunkOverlapTokens,
        tokenizer,
      });

      codeChunks.forEach((chunk: CodeChunk, fragmentIndex) => {
        addChunk(group, chunk.text, prefix, {
          blockId: group.blockId,
          language: group.language,
          startOffset: chunk.startOffset,
          endOffset: chunk.endOffset,
          fragmentIndex: fragmentIndex + 1,
          fragmentCount: codeChunks.length,
        });
      });

      continue;
    }

    const bodyTokens = tokenizer.encode(body);
    const prefixTokens = tokenizer.encode(prefix).length;
    const contentBudget = Math.max(1, chunkTargetTokens - prefixTokens);
    let start = 0;

    while (start < bodyTokens.length) {
      let end = Math.min(start + contentBudget, bodyTokens.length);
      let text = tokenizer.decode(bodyTokens.slice(start, end));

      while (
        text &&
        tokenizer.encode(`${prefix}${text}`).length > chunkTargetTokens &&
        end > start + 1
      ) {
        end -= 1;
        text = tokenizer.decode(bodyTokens.slice(start, end));
      }

      text = text.trim();

      if (!text) {
        throw new Error("Structure-aware chunker produced an empty chunk");
      }

      addChunk(group, text, prefix);

      const consumedTokens = Math.max(1, end - start);
      const overlap =
        end < bodyTokens.length
          ? Math.min(chunkOverlapTokens, consumedTokens - 1)
          : 0;

      start += Math.max(1, consumedTokens - overlap);
    }
  }

  return drafts;
};

export { createStructureAwareChunks };
