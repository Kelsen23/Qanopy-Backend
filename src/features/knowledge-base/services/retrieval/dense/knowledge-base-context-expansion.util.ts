import type {
  KnowledgeBaseRetrievalCandidate,
  KnowledgeBaseRetrievalContextChunk,
} from "../retrieval.types.js";

type KnowledgeBaseContextChunkRecord = KnowledgeBaseRetrievalContextChunk & {
  documentId: string;
  revisionId: string;
  headingPath: string[];
};

const hasSameHeadingPath = (left: string[], right: string[]) =>
  left.length === right.length &&
  left.every((heading, index) => heading === right[index]);

const attachKnowledgeBaseContextChunks = (
  candidates: KnowledgeBaseRetrievalCandidate[],
  contextChunks: KnowledgeBaseContextChunkRecord[],
  radius: number,
) =>
  candidates.map((candidate) => ({
    ...candidate,
    contextChunks: contextChunks
      .filter(
        (contextChunk) =>
          contextChunk.documentId === candidate.documentId &&
          contextChunk.revisionId === candidate.revisionId &&
          contextChunk.chunkIndex !== candidate.chunkIndex &&
          Math.abs(contextChunk.chunkIndex - candidate.chunkIndex) <= radius &&
          hasSameHeadingPath(contextChunk.headingPath, candidate.headingPath),
      )
      .sort((left, right) => left.chunkIndex - right.chunkIndex)
      .map(({ chunkId, chunkIndex, text }) => ({
        chunkId,
        chunkIndex,
        text,
      })),
  }));

export { attachKnowledgeBaseContextChunks };
export type { KnowledgeBaseContextChunkRecord };
