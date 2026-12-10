import type { KnowledgeBaseRetrievalCandidate } from "../retrieval.types.js";

import { knowledgeBaseRrfK } from "../knowledge-base-retrieval.shared.js";

const fuseKnowledgeBaseCandidatesByRrf = ({
  branches,
  limit,
  retrievalVersion,
}: {
  branches: Array<{
    name: "dense" | "bm25" | "sparse";
    candidates: KnowledgeBaseRetrievalCandidate[];
  }>;
  limit: number;
  retrievalVersion: string;
}) => {
  const fused = new Map<
    string,
    KnowledgeBaseRetrievalCandidate & {
      score: number;
      diagnostics: NonNullable<KnowledgeBaseRetrievalCandidate["diagnostics"]>;
    }
  >();

  for (const { name, candidates } of branches) {
    candidates.forEach((candidate, index) => {
      const rank = index + 1;
      const current = fused.get(candidate.chunkId) ?? {
        ...candidate,
        score: 0,
        retrievalVersion,
        diagnostics: {},
      };
      current.score += 1 / (knowledgeBaseRrfK + rank);
      const branchDiagnostics = {
        rank,
        score: candidate.score,
      };
      if (name === "dense") current.diagnostics.dense = branchDiagnostics;
      if (name === "bm25") current.diagnostics.bm25 = branchDiagnostics;
      if (name === "sparse") current.diagnostics.sparse = branchDiagnostics;
      current.diagnostics.rrf = {
        k: knowledgeBaseRrfK,
        weights: Object.fromEntries(
          branches.map(({ name: branchName }) => [branchName, 1]),
        ),
      };
      fused.set(candidate.chunkId, current);
    });
  }

  const branchModels = branches
    .map(
      ({ name, candidates }) => `${name}:${candidates[0]?.model ?? "unknown"}`,
    )
    .join("+");
  const branchRepresentations = branches
    .map(
      ({ name, candidates }) =>
        `${name}:${candidates[0]?.representationVersion ?? "unknown"}`,
    )
    .join("+");

  return [...fused.values()]
    .sort(
      (left, right) =>
        right.score - left.score || left.chunkId.localeCompare(right.chunkId),
    )
    .slice(0, limit)
    .map((candidate) => ({
      ...candidate,
      model: branchModels,
      representationVersion: branchRepresentations,
    }));
};

export { fuseKnowledgeBaseCandidatesByRrf };
