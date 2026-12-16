import type { EmbeddingTokenizer } from "../../infrastructure/llm-gateway/utils/embedding-tokenizer.util.js";

type CodeUnit = {
  text: string;
  startOffset: number;
  endOffset: number;
};

type CodeChunk = {
  text: string;
  startOffset: number;
  endOffset: number;
};

const fitsChunk = (
  text: string,
  prefix: string,
  targetTokens: number,
  tokenizer: EmbeddingTokenizer,
) => tokenizer.encode(`${prefix}${text}`).length <= targetTokens;

const splitOversizedLine = ({
  line,
  lineOffset,
  prefix,
  targetTokens,
  tokenizer,
}: {
  line: string;
  lineOffset: number;
  prefix: string;
  targetTokens: number;
  tokenizer: EmbeddingTokenizer;
}): CodeUnit[] => {
  const boundaries = [0];
  const strongBoundaries = new Set<number>();
  const whitespaceBoundaries = new Set<number>();
  let offset = 0;
  let activeQuote: string | undefined;
  let isEscaped = false;

  for (const character of line) {
    offset += character.length;
    boundaries.push(offset);

    if (activeQuote) {
      if (isEscaped) {
        isEscaped = false;
      } else if (character === "\\") {
        isEscaped = true;
      } else if (character === activeQuote) {
        activeQuote = undefined;
      }
      continue;
    }

    if (character === '"' || character === "'" || character === "`") {
      activeQuote = character;
    } else if ([",", ";", "}", "]", ")"].includes(character)) {
      strongBoundaries.add(boundaries.length - 1);
    } else if (/\s/u.test(character)) {
      whitespaceBoundaries.add(boundaries.length - 1);
    }
  }

  const units: CodeUnit[] = [];
  let startBoundaryIndex = 0;

  while (startBoundaryIndex < boundaries.length - 1) {
    let low = startBoundaryIndex + 1;
    let high = boundaries.length - 1;
    let bestBoundaryIndex = startBoundaryIndex;

    while (low <= high) {
      const middle = Math.floor((low + high) / 2);
      const text = line.slice(
        boundaries[startBoundaryIndex],
        boundaries[middle],
      );

      if (fitsChunk(text, prefix, targetTokens, tokenizer)) {
        bestBoundaryIndex = middle;
        low = middle + 1;
      } else {
        high = middle - 1;
      }
    }

    if (bestBoundaryIndex === startBoundaryIndex) {
      throw new Error("Knowledge Base code token cannot fit the chunk target");
    }

    const minimumPreferredSpan = Math.ceil(
      (bestBoundaryIndex - startBoundaryIndex) / 2,
    );
    const findLastBoundary = (candidates: Set<number>) => {
      for (
        let candidate = bestBoundaryIndex;
        candidate > startBoundaryIndex + minimumPreferredSpan;
        candidate -= 1
      ) {
        if (candidates.has(candidate)) return candidate;
      }

      return undefined;
    };
    const preferredBoundaryIndex =
      findLastBoundary(strongBoundaries) ??
      findLastBoundary(whitespaceBoundaries) ??
      bestBoundaryIndex;

    const startOffset = boundaries[startBoundaryIndex];
    const endOffset = boundaries[preferredBoundaryIndex];
    units.push({
      text: line.slice(startOffset, endOffset),
      startOffset: lineOffset + startOffset,
      endOffset: lineOffset + endOffset,
    });
    startBoundaryIndex = preferredBoundaryIndex;
  }

  return units;
};

const createCodeUnits = (
  text: string,
  prefix: string,
  targetTokens: number,
  tokenizer: EmbeddingTokenizer,
): CodeUnit[] => {
  const units: CodeUnit[] = [];
  let lineStartOffset = 0;

  while (lineStartOffset < text.length) {
    const newlineIndex = text.indexOf("\n", lineStartOffset);
    const lineEndOffset = newlineIndex < 0 ? text.length : newlineIndex + 1;
    const line = text.slice(lineStartOffset, lineEndOffset);

    if (fitsChunk(line, prefix, targetTokens, tokenizer)) {
      units.push({
        text: line,
        startOffset: lineStartOffset,
        endOffset: lineEndOffset,
      });
    } else {
      units.push(
        ...splitOversizedLine({
          line,
          lineOffset: lineStartOffset,
          prefix,
          targetTokens,
          tokenizer,
        }),
      );
    }

    lineStartOffset = lineEndOffset;
  }

  return units;
};

const renderUnits = (units: CodeUnit[], start: number, end: number) =>
  units
    .slice(start, end)
    .map(({ text }) => text)
    .join("");

const findOverlapStart = (
  units: CodeUnit[],
  start: number,
  end: number,
  overlapTokens: number,
  tokenizer: EmbeddingTokenizer,
) => {
  if (overlapTokens === 0) return end;

  let overlapStart = end;

  for (
    let candidateStart = end - 1;
    candidateStart > start;
    candidateStart -= 1
  ) {
    const overlapText = renderUnits(units, candidateStart, end);

    if (tokenizer.encode(overlapText).length > overlapTokens) break;

    overlapStart = candidateStart;
  }

  return overlapStart;
};

const packCodeUnits = (
  units: CodeUnit[],
  prefix: string,
  targetTokens: number,
  overlapTokens: number,
  tokenizer: EmbeddingTokenizer,
): CodeChunk[] => {
  const chunks: CodeChunk[] = [];
  let start = 0;

  while (start < units.length) {
    let end = start + 1;

    while (
      end < units.length &&
      fitsChunk(
        renderUnits(units, start, end + 1),
        prefix,
        targetTokens,
        tokenizer,
      )
    ) {
      end += 1;
    }

    chunks.push({
      text: renderUnits(units, start, end),
      startOffset: units[start].startOffset,
      endOffset: units[end - 1].endOffset,
    });

    if (end === units.length) break;

    let overlapStart = findOverlapStart(
      units,
      start,
      end,
      overlapTokens,
      tokenizer,
    );

    while (
      overlapStart < end &&
      !fitsChunk(
        renderUnits(units, overlapStart, end + 1),
        prefix,
        targetTokens,
        tokenizer,
      )
    ) {
      overlapStart += 1;
    }

    start = overlapStart > start ? overlapStart : end;
  }

  return chunks;
};

const splitCode = ({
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
}): CodeChunk[] => {
  const units = createCodeUnits(text, prefix, targetTokens, tokenizer);
  const chunks = packCodeUnits(
    units,
    prefix,
    targetTokens,
    overlapTokens,
    tokenizer,
  );
  let previousEndOffset = 0;

  for (const [index, chunk] of chunks.entries()) {
    if (
      chunk.text !== text.slice(chunk.startOffset, chunk.endOffset) ||
      chunk.startOffset > previousEndOffset ||
      chunk.endOffset <= previousEndOffset ||
      !fitsChunk(chunk.text, prefix, targetTokens, tokenizer)
    ) {
      throw new Error("Code fragment violated source fidelity");
    }

    if (index === 0 && chunk.startOffset !== 0) {
      throw new Error("Code fragments must start at source offset zero");
    }

    previousEndOffset = chunk.endOffset;
  }

  if (previousEndOffset !== text.length) {
    throw new Error("Code fragments did not cover the source block");
  }

  return chunks;
};

export { splitCode };
export type { CodeChunk };
