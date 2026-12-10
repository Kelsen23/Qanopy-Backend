type KnowledgeBaseContextChunk = {
  chunkId: string;
  chunkIndex: number;
  text: string;
};

type KnowledgeBaseContextChunkRecord = KnowledgeBaseContextChunk & {
  documentId: string;
  revisionId: string;
  headingPath: string[];
};

type KnowledgeBaseContextExpansionCandidate<TContextChunk> = {
  chunkIndex: number;
  documentId: string;
  revisionId: string;
  headingPath: string[];
  contextChunks: TContextChunk[];
};

const knowledgeBaseContextChunkRadius = 2;

const hasSameHeadingPath = (left: string[], right: string[]) =>
  left.length === right.length &&
  left.every((heading, index) => heading === right[index]);

const attachKnowledgeBaseContextChunks = <
  TContextChunk extends KnowledgeBaseContextChunk,
  TCandidate extends KnowledgeBaseContextExpansionCandidate<TContextChunk>,
>(
  candidates: TCandidate[],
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

export { attachKnowledgeBaseContextChunks, knowledgeBaseContextChunkRadius };
export type { KnowledgeBaseContextChunk, KnowledgeBaseContextChunkRecord };
