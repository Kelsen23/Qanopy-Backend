import { chunkingJudgeDimensionSchema } from "./schema.js";
import type { ChunkingJudgeInput, ChunkingJudgeResult } from "./schema.js";

const validateChunkingJudgeResult = (
  result: ChunkingJudgeResult,
  input: ChunkingJudgeInput,
) => {
  const sourceBlockIds = new Set(
    input.sourceDocument.blocks.map(({ blockId }) => blockId),
  );
  const chunkIndices = new Set(
    input.chunks.map(({ chunkIndex }) => chunkIndex),
  );

  for (const dimension of chunkingJudgeDimensionSchema.options) {
    const judgment = result.dimensions[dimension];
    for (const chunkIndex of judgment.chunkIndices) {
      if (!chunkIndices.has(chunkIndex)) {
        throw new Error(
          `Chunking eval judge referenced unknown chunk ${chunkIndex} in ${dimension}`,
        );
      }
    }
    for (const sourceBlockId of judgment.sourceBlockIds) {
      if (!sourceBlockIds.has(sourceBlockId)) {
        throw new Error(
          `Chunking eval judge referenced unknown source block ${sourceBlockId} in ${dimension}`,
        );
      }
    }
  }

  const overlapScore = result.dimensions.overlapUsefulness.score;
  const hasMultipleChunks = input.chunks.length > 1;
  if (hasMultipleChunks && overlapScore === null) {
    throw new Error(
      "Chunking eval judge marked overlap usefulness not applicable for a multi-chunk document",
    );
  }
  if (!hasMultipleChunks && overlapScore !== null) {
    throw new Error(
      "Chunking eval judge must mark overlap usefulness not applicable for a document with at most one chunk",
    );
  }

  for (const failure of result.criticalFailures) {
    for (const chunkIndex of failure.chunkIndices) {
      if (!chunkIndices.has(chunkIndex)) {
        throw new Error(
          `Chunking eval judge critical failure referenced unknown chunk ${chunkIndex}`,
        );
      }
    }
    for (const sourceBlockId of failure.sourceBlockIds) {
      if (!sourceBlockIds.has(sourceBlockId)) {
        throw new Error(
          `Chunking eval judge critical failure referenced unknown source block ${sourceBlockId}`,
        );
      }
    }
  }

  const criticalFailureDimensions = new Set(
    result.criticalFailures.map(({ dimension }) => dimension),
  );
  for (const dimension of chunkingJudgeDimensionSchema.options) {
    if (
      result.dimensions[dimension].score === 0 &&
      !criticalFailureDimensions.has(dimension)
    ) {
      throw new Error(
        `Chunking eval judge omitted a critical failure for zero-scored dimension ${dimension}`,
      );
    }
  }

  return result;
};

export { validateChunkingJudgeResult };
