import type { EmbeddingTokenizer } from "../../../infrastructure/llm-gateway/utils/embedding-tokenizer.util.js";

import {
  packKnowledgeBaseTextUnits,
  type KnowledgeBaseTextUnit,
} from "./knowledge-base-prose-chunking.util.js";

const getNestingDepth = (line: string, initialDepth: number) => {
  let depth = initialDepth;
  let quote: "'" | '"' | "`" | null = null;
  let isEscaped = false;

  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    const nextCharacter = line[index + 1];

    if (quote) {
      if (isEscaped) {
        isEscaped = false;
      } else if (character === "\\") {
        isEscaped = true;
      } else if (character === quote) {
        quote = null;
      }

      continue;
    }

    if (character === "/" && nextCharacter === "/") break;
    if (character === "'" || character === '"' || character === "`") {
      quote = character;
      continue;
    }

    if (character === "{" || character === "[" || character === "(") {
      depth += 1;
    } else if (character === "}" || character === "]" || character === ")") {
      depth -= 1;
    }
  }

  return depth;
};

const isTopLevelDeclaration = (line: string) =>
  /^(?:export\s+)?(?:async\s+function|function|const|let|var|type|interface|class|import)\b/.test(
    line,
  );

const splitTopLevelStatements = (text: string) => {
  const statements: string[] = [];
  let currentLines: string[] = [];
  let depth = 0;

  const flushCurrentStatement = () => {
    const statement = currentLines.join("\n").replace(/^\n+|\n+$/g, "");

    if (statement) statements.push(statement);
    currentLines = [];
  };

  for (const line of text.split(/\r?\n/)) {
    if (depth === 0 && currentLines.length > 0 && isTopLevelDeclaration(line)) {
      flushCurrentStatement();
    }

    if (line.trim().length === 0 && depth === 0) {
      flushCurrentStatement();
      continue;
    }

    currentLines.push(line);
    depth = getNestingDepth(line, depth);

    if (
      depth === 0 &&
      (/;\s*$/.test(line.trimEnd()) || /^\s*}\s*;?\s*$/.test(line))
    ) {
      flushCurrentStatement();
    }
  }

  flushCurrentStatement();

  return statements;
};

const fitsChunk = (
  text: string,
  prefix: string,
  targetTokens: number,
  tokenizer: EmbeddingTokenizer,
) => tokenizer.encode(`${prefix}${text}`).length <= targetTokens;

const makeCodeUnit = (
  text: string,
  separatorBefore: string,
): KnowledgeBaseTextUnit => ({ text, separatorBefore });

