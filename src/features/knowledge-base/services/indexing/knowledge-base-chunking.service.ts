import { createHash } from "node:crypto";

import type {
  KnowledgeBaseChunkDraft,
  KnowledgeBaseContentBlock,
} from "../../knowledge-base-index.type.js";

import knowledgeBaseIndexConfig from "../../config/knowledge-base-index.config.js";

import { splitKnowledgeBaseCode } from "../../utils/knowledge-base-code-chunking.util.js";
import { splitKnowledgeBaseList } from "../../utils/knowledge-base-list-chunking.util.js";
import { splitKnowledgeBaseProse } from "../../utils/knowledge-base-prose-chunking.util.js";
import { splitKnowledgeBaseTable } from "../../utils/knowledge-base-table-chunking.util.js";
import type { EmbeddingTokenizer } from "../../../../infrastructure/llm-gateway/utils/embedding-tokenizer.util.js";

type ChunkKnowledgeRevisionInput = {
  title: string;
  content: unknown;
  tokenizer: EmbeddingTokenizer;
  settings?: KnowledgeBaseChunkingSettings;
};

type KnowledgeBaseChunkingSettings = Pick<
  typeof knowledgeBaseIndexConfig,
  "chunkTargetTokens" | "chunkOverlapTokens"
>;

type ContentGroup = {
  contentType: KnowledgeBaseContentBlock["type"];
  headingPath: string[];
  blocks: string[];
};

const contentTypes = new Set<KnowledgeBaseContentBlock["type"]>([
  "PROSE",
  "CODE",
  "TABLE",
  "WARNING",
  "LIST",
  "OTHER",
]);

const isContentBlock = (value: unknown): value is KnowledgeBaseContentBlock =>
  Boolean(
    value &&
      typeof value === "object" &&
      "type" in value &&
      contentTypes.has(value.type as KnowledgeBaseContentBlock["type"]) &&
      "text" in value &&
      typeof value.text === "string" &&
      "headingPath" in value &&
      Array.isArray(value.headingPath) &&
      value.headingPath.every((heading) => typeof heading === "string"),
  );

const getContentGroups = (content: unknown) => {
  if (!Array.isArray(content) || !content.every(isContentBlock)) {
    throw new Error("Knowledge Base revision contains invalid content blocks");
  }

  const groups: ContentGroup[] = [];

  for (const block of content) {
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
}: ChunkKnowledgeRevisionInput): KnowledgeBaseChunkDraft[] => {
  const { chunkTargetTokens, chunkOverlapTokens } = settings;

  if (
    !Number.isSafeInteger(chunkTargetTokens) ||
    chunkTargetTokens < 128 ||
    chunkTargetTokens > 8192 ||
    !Number.isSafeInteger(chunkOverlapTokens) ||
    chunkOverlapTokens < 0 ||
    chunkOverlapTokens >= chunkTargetTokens
  ) {
    throw new Error("Knowledge Base chunking settings are invalid");
  }

  const chunkerVersion = getKnowledgeBaseChunkerVersion(settings);
  const drafts: KnowledgeBaseChunkDraft[] = [];

  const addChunk = (group: ContentGroup, text: string, prefix: string) => {
    const embeddingInput = `${prefix}${text}`;

    if (tokenizer.encode(embeddingInput).length > chunkTargetTokens) {
      throw new Error("Knowledge Base chunk exceeded its token target");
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
    });
  };

  for (const group of getContentGroups(content)) {
    const prefix = fitEmbeddingPrefix(
      buildEmbeddingPrefix(title, group.headingPath),
      chunkTargetTokens,
      tokenizer,
    );

    if (group.contentType === "TABLE") {
      const tableChunks = splitKnowledgeBaseTable({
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
      const proseChunks = splitKnowledgeBaseProse({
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
      const listChunks = splitKnowledgeBaseList({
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
      const codeChunks = splitKnowledgeBaseCode({
        text: body,
        prefix,
        targetTokens: chunkTargetTokens,
        overlapTokens: chunkOverlapTokens,
        tokenizer,
      });

      for (const chunk of codeChunks) {
        addChunk(group, chunk.text, prefix);
      }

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
        throw new Error("Knowledge Base chunker produced an empty chunk");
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

export { createKnowledgeBaseChunks, getKnowledgeBaseChunkerVersion };
export type { KnowledgeBaseChunkingSettings };
