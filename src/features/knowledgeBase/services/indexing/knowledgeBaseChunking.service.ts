import { createHash } from "node:crypto";

import type {
  KnowledgeBaseChunkDraft,
  KnowledgeBaseContentBlock,
} from "../../knowledgeBaseIndex.type.js";

import knowledgeBaseIndexConfig from "../../config/knowledgeBaseIndex.config.js";

import type { KnowledgeBaseTokenizer } from "../../utils/knowledgeBaseTokenizer.util.js";

type ChunkKnowledgeRevisionInput = {
  title: string;
  content: unknown;
  tokenizer: KnowledgeBaseTokenizer;
};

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
    const text = block.text.trim();

    if (!text) continue;

    const currentGroup = groups[groups.length - 1];
    const sameHeadingPath =
      currentGroup?.headingPath.length === (block.headingPath ?? []).length &&
      currentGroup.headingPath.every(
        (heading, index) => heading === block.headingPath?.[index],
      );

    if (
      currentGroup &&
      currentGroup.contentType === block.type &&
      sameHeadingPath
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
  tokenizer: KnowledgeBaseTokenizer,
) => {
  const tokens = tokenizer.encode(prefix);

  if (tokens.length < targetTokens) return prefix;

  return tokenizer.decode(tokens.slice(-(targetTokens - 1)));
};

const findPreferredBoundary = (
  text: string,
  contentType: KnowledgeBaseContentBlock["type"],
) => {
  const boundary =
    contentType === "CODE" || contentType === "TABLE" || contentType === "LIST"
      ? text.lastIndexOf("\n")
      : Math.max(text.lastIndexOf("\n\n"), text.lastIndexOf(". "));

  return boundary >= text.length * 0.6 ? boundary : -1;
};

const createKnowledgeBaseChunks = ({
  title,
  content,
  tokenizer,
}: ChunkKnowledgeRevisionInput): KnowledgeBaseChunkDraft[] => {
  const { chunkTargetTokens, chunkOverlapTokens } = knowledgeBaseIndexConfig;
  const chunkerVersion = `structure-v1-${chunkTargetTokens}-${chunkOverlapTokens}`;
  const drafts: KnowledgeBaseChunkDraft[] = [];

  for (const group of getContentGroups(content)) {
    const prefix = fitEmbeddingPrefix(
      buildEmbeddingPrefix(title, group.headingPath),
      chunkTargetTokens,
      tokenizer,
    );
    const body = group.blocks.join("\n\n");
    const bodyTokens = tokenizer.encode(body);
    const prefixTokens = tokenizer.encode(prefix).length;
    const contentBudget = Math.max(1, chunkTargetTokens - prefixTokens);
    let start = 0;

    while (start < bodyTokens.length) {
      let end = Math.min(start + contentBudget, bodyTokens.length);
      let text = tokenizer.decode(bodyTokens.slice(start, end));

      if (end < bodyTokens.length) {
        const boundary = findPreferredBoundary(text, group.contentType);

        if (boundary > 0) {
          text = text.slice(0, boundary).trimEnd();
          end = start + tokenizer.encode(text).length;
        }
      }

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

export { createKnowledgeBaseChunks };
