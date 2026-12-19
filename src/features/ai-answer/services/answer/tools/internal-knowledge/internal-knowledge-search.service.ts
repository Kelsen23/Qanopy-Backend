import {
  internalKnowledgeSearchExecutionInputSchema,
  MAX_INTERNAL_KNOWLEDGE_SEARCH_RESULTS,
  type InternalKnowledgeSearchExecutionInput,
} from "../../../../validations/internal-knowledge-search.schema.js";

import type {
  InternalKnowledgeAnswerCandidate,
  InternalKnowledgeEvidence,
  InternalKnowledgePassage,
} from "./internal-knowledge.types.js";

import {
  fuseByReciprocalRank,
  reciprocalRankFusionDefaultK,
} from "../../../../../../shared/retrieval/reciprocal-rank-fusion.util.js";
import llmGateway from "../../../../../../infrastructure/llm-gateway/services/llm-gateway.service.js";
import { getReadyInternalKnowledgeChunks } from "../../../indexing/get-ready-internal-knowledge-chunks.service.js";
import { loadInternalKnowledgeAnswerCandidates } from "./internal-knowledge-source.service.js";
import { scoreRerankerTextPairs } from "../../../../../../infrastructure/retrieval/reranker/reranker.service.js";

type InternalKnowledgeRetrievalMethod =
  | "bm25-v1"
  | "dense-v1"
  | "dense-bm25-rrf-v1"
  | "cross-encoder-v1"
  | "full-answer-v1";

type InternalKnowledgeSearchInput = InternalKnowledgeSearchExecutionInput;

type InternalKnowledgeSearchResult =
  | {
      status: "SEARCH_COMPLETE";
      evidence: InternalKnowledgeEvidence[];
      evidenceTokensUsed: number;
      retrievedAt: string;
      retrievalMethod: InternalKnowledgeRetrievalMethod;
    }
  | {
      status:
        | "INVALID_ARGUMENTS"
        | "NO_RESULTS"
        | "SIMILAR_QUESTIONS_UNAVAILABLE"
        | "BUDGET_EXHAUSTED"
        | "TOKENIZATION_UNAVAILABLE"
        | "RETRIEVAL_UNAVAILABLE";
      message: string;
    };

type InternalKnowledgeSearchDependencies = {
  expandCodeFragments?: boolean;
  loadCandidates: typeof loadInternalKnowledgeAnswerCandidates;
  loadPassages: (candidates: InternalKnowledgeAnswerCandidate[]) => Promise<
    Array<{
      candidate: InternalKnowledgeAnswerCandidate;
      passages: InternalKnowledgePassage[];
    }>
  >;
  embedQuery: (query: string) => Promise<{
    embedding: number[];
    model: string;
  }>;
  rerank: (pairs: Array<[string, string]>) => Promise<number[]>;
  countEvidenceTokens: (
    evidence: readonly InternalKnowledgeEvidence[],
  ) => number;
};

const defaultDependencies: InternalKnowledgeSearchDependencies = {
  loadCandidates: loadInternalKnowledgeAnswerCandidates,
  loadPassages: async (candidates) =>
    Promise.all(
      candidates.map(async (candidate) => ({
        candidate,
        passages: (
          await getReadyInternalKnowledgeChunks(candidate.answer.id)
        ).map((passage) => ({ ...passage, chunkId: String(passage.chunkId) })),
      })),
    ),
  embedQuery: async (query) => {
    const result = await llmGateway.embed({ input: query, inputType: "query" });
    return { embedding: result.embedding, model: result.metadata.model };
  },
  rerank: async (pairs) => (await scoreRerankerTextPairs(pairs)).scores,
  countEvidenceTokens: () => {
    throw new Error("An answer-model token counter is required");
  },
};

