import type { EmbeddingTokenizer } from "../../../infrastructure/llm-gateway/utils/embedding-tokenizer.util.js";

type KnowledgeBaseTextChunk = {
  text: string;
};

type KnowledgeBaseTextUnit = {
  text: string;
  separatorBefore: string;
};

type SentenceSegment = {
  segment: string;
};

type SentenceSegmenter = {
  segment: (text: string) => Iterable<SentenceSegment>;
};

type SentenceSegmenterConstructor = new (
  locales: string,
  options: { granularity: "sentence" },
) => SentenceSegmenter;

const segmentSentences = (text: string) => {
  const segmenter = new (
    Intl as typeof Intl & { Segmenter: SentenceSegmenterConstructor }
  ).Segmenter("en", { granularity: "sentence" });

  return Array.from(segmenter.segment(text), ({ segment }) => segment);
};

const fitsChunk = (
  text: string,
  prefix: string,
  targetTokens: number,
  tokenizer: EmbeddingTokenizer,
) => tokenizer.encode(`${prefix}${text}`).length <= targetTokens;

const splitOversizedSentence = (
  sentence: string,
  prefix: string,
  targetTokens: number,
  tokenizer: EmbeddingTokenizer,
): string[] => {
  const sentenceTokens = tokenizer.encode(sentence);
  const parts: string[] = [];
  let start = 0;

  while (start < sentenceTokens.length) {
    let end = Math.min(
      start + targetTokens - tokenizer.encode(prefix).length,
      sentenceTokens.length,
    );

    while (
      end > start &&
      !fitsChunk(
        tokenizer.decode(sentenceTokens.slice(start, end)),
        prefix,
        targetTokens,
        tokenizer,
      )
    ) {
      end -= 1;
    }

    if (end <= start) {
      throw new Error(
        "Knowledge Base sentence cannot fit the chunk token target",
      );
    }

    if (end < sentenceTokens.length) {
      let wordBoundary = end;

      while (
        wordBoundary > start + 1 &&
        !/\s$/.test(tokenizer.decode(sentenceTokens.slice(start, wordBoundary)))
      ) {
        wordBoundary -= 1;
      }

      if (
        /\s$/.test(tokenizer.decode(sentenceTokens.slice(start, wordBoundary)))
      ) {
        end = wordBoundary;
      }
    }

    parts.push(tokenizer.decode(sentenceTokens.slice(start, end)));
    start = end;
  }

  return parts;
};

const renderUnits = (units: KnowledgeBaseTextUnit[]) =>
  units.reduce(
    (text, unit, index) =>
      `${text}${index === 0 ? "" : unit.separatorBefore}${unit.text}`,
    "",
  );

const findOverlapStart = (
  units: KnowledgeBaseTextUnit[],
  start: number,
  end: number,
  overlapTokens: number,
  tokenizer: EmbeddingTokenizer,
) => {
  if (overlapTokens === 0) return end;

  let overlapStart = end;

  for (
    let candidateStart = end - 1;
    candidateStart >= start;
    candidateStart -= 1
  ) {
    const overlapText = renderUnits(units.slice(candidateStart, end));

    if (tokenizer.encode(overlapText).length > overlapTokens) break;

    overlapStart = candidateStart;
  }

  return overlapStart;
};

const packKnowledgeBaseTextUnits = (
  units: KnowledgeBaseTextUnit[],
  prefix: string,
  targetTokens: number,
  overlapTokens: number,
  tokenizer: EmbeddingTokenizer,
  preserveWhitespace = false,
): KnowledgeBaseTextChunk[] => {
  const chunks: KnowledgeBaseTextChunk[] = [];
  let start = 0;

  while (start < units.length) {
    let end = start + 1;

    while (
      end < units.length &&
      fitsChunk(
        renderUnits(units.slice(start, end + 1)),
        prefix,
        targetTokens,
        tokenizer,
      )
    ) {
      end += 1;
    }

    const renderedText = renderUnits(units.slice(start, end));
    const text = preserveWhitespace
      ? renderedText.replace(/^\n+|\n+$/g, "")
      : renderedText.trim();

    if (!text || !fitsChunk(text, prefix, targetTokens, tokenizer)) {
      throw new Error("Knowledge Base prose chunk exceeded its token target");
    }

    chunks.push({ text });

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
        renderUnits(units.slice(overlapStart, end + 1)),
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

const splitKnowledgeBaseProse = ({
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
}): KnowledgeBaseTextChunk[] => {
  const paragraphs = text
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
  const units: KnowledgeBaseTextUnit[] = [];

  paragraphs.forEach((paragraph, paragraphIndex) => {
    const paragraphSeparator = paragraphIndex > 0 ? "\n\n" : "";

    if (fitsChunk(paragraph, prefix, targetTokens, tokenizer)) {
      units.push({ text: paragraph, separatorBefore: paragraphSeparator });
      return;
    }

    let pendingSeparator = paragraphSeparator;

    for (const sentenceSegment of segmentSentences(paragraph)) {
      const sentence = sentenceSegment.trim();

      if (!sentence) {
        pendingSeparator += sentenceSegment;
        continue;
      }

      const leadingWhitespace = sentenceSegment.match(/^\s*/)?.[0] ?? "";
      const separatorBefore = `${pendingSeparator}${leadingWhitespace}`;
      const sentenceParts = fitsChunk(sentence, prefix, targetTokens, tokenizer)
        ? [sentence]
        : splitOversizedSentence(sentence, prefix, targetTokens, tokenizer);

      sentenceParts.forEach((part, partIndex) => {
        units.push({
          text: part,
          separatorBefore: partIndex === 0 ? separatorBefore : "",
        });
      });

      pendingSeparator = sentenceSegment.slice(
        sentenceSegment.trimEnd().length,
      );
    }
  });

  return packKnowledgeBaseTextUnits(
    units,
    prefix,
    targetTokens,
    overlapTokens,
    tokenizer,
  );
};

export { packKnowledgeBaseTextUnits, splitKnowledgeBaseProse };
export type { KnowledgeBaseTextUnit };
