import type { KnowledgeBaseRetrievalCandidate } from "../../../src/features/knowledge-base/services/retrieval/retrieval.types.js";

import type { SourceRetrievalCase } from "./schema.js";

type FactNdcgResult = {
  score: number;
  factRanks: Array<{ factId: string; rank: number | null }>;
};

const calculateFactNdcgAtK = (
  evalCase: Pick<SourceRetrievalCase, "requiredFacts">,
  candidates: Array<Pick<KnowledgeBaseRetrievalCandidate, "chunkId">>,
  sourceBlockIdsByChunkId: Map<string, string[]>,
  limit: number,
): FactNdcgResult => {
  const factRanks = evalCase.requiredFacts.map(({ factId, evidenceGroups }) => {
    const evidenceGroupRanks = evidenceGroups.map((group) => {
      const candidateIndex = candidates
        .slice(0, limit)
        .findIndex((candidate) =>
          (sourceBlockIdsByChunkId.get(candidate.chunkId) ?? []).some((id) =>
            group.includes(id),
          ),
        );

      return candidateIndex < 0 ? null : candidateIndex + 1;
    });

    return {
      factId,
      rank: evidenceGroupRanks.some((rank) => rank === null)
        ? null
        : Math.max(...(evidenceGroupRanks as number[])),
    };
  });
  const discountedGain = factRanks.reduce(
    (total, { rank }) =>
      total + (rank !== null && rank <= limit ? 1 / Math.log2(rank + 1) : 0),
    0,
  );

  return {
    score: discountedGain / evalCase.requiredFacts.length,
    factRanks,
  };
};

export { calculateFactNdcgAtK };
export type { FactNdcgResult };
