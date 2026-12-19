import type { InternalKnowledgeEvidence } from "../../src/features/ai-answer/services/answer/tools/internal-knowledge/internal-knowledge.types.js";

import type { RetrievalCase } from "./schema.js";

type FactMetric = {
  factId: string;
  candidateAvailable: boolean;
  critical: boolean;
  rank: number | null;
};

type EvidenceMetrics = {
  unsupportedReturns: number;
  relevantReturns: number;
  irrelevantReturns: number;
  unjudgedReturns: number;
  judgmentCoverage: number | null;
  factCoverage: number | null;
  endToEndFactCoverage: number | null;
  criticalFactCoverage: number | null;
  endToEndCriticalFactCoverage: number | null;
  coveredFactCount: number;
  coveredCriticalFactCount: number;
  evidenceFacts: FactMetric[];
  factRecallAt5: number | null;
  factRecallAt10: number | null;
  factNdcgAt5: number | null;
  reciprocalRank: number | null;
  precision: number | null;
};

const scoreEvidence = (
  evalCase: RetrievalCase,
  evidence: InternalKnowledgeEvidence[],
  candidateAvailableFactIds: ReadonlySet<string>,
  supportsSpan: (
    entry: InternalKnowledgeEvidence,
    span: { blockId: string; exactText: string },
  ) => boolean,
  irrelevantSpans: Array<{ blockId: string; exactText: string }> = [],
): EvidenceMetrics => {
  const evidenceFacts = evalCase.requiredFacts.map((fact) => {
    const candidateAvailable = candidateAvailableFactIds.has(fact.factId);

    const index = evidence.findIndex((entry) =>
      fact.evidenceSpans.some((span) => supportsSpan(entry, span)),
    );

    return {
      factId: fact.factId,
      candidateAvailable,
      critical: fact.critical,
      rank: candidateAvailable && index >= 0 ? index + 1 : null,
    };
  });

  const judgedFacts = evidenceFacts.filter(
    ({ candidateAvailable }) => candidateAvailable,
  );

  const recallAt = (limit: number) =>
    judgedFacts.length
      ? judgedFacts.filter(({ rank }) => rank !== null && rank <= limit)
          .length / judgedFacts.length
      : null;

  const relevantEvidenceCount = evidence.filter((entry) =>
    evalCase.requiredFacts.some(
      (fact) =>
        candidateAvailableFactIds.has(fact.factId) &&
        fact.evidenceSpans.some((span) => supportsSpan(entry, span)),
    ),
  ).length;

  const irrelevantEvidenceCount = evidence.filter(
    (entry) =>
      !evalCase.requiredFacts.some(
        (fact) =>
          candidateAvailableFactIds.has(fact.factId) &&
          fact.evidenceSpans.some((span) => supportsSpan(entry, span)),
      ) && irrelevantSpans.some((span) => supportsSpan(entry, span)),
  ).length;

  const coveredFactCount = evidenceFacts.filter(
    ({ candidateAvailable, rank }) => candidateAvailable && rank !== null,
  ).length;
  const coveredCriticalFactCount = evidenceFacts.filter(
    ({ candidateAvailable, critical, rank }) =>
      candidateAvailable && critical && rank !== null,
  ).length;
  const candidateAvailableFacts = evidenceFacts.filter(
    ({ candidateAvailable }) => candidateAvailable,
  );
  const candidateAvailableCriticalFacts = candidateAvailableFacts.filter(
    ({ critical }) => critical,
  );
  const allCriticalFacts = evidenceFacts.filter(({ critical }) => critical);

  const firstRelevantRank = judgedFacts
    .flatMap(({ rank }) => (rank === null ? [] : [rank]))
    .sort((left, right) => left - right)[0];

  const isKnownNegative =
    evalCase.category === "NO_EVIDENCE" ||
    (evalCase.category === "CANDIDATE_MISS" && judgedFacts.length === 0);

  const unsupportedReturns = isKnownNegative ? evidence.length : 0;
  const irrelevantReturns = isKnownNegative ? 0 : irrelevantEvidenceCount;
  const unjudgedReturns = isKnownNegative
    ? 0
    : evidence.length - relevantEvidenceCount - irrelevantReturns;
  const judgedReturnCount = evidence.length - unjudgedReturns;

  return {
    unsupportedReturns,
    relevantReturns: relevantEvidenceCount,
    irrelevantReturns,
    unjudgedReturns,
    judgmentCoverage: evidence.length
      ? judgedReturnCount / evidence.length
      : null,
    factCoverage: recallAt(10),
    endToEndFactCoverage: evalCase.requiredFacts.length
      ? coveredFactCount / evalCase.requiredFacts.length
      : null,
    criticalFactCoverage: candidateAvailableCriticalFacts.length
      ? coveredCriticalFactCount / candidateAvailableCriticalFacts.length
      : null,
    endToEndCriticalFactCoverage: allCriticalFacts.length
      ? coveredCriticalFactCount / allCriticalFacts.length
      : null,
    coveredFactCount,
    coveredCriticalFactCount,
    evidenceFacts,
    factRecallAt5: recallAt(5),
    factRecallAt10: recallAt(10),
    factNdcgAt5: judgedFacts.length
      ? judgedFacts.reduce(
          (sum, { rank }) =>
            sum + (rank !== null && rank <= 5 ? 1 / Math.log2(rank + 1) : 0),
          0,
        ) / judgedFacts.length
      : null,
    reciprocalRank: firstRelevantRank ? 1 / firstRelevantRank : null,
    precision: judgedReturnCount
      ? relevantEvidenceCount / judgedReturnCount
      : null,
  };
};

export { scoreEvidence };
export type { EvidenceMetrics, FactMetric };
