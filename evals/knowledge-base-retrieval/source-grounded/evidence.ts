import type { SourceDocument } from "./schema.js";

const normalizeSourceText = (text: string) =>
  text.toLowerCase().replace(/\s+/g, " ").trim();

const getSourceBlockIdsForChunk = (
  document: Pick<SourceDocument, "blocks">,
  headingPath: string[],
  text: string,
) => {
  const normalizedChunk = normalizeSourceText(text);

  return document.blocks
    .filter((block) => {
      if (JSON.stringify(block.headingPath) !== JSON.stringify(headingPath)) {
        return false;
      }

      return normalizedChunk.includes(normalizeSourceText(block.text));
    })
    .map(({ blockId }) => blockId);
};

export { getSourceBlockIdsForChunk };
