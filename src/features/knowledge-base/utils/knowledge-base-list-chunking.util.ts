import type { EmbeddingTokenizer } from "../../../infrastructure/llm-gateway/utils/embedding-tokenizer.util.js";

import {
  packKnowledgeBaseTextUnits,
  splitKnowledgeBaseProse,
} from "./knowledge-base-prose-chunking.util.js";

const getListIndentation = (line: string) =>
  (line.match(/^\s*/) ?? [""])[0].replace(/\t/g, "  ").length;

const isListItem = (line: string) =>
  /^\s*(?:[-*+]\s+|\d+[.)]\s+|[A-Za-z][.)]\s+)/.test(line);

const splitKnowledgeBaseList = ({
  text,
  prefix,
  targetTokens,
  overlapTokens,
  tokenizer,
}: {
  text: string;
  prefix: string;
  targetTokens: number;
  overlapTokens: number;
  tokenizer: EmbeddingTokenizer;
}) => {
  const items: string[] = [];
  let currentLines: string[] = [];
  let currentIndentation = 0;

  const flushCurrentItem = () => {
    if (currentLines.length === 0) return;

    items.push(currentLines.join("\n").trim());
    currentLines = [];
  };

  for (const line of text.split(/\r?\n/)) {
    if (isListItem(line)) {
      const indentation = getListIndentation(line);

      if (currentLines.length > 0 && indentation <= currentIndentation) {
        flushCurrentItem();
      }

      if (currentLines.length === 0) currentIndentation = indentation;
      currentLines.push(line);
      continue;
    }

    if (currentLines.length > 0) {
      currentLines.push(line);
      continue;
    }

    currentLines = [line];
    currentIndentation = getListIndentation(line);
  }

  flushCurrentItem();

  const units = items.flatMap((item, itemIndex) => {
    if (tokenizer.encode(`${prefix}${item}`).length <= targetTokens) {
      return [
        {
          text: item,
          separatorBefore: itemIndex > 0 ? "\n" : "",
        },
      ];
    }

    return splitKnowledgeBaseProse({
      text: item,
      prefix,
      targetTokens,
      overlapTokens: 0,
      tokenizer,
    }).map(({ text: chunkText }, chunkIndex) => ({
      text: chunkText,
      separatorBefore: itemIndex === 0 && chunkIndex === 0 ? "" : "\n",
    }));
  });

  return packKnowledgeBaseTextUnits(
    units,
    prefix,
    targetTokens,
    overlapTokens,
    tokenizer,
  );
};

export { splitKnowledgeBaseList };
