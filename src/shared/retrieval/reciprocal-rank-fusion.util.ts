const reciprocalRankFusionDefaultK = 60;

type ReciprocalRankFusionBranch<Candidate> = {
  name: string;
  candidates: readonly Candidate[];
  weight?: number;
};

type ReciprocalRankFusionResult<Candidate> = {
  candidate: Candidate;
  score: number;
  ranks: Record<string, number>;
  branchCandidates: Record<string, Candidate>;
};

const fuseByReciprocalRank = <Candidate>({
  branches,
  getCandidateKey,
  k = reciprocalRankFusionDefaultK,
}: {
  branches: ReciprocalRankFusionBranch<Candidate>[];
  getCandidateKey: (candidate: Candidate) => string;
  k?: number;
}): ReciprocalRankFusionResult<Candidate>[] => {
  const fused = new Map<string, ReciprocalRankFusionResult<Candidate>>();

  for (const branch of branches) {
    branch.candidates.forEach((candidate, index) => {
      const key = getCandidateKey(candidate);
      const current = fused.get(key) ?? {
        candidate,
        score: 0,
        ranks: {},
        branchCandidates: {},
      };
      const rank = index + 1;

      current.score += (branch.weight ?? 1) / (k + rank);
      current.ranks[branch.name] = rank;
      current.branchCandidates[branch.name] = candidate;
      fused.set(key, current);
    });
  }

  return [...fused.values()].sort((left, right) => right.score - left.score);
};

export { fuseByReciprocalRank, reciprocalRankFusionDefaultK };
export type { ReciprocalRankFusionBranch, ReciprocalRankFusionResult };