const getContainerEntries = (lines: string[]) => {
  if (lines.length < 3 || !/=\s*(?:\{|\[)\s*$/.test(lines[0])) return null;
  if (!/^\s*}\s*;?$/.test(lines[lines.length - 1])) return null;

  const entryLines = lines.slice(1, -1);
  const firstEntry = entryLines.find((line) => line.trim().length > 0);

  if (!firstEntry) return null;

  const baseIndentation = (firstEntry.match(/^\s*/) ?? [""])[0].length;
  const entries: string[][] = [];
  let currentEntry: string[] = [];

  for (const line of entryLines) {
    const indentation = (line.match(/^\s*/) ?? [""])[0].length;

    if (
      line.trim().length > 0 &&
      indentation <= baseIndentation &&
      currentEntry.length > 0
    ) {
      entries.push(currentEntry);
      currentEntry = [];
    }

    currentEntry.push(line);
  }

  if (currentEntry.some((line) => line.trim().length > 0)) {
    entries.push(currentEntry);
  }

  return {
    header: lines[0],
    footer: lines[lines.length - 1],
    entries,
  };
};

const splitOversizedContainer = ({
  statement,
  prefix,
  targetTokens,
  tokenizer,
}: {
  statement: string;
  prefix: string;
  targetTokens: number;
  tokenizer: EmbeddingTokenizer;
}): KnowledgeBaseTextUnit[] | null => {
  const lines = statement.split("\n");
  const container = getContainerEntries(lines);

  if (!container) return null;

  const continuationMarker =
    "  // Partial container excerpt; entries are not exhaustive.";
  const renderContainer = (entries: string[][]) =>
    [container.header, continuationMarker, ...entries.flat(), container.footer]
      .join("\n")
      .replace(/^\n+|\n+$/g, "");
  const units: KnowledgeBaseTextUnit[] = [];
  let currentEntries: string[][] = [];

  const flushCurrentEntries = () => {
    if (currentEntries.length === 0) return;

    units.push(makeCodeUnit(renderContainer(currentEntries), "\n\n"));
    currentEntries = [];
  };

  for (const entry of container.entries) {
    const proposedEntries = [...currentEntries, entry];

    if (
      fitsChunk(
        renderContainer(proposedEntries),
        prefix,
        targetTokens,
        tokenizer,
      )
    ) {
      currentEntries = proposedEntries;
      continue;
    }

    flushCurrentEntries();

    const singleEntry = renderContainer([entry]);

    if (!fitsChunk(singleEntry, prefix, targetTokens, tokenizer)) {
      return null;
    }

    currentEntries = [entry];
  }

  flushCurrentEntries();

  return units;
};

const splitOversizedStatementByLines = ({
  statement,
  prefix,
  targetTokens,
  tokenizer,
}: {
  statement: string;
  prefix: string;
  targetTokens: number;
  tokenizer: EmbeddingTokenizer;
}): KnowledgeBaseTextUnit[] => {
  const lines = statement.split("\n").filter((line) => line.length > 0);
  const units: KnowledgeBaseTextUnit[] = [];
  let currentLines: string[] = [];

  const flushCurrentLines = () => {
    if (currentLines.length === 0) return;

    units.push(makeCodeUnit(currentLines.join("\n"), "\n\n"));
    currentLines = [];
  };

  const splitOversizedLine = (line: string) => {
    const tokens = tokenizer.encode(line);
    const splitLines: string[] = [];
    const contentTokenBudget = targetTokens - tokenizer.encode(prefix).length;
    let start = 0;

    while (start < tokens.length) {
      let end = Math.min(start + contentTokenBudget, tokens.length);

      while (
        end > start &&
        !fitsChunk(
          tokenizer.decode(tokens.slice(start, end)),
          prefix,
          targetTokens,
          tokenizer,
        )
      ) {
        end -= 1;
      }

      if (end === start) {
        throw new Error(
          "Knowledge Base code token cannot fit the chunk target",
        );
      }

      if (end < tokens.length) {
        let wordBoundary = end;

        while (
          wordBoundary > start + 1 &&
          !/\s$/.test(tokenizer.decode(tokens.slice(start, wordBoundary)))
        ) {
          wordBoundary -= 1;
        }

        if (/\s$/.test(tokenizer.decode(tokens.slice(start, wordBoundary)))) {
          end = wordBoundary;
        }
      }

      splitLines.push(tokenizer.decode(tokens.slice(start, end)));
      start = end;
    }

    return splitLines;
  };

  for (const line of lines) {
    const proposedLines = [...currentLines, line];
    const proposedText = proposedLines.join("\n");

    if (fitsChunk(proposedText, prefix, targetTokens, tokenizer)) {
      currentLines = proposedLines;
      continue;
    }

    flushCurrentLines();

    if (!fitsChunk(line, prefix, targetTokens, tokenizer)) {
      for (const splitLine of splitOversizedLine(line)) {
        units.push(makeCodeUnit(splitLine, "\n\n"));
      }

      continue;
    }

    currentLines = [line];
  }

  flushCurrentLines();

  return units;
};

const splitKnowledgeBaseCode = ({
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
  const statements = splitTopLevelStatements(text);
  const units = statements.flatMap((statement) => {
    if (fitsChunk(statement, prefix, targetTokens, tokenizer)) {
      return [makeCodeUnit(statement, "\n\n")];
    }

    return (
      splitOversizedContainer({
        statement,
        prefix,
        targetTokens,
        tokenizer,
      }) ??
      splitOversizedStatementByLines({
        statement,
        prefix,
        targetTokens,
        tokenizer,
      })
    );
  });

  return packKnowledgeBaseTextUnits(
    units,
    prefix,
    targetTokens,
    overlapTokens,
    tokenizer,
    true,
  );
};

export { splitKnowledgeBaseCode };