const tokenizeBm25 = (text: string) =>
  text.toLocaleLowerCase().match(/[a-z0-9]+(?:[._:/#-][a-z0-9]+)*/g) ?? [];

const scoreBm25 = (query: string, passages: InternalKnowledgePassage[]) => {
  const queryTerms = new Set(tokenizeBm25(query));
  const documents = passages.map((passage) => ({
    passage,
    terms: tokenizeBm25(`${passage.headingPath.join(" ")} ${passage.text}`),
  }));
  const documentFrequency = new Map<string, number>();

  for (const { terms } of documents) {
    for (const term of new Set(terms)) {
      documentFrequency.set(term, (documentFrequency.get(term) ?? 0) + 1);
    }
  }

  const averageLength = documents.length
    ? documents.reduce((sum, { terms }) => sum + terms.length, 0) /
      documents.length
    : 0;

  return documents
    .map(({ passage, terms }) => {
      const frequencies = new Map<string, number>();

      for (const term of terms) {
        frequencies.set(term, (frequencies.get(term) ?? 0) + 1);
      }

      let score = 0;

      for (const term of queryTerms) {
        const frequency = frequencies.get(term) ?? 0;
        const inDocuments = documentFrequency.get(term) ?? 0;

        if (!frequency || !inDocuments) continue;

        const idf = Math.log(
          1 + (documents.length - inDocuments + 0.5) / (inDocuments + 0.5),
        );
        const normalization =
          1.2 * (1 - 0.75 + 0.75 * (terms.length / Math.max(averageLength, 1)));

        score += idf * ((frequency * 2.2) / (frequency + normalization));
      }

      return { passage, score };
    })
    .filter(({ score }) => score > 0);
};

const cosineSimilarity = (left: number[], right: number[]) => {
  if (!left.length || left.length !== right.length) {
    throw new Error("Internal knowledge vectors have inconsistent dimensions");
  }

  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;

  for (let index = 0; index < left.length; index += 1) {
    const leftValue = left[index]!;
    const rightValue = right[index]!;

    if (!Number.isFinite(leftValue) || !Number.isFinite(rightValue)) {
      throw new Error("Internal knowledge vectors contain invalid values");
    }

    dot += leftValue * rightValue;
    leftNorm += leftValue * leftValue;
    rightNorm += rightValue * rightValue;
  }

  return leftNorm && rightNorm ? dot / Math.sqrt(leftNorm * rightNorm) : 0;
};

const fuseRrf = (
  dense: Array<{ passage: InternalKnowledgePassage; score: number }>,
  bm25: Array<{ passage: InternalKnowledgePassage; score: number }>,
) => {
  return fuseByReciprocalRank({
    branches: [
      { name: "dense", candidates: dense },
      { name: "bm25", candidates: bm25 },
    ],
    getCandidateKey: ({ passage }) => passage.chunkId,
    k: reciprocalRankFusionDefaultK,
  }).map(({ candidate, score }) => ({
    passage: candidate.passage,
    score,
  }));
};

const makeEvidence = (
  candidate: InternalKnowledgeAnswerCandidate,
  passage: InternalKnowledgePassage,
  score: number,
  relevanceScore: number,
): InternalKnowledgeEvidence => ({
  questionId: candidate.question.questionId,
  questionVersion: candidate.question.questionVersion,
  aiAnswerId: candidate.answer.id,
  aiAnswerVersion: candidate.answer.aiAnswerVersion,
  chunkId: passage.chunkId,
  chunkIndex: passage.chunkIndex,
  headingPath: passage.headingPath,
  ...(passage.contextChunkIds?.length
    ? { contextChunkIds: passage.contextChunkIds }
    : {}),
  similarQuestionRank: candidate.question.similarQuestionRank,
  similarQuestionScore: candidate.question.similarQuestionScore,
  text: passage.text,
  score,
  ...(score === relevanceScore ? {} : { relevanceScore }),
});

const expandCodeFragmentContext = (
  selected: {
    candidate: InternalKnowledgeAnswerCandidate;
    passage: InternalKnowledgePassage;
    score: number;
  },
  prepared: Array<{
    candidate: InternalKnowledgeAnswerCandidate;
    passage: InternalKnowledgePassage;
  }>,
) => {
  const fragment = selected.passage.codeFragment;

  if (!fragment) return selected;

  const adjacent = prepared
    .filter(
      ({ candidate, passage }) =>
        candidate.answer.id === selected.candidate.answer.id &&
        passage.codeFragment?.blockId === fragment.blockId &&
        Math.abs(passage.codeFragment.fragmentIndex - fragment.fragmentIndex) <=
          1,
    )
    .sort(
      (left, right) =>
        left.passage.codeFragment!.fragmentIndex -
        right.passage.codeFragment!.fragmentIndex,
    );

  if (adjacent.length < 2) return selected;

  let text = adjacent[0]!.passage.text;
  let endOffset = adjacent[0]!.passage.codeFragment!.endOffset;
  const contextChunkIds: string[] =
    adjacent[0]!.passage.chunkId === selected.passage.chunkId
      ? []
      : [adjacent[0]!.passage.chunkId];

  for (const item of adjacent.slice(1)) {
    const itemFragment = item.passage.codeFragment!;

    if (
      itemFragment.startOffset > endOffset ||
      itemFragment.endOffset <= endOffset
    ) {
      continue;
    }

    const overlapLength = endOffset - itemFragment.startOffset;

    text += item.passage.text.slice(overlapLength);
    endOffset = itemFragment.endOffset;

    if (item.passage.chunkId !== selected.passage.chunkId) {
      contextChunkIds.push(item.passage.chunkId);
    }
  }

  if (contextChunkIds.length === 0) return selected;

  return {
    ...selected,
    passage: { ...selected.passage, text, contextChunkIds },
  };
};

const executeInternalKnowledgeSearch = async (
  input: InternalKnowledgeSearchInput,
  dependencies: Partial<InternalKnowledgeSearchDependencies> = {},
): Promise<InternalKnowledgeSearchResult> => {
  const searchDependencies = { ...defaultDependencies, ...dependencies };
  const parsedInput =
    internalKnowledgeSearchExecutionInputSchema.safeParse(input);

  if (!parsedInput.success) {
    return {
      status: "INVALID_ARGUMENTS",
      message: "Invalid internal knowledge search arguments.",
    };
  }

  input = parsedInput.data;

  if (input.remainingEvidenceTokens < 1) {
    return {
      status: "BUDGET_EXHAUSTED",
      message: "The internal knowledge evidence-token budget is exhausted.",
    };
  }

  if (!Number.isFinite(input.relevanceThreshold)) {
    return {
      status: "RETRIEVAL_UNAVAILABLE",
      message: "Internal knowledge relevance threshold is invalid.",
    };
  }

  const resultLimit = input.resultLimit ?? 10;
  if (
    !Number.isSafeInteger(resultLimit) ||
    resultLimit < 1 ||
    resultLimit > MAX_INTERNAL_KNOWLEDGE_SEARCH_RESULTS
  ) {
    return {
      status: "RETRIEVAL_UNAVAILABLE",
      message: "Internal knowledge search result limit is invalid.",
    };
  }

  try {
    const source = await searchDependencies.loadCandidates({
      sourceQuestionId: input.sourceQuestionId,
      sourceQuestionVersion: input.sourceQuestionVersion,
      retrievalVersion: input.retrievalVersion,
    });

    if (source.status === "SIMILAR_QUESTIONS_UNAVAILABLE") {
      return {
        status: source.status,
        message: "Similar Questions are unavailable for the current question.",
      };
    }

    if (source.candidates.length === 0) {
      return {
        status: "NO_RESULTS",
        message: "No eligible Similar Questions have AI answer evidence.",
      };
    }

    const answerCandidates =
      input.retrievalMethod === "full-answer-v1"
        ? []
        : await searchDependencies.loadPassages(source.candidates);

    const prepared = answerCandidates.flatMap(({ candidate, passages }) =>
      passages
        .filter((passage) => passage.text.trim())
        .map((passage) => ({ candidate, passage })),
    );

    if (prepared.length === 0 && input.retrievalMethod !== "full-answer-v1") {
      return {
        status: "NO_RESULTS",
        message: "No candidate answers have usable indexed passages.",
      };
    }

    let ranked: Array<{
      candidate: InternalKnowledgeAnswerCandidate;
      passage: InternalKnowledgePassage;
      score: number;
      relevanceScore: number;
    }>;

    if (input.retrievalMethod === "full-answer-v1") {
      const fullAnswerCandidates = source.candidates.filter(({ answer }) =>
        answer.body.trim(),
      );
      const scores = await searchDependencies.rerank(
        fullAnswerCandidates.map(({ answer }) => [input.query, answer.body]),
      );

      if (
        scores.length !== fullAnswerCandidates.length ||
        scores.some((score) => !Number.isFinite(score))
      ) {
        throw new Error("Cross-encoder returned invalid full-answer scores");
      }
      ranked = fullAnswerCandidates.map((candidate, index) => {
        const score = scores[index]!;

        return {
          candidate,
          passage: {
            chunkId: `answer:${candidate.answer.id}`,
            chunkIndex: 0,
            text: candidate.answer.body,
            headingPath: [],
          },
          score,
          relevanceScore: score,
        };
      });
    } else {
      const candidateAndPassageById = new Map(
        prepared.map(({ candidate, passage }) => {
          const retrievalId = `${candidate.answer.id}::${passage.chunkId}`;
          return [retrievalId, { candidate, passage }];
        }),
      );

      const passages = prepared.map(({ candidate, passage }) => ({
        ...passage,
        chunkId: `${candidate.answer.id}::${passage.chunkId}`,
      }));

      let dense: Array<{ passage: InternalKnowledgePassage; score: number }> =
        [];
      let bm25: Array<{ passage: InternalKnowledgePassage; score: number }> =
        [];

      if (
        input.retrievalMethod === "dense-v1" ||
        input.retrievalMethod === "dense-bm25-rrf-v1"
      ) {
        const queryVector = await searchDependencies.embedQuery(input.query);

        const passageModels = new Set(
          passages.filter(({ vector }) => vector).map(({ model }) => model),
        );

        if (
          passageModels.size > 1 ||
          (passageModels.size === 1 && !passageModels.has(queryVector.model))
        ) {
          throw new Error(
            `Internal knowledge query model ${queryVector.model} does not match passage vectors`,
          );
        }

        if (
          passages.some(
            (passage) =>
              passage.vector &&
              (passage.vector.length !== queryVector.embedding.length ||
                passage.dimensions !== queryVector.embedding.length),
          )
        ) {
          throw new Error(
            "Internal knowledge query and passage embedding dimensions differ",
          );
        }

        dense = passages
          .filter((passage) => passage.vector)
          .map((passage) => ({
            passage,
            score: cosineSimilarity(passage.vector!, queryVector.embedding),
          }))
          .sort((left, right) => right.score - left.score);
      }

      if (
        input.retrievalMethod === "bm25-v1" ||
        input.retrievalMethod === "dense-bm25-rrf-v1"
      ) {
        bm25 = scoreBm25(input.query, passages).sort(
          (left, right) => right.score - left.score,
        );
      }

      if (input.retrievalMethod === "cross-encoder-v1") {
        const scores = await searchDependencies.rerank(
          prepared.map(({ passage }) => [input.query, passage.text]),
        );

        if (
          scores.length !== prepared.length ||
          scores.some((score) => !Number.isFinite(score))
        ) {
          throw new Error("Cross-encoder returned invalid passage scores");
        }

        ranked = prepared.map(({ candidate, passage }, index) => ({
          candidate,
          passage,
          score: scores[index]!,
          relevanceScore: scores[index]!,
        }));
      } else {
        const strategyResults =
          input.retrievalMethod === "dense-v1"
            ? dense
            : input.retrievalMethod === "bm25-v1"
              ? bm25
              : fuseRrf(dense, bm25);
        const denseScoreByPassageId = new Map(
          dense.map(({ passage, score }) => [passage.chunkId, score]),
        );

        ranked = strategyResults.flatMap(({ passage, score }) => {
          const source = candidateAndPassageById.get(passage.chunkId);

          return source
            ? [
                {
                  ...source,
                  score,
                  relevanceScore:
                    input.retrievalMethod === "dense-bm25-rrf-v1"
                      ? (denseScoreByPassageId.get(passage.chunkId) ??
                        Number.NEGATIVE_INFINITY)
                      : score,
                },
              ]
            : [];
        });
      }
    }

    const uniqueByIdentity = new Map<string, (typeof ranked)[number]>();

    for (const result of ranked) {
      const key = `${result.candidate.answer.id}:${result.passage.chunkId}`;
      const current = uniqueByIdentity.get(key);

      if (!current || current.score < result.score) {
        uniqueByIdentity.set(key, result);
      }
    }

    const sorted = [...uniqueByIdentity.values()];

    sorted.sort((left, right) => right.score - left.score);

    const evidence: InternalKnowledgeEvidence[] = [];
    const seenText = new Set<string>();
    let evidenceTokensUsed = 0;

    for (const result of sorted) {
      if (result.relevanceScore < input.relevanceThreshold) continue;

      const expandedResult =
        searchDependencies.expandCodeFragments === false
          ? result
          : expandCodeFragmentContext(result, prepared);
      const normalizedText = expandedResult.passage.text
        .trim()
        .replace(/\s+/g, " ")
        .toLowerCase();

      if (!normalizedText || seenText.has(normalizedText)) continue;

      const candidateEvidence = makeEvidence(
        expandedResult.candidate,
        expandedResult.passage,
        expandedResult.score,
        result.relevanceScore,
      );
      let candidateTokens: number;

      try {
        candidateTokens = searchDependencies.countEvidenceTokens([
          ...evidence,
          candidateEvidence,
        ]);
      } catch {
        return {
          status: "TOKENIZATION_UNAVAILABLE",
          message:
            "Internal knowledge evidence could not be token-counted safely.",
        };
      }

      if (!Number.isSafeInteger(candidateTokens) || candidateTokens < 0) {
        return {
          status: "TOKENIZATION_UNAVAILABLE",
          message: "Internal knowledge evidence token count is invalid.",
        };
      }

      if (candidateTokens > input.remainingEvidenceTokens) continue;

      evidence.push(candidateEvidence);
      evidenceTokensUsed = candidateTokens;
      seenText.add(normalizedText);

      if (evidence.length >= resultLimit) break;
    }

    if (evidence.length === 0) {
      return {
        status: "NO_RESULTS",
        message:
          "No relevant passages fit the remaining evidence-token budget.",
      };
    }

    return {
      status: "SEARCH_COMPLETE",
      evidence,
      evidenceTokensUsed,
      retrievedAt: new Date().toISOString(),
      retrievalMethod: input.retrievalMethod,
    };
  } catch (error) {
    console.error("[Internal knowledge search] Retrieval failed:", error);
    return {
      status: "RETRIEVAL_UNAVAILABLE",
      message: "Internal knowledge search could not be completed.",
    };
  }
};

export { executeInternalKnowledgeSearch };
export type {
  InternalKnowledgeRetrievalMethod,
  InternalKnowledgeSearchDependencies,
  InternalKnowledgeSearchInput,
  InternalKnowledgeSearchResult,
};
