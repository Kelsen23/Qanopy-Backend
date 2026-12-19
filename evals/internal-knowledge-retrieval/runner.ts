import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

import type {
  InternalKnowledgeAnswerCandidate,
  InternalKnowledgeEvidence,
  InternalKnowledgePassage,
} from "../../src/features/ai-answer/services/answer/tools/internal-knowledge/internal-knowledge.types.js";
import type { InternalKnowledgeRetrievalMethod } from "../../src/features/ai-answer/services/answer/tools/internal-knowledge/internal-knowledge-search.service.js";
import type { RetrievalCase } from "./schema.js";

import {
  createInternalKnowledgeStructureAwareChunks,
  parseInternalKnowledgeAnswerBlocks,
} from "../../src/features/ai-answer/services/indexing/internal-knowledge-chunking.service.js";
import { executeInternalKnowledgeSearch } from "../../src/features/ai-answer/services/answer/tools/internal-knowledge/internal-knowledge-search.service.js";
import { aiAnswerSimilarQuestionResultLimit } from "../../src/features/question/services/similar-questions/similar-questions.shared.js";
import { scoreRerankerTextPairs } from "../../src/infrastructure/retrieval/reranker/reranker.service.js";
import llmGateway from "../../src/infrastructure/llm-gateway/services/llm-gateway.service.js";
import rerankerConfig from "../../src/infrastructure/retrieval/reranker/reranker.config.js";

import internalKnowledgeIndexConfig from "../../src/features/ai-answer/config/internal-knowledge-index.config.js";
import aiAnswerRetrievalLimits from "../../src/features/ai-answer/config/ai-answer-retrieval.config.js";
import { getLlmFeatureRoute } from "../../src/infrastructure/llm-gateway/llm-gateway.config.js";

import { loadEmbeddingTokenizer } from "../../src/infrastructure/llm-gateway/utils/embedding-tokenizer.util.js";
import {
  datasets,
  getCaseFilename,
  retrievalMethods,
  type Dataset,
} from "./config.js";
import { loadCases, loadCorpus, validateCases } from "./load.js";
import { scoreEvidence, type EvidenceMetrics } from "./metrics.js";
import { createDenseEmbeddingCache } from "../shared/dense-embedding-cache.js";
import { getCodeRevisionMetadata } from "../shared/reproducibility.js";

type RawMethodResult = {
  method: InternalKnowledgeRetrievalMethod;
  status: string;
  evidence: InternalKnowledgeEvidence[];
  queryEmbeddingCacheHit: boolean | null;
  queryEmbeddingLatencyMs: number;
  retrievalLatencyMs: number;
  latencyMs: number;
  onlineLatencyMs: number | null;
  evidenceWithoutContextExpansion: InternalKnowledgeEvidence[] | null;
  retrievalLatencyWithoutContextExpansionMs: number | null;
};

type RawCaseResult = {
  evalCase: RetrievalCase;
  candidateAvailableFactIds: string[];
  candidateMissedFactIds: string[];
  candidateSourceTokens: number;
  results: RawMethodResult[];
};

type ContextBudgetResult = {
  budgetTokens: number;
  returnedSourceTokens: number;
  serializedEvidenceTokens: number;
  serializedResponseTokens: number;
  compressionRatio: number | null;
  candidatePoolFactCoverage: number | null;
  conditionalFactCoverage: number | null;
  endToEndFactCoverage: number | null;
  criticalFactCoverage: number | null;
  endToEndCriticalFactCoverage: number | null;
  relevantEvidenceReturns: number;
  irrelevantEvidenceReturns: number;
  unjudgedEvidenceReturns: number;
  unsupportedEvidenceReturns: number;
  irrelevantContextRate: number | null;
  evidenceFactsPer1000Tokens: number | null;
  criticalFactsPer1000Tokens: number | null;
  provenanceCompleteReturns: number;
  sourceCitationReturns: number;
};

type ContextExpansionResult = {
  eligible: boolean;
  evidenceFactIdsWithoutExpansion: string[];
  evidenceFactIdsWithExpansion: string[];
  recoveredFactIds: string[];
  criticalFactIdsRecovered: string[];
  sourceTokensWithoutExpansion: number;
  sourceTokensWithExpansion: number;
  addedSourceTokens: number;
  irrelevantContextRateWithoutExpansion: number | null;
  irrelevantContextRateWithExpansion: number | null;
  exactDuplicateEvidenceRateWithoutExpansion: number | null;
  exactDuplicateEvidenceRateWithExpansion: number | null;
  expansionChunkReferences: number;
  sourceFidelityFailures: number;
  provenanceCompleteReturns: number;
  retrievalLatencyWithoutExpansionMs: number;
};

type MethodResult = Omit<
  RawMethodResult,
  | "evidenceWithoutContextExpansion"
  | "retrievalLatencyWithoutContextExpansionMs"
> &
  EvidenceMetrics & {
    evidenceTokensUsed: number;
    candidateSourceTokens: number;
    returnedSourceTokens: number;
    serializedResponseTokens: number;
    compressionRatio: number | null;
    irrelevantContextRate: number | null;
    provenanceCompleteReturns: number;
    sourceCitationReturns: number;
    contextBudgetComparisons: ContextBudgetResult[];
    contextExpansion: ContextExpansionResult | null;
  };

type CaseResult = {
  caseId: string;
  description: string;
  tags: string[];
  category: RetrievalCase["category"];
  query: string;
  sourceQuestionId: string;
  sourceQuestionVersion: number;
  candidateRetrievalVersion: string;
  candidateEdges: RetrievalCase["candidateEdges"];
  candidatePoolSize: number;
  candidateMiss: boolean;
  candidateAvailableFactIds: string[];
  candidateMissedFactIds: string[];
  candidateFactCoverage: number | null;
  candidateAvailableCriticalFactIds: string[];
  candidateMissedCriticalFactIds: string[];
  requiredFacts: RetrievalCase["requiredFacts"];
  irrelevantEvidenceSpans: RetrievalCase["irrelevantEvidenceSpans"];
  results: MethodResult[];
};

const baseDirectory = fileURLToPath(new URL(".", import.meta.url));

const selectEvidenceWithinBudget = (
  rankedEvidence: InternalKnowledgeEvidence[],
  threshold: number,
  tokenBudget: number,
  countTokens: (evidence: readonly InternalKnowledgeEvidence[]) => number,
) => {
  const evidence: InternalKnowledgeEvidence[] = [];

  for (const item of rankedEvidence) {
    const relevanceScore = item.relevanceScore ?? item.score;

    if (relevanceScore < threshold) {
      continue;
    }

    const proposed = [...evidence, item];

    if (countTokens(proposed) > tokenBudget) {
      continue;
    }

    evidence.push(item);

    if (evidence.length === 10) {
      break;
    }
  }

  const evidenceTokensUsed = evidence.length ? countTokens(evidence) : 0;

  return {
    evidence,
    evidenceTokensUsed,
  };
};

const calculateIrrelevantContextRate = (
  evalCase: RetrievalCase,
  evidence: InternalKnowledgeEvidence[],
  supportsSpan: (
    entry: InternalKnowledgeEvidence,
    span: { blockId: string; exactText: string },
  ) => boolean,
  countTokens: (text: string) => number,
) => {
  if (evalCase.irrelevantEvidenceSpans.length === 0) {
    return null;
  }

  const returnedSourceTokens = evidence.reduce(
    (total, item) => total + countTokens(item.text),
    0,
  );
  const knownIrrelevantTokens = evalCase.irrelevantEvidenceSpans
    .filter((span) => evidence.some((item) => supportsSpan(item, span)))
    .reduce((total, span) => total + countTokens(span.exactText), 0);

  return returnedSourceTokens
    ? knownIrrelevantTokens / returnedSourceTokens
    : 0;
};

const getCoveredFactIds = (metrics: EvidenceMetrics) =>
  metrics.evidenceFacts
    .filter(
      ({ candidateAvailable, rank }) => candidateAvailable && rank !== null,
    )
    .map(({ factId }) => factId);

const getExactDuplicateRate = (evidence: InternalKnowledgeEvidence[]) => {
  if (evidence.length === 0) {
    return null;
  }

  const uniqueTexts = new Set(
    evidence.map(({ text }) => text.trim().replace(/\s+/g, " ").toLowerCase()),
  );

  return (evidence.length - uniqueTexts.size) / evidence.length;
};

const isOrderedSourceExcerpt = (sourceText: string, excerpt: string) => {
  const sourceLines = sourceText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const excerptLines = excerpt
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  let sourceLineIndex = -1;

  for (const excerptLine of excerptLines) {
    sourceLineIndex = sourceLines.indexOf(excerptLine, sourceLineIndex + 1);

    if (sourceLineIndex < 0) {
      return false;
    }
  }

  return excerptLines.length > 0;
};

const getArgumentValue = (args: string[], name: string, fallback: string) => {
  const index = args.findIndex(
    (arg) => arg === name || arg.startsWith(`${name}=`),
  );

  if (index < 0) {
    return fallback;
  }

  const arg = args[index]!;

  const value = arg.includes("=")
    ? arg.slice(arg.indexOf("=") + 1)
    : args[index + 1];

  if (!value || value.startsWith("--")) {
    throw new Error(`Missing value for ${name}`);
  }

  return value;
};

const runInternalKnowledgeRetrievalEval = async () => {
  const args = process.argv.slice(2);

  if (args.includes("--help")) {
    console.log(
      "Usage: npm run eval:internal-knowledge-retrieval -- [--dataset dev|holdout|regression] [--method <method>] [--thresholds-file <path>] [--embedding-cache-dir <path>] [--validate-only] [--diagnostic-unthresholded]",
    );

    return;
  }

  const dataset = getArgumentValue(args, "--dataset", "dev") as Dataset;

  if (!datasets.includes(dataset)) {
    throw new Error("--dataset must be dev, holdout, or regression");
  }

  const selectedMethod = getArgumentValue(args, "--method", "all");

  const methods =
    selectedMethod === "all"
      ? retrievalMethods
      : retrievalMethods.filter((method) => method === selectedMethod);

  if (!methods.length) {
    throw new Error(`Unknown retrieval method: ${selectedMethod}`);
  }

  const isUnthresholdedRrfDiagnostic = args.includes(
    "--diagnostic-unthresholded",
  );

  if (
    isUnthresholdedRrfDiagnostic &&
    (dataset !== "dev" || selectedMethod !== "dense-bm25-rrf-v1")
  ) {
    throw new Error(
      "--diagnostic-unthresholded requires --dataset dev --method dense-bm25-rrf-v1",
    );
  }

  const thresholdsFileOverride = getArgumentValue(
    args,
    "--thresholds-file",
    "",
  );

  if (selectedMethod === "all" && thresholdsFileOverride) {
    throw new Error("--thresholds-file can only be used with one --method");
  }

  const embeddingCacheDirectory = resolve(
    getArgumentValue(
      args,
      "--embedding-cache-dir",
      `${baseDirectory}/../../.eval-results/internal-knowledge-retrieval/cache/dense-v1`,
    ),
  );

  const corpusPath = `${baseDirectory}/corpus.v1.jsonl`;
  const casesPath = `${baseDirectory}/${getCaseFilename(dataset)}`;

  const [corpus, cases, corpusText, casesText] = await Promise.all([
    loadCorpus(corpusPath),
    loadCases(casesPath),
    readFile(corpusPath, "utf8"),
    readFile(casesPath, "utf8"),
  ]);

  validateCases(cases, corpus);

  if (args.includes("--validate-only")) {
    const candidateMissCount = cases.filter(
      ({ category }) => category === "CANDIDATE_MISS",
    ).length;
    const noEvidenceCount = cases.filter(
      ({ category }) => category === "NO_EVIDENCE",
    ).length;

    console.log(
      `Validated ${dataset}: ${corpus.length} answer fixtures, ${cases.length} cases, ${candidateMissCount} candidate misses, ${noEvidenceCount} no-evidence cases`,
    );

    return;
  }

  const corpusSha256 = createHash("sha256").update(corpusText).digest("hex");
  const casesSha256 = createHash("sha256").update(casesText).digest("hex");

  let frozenThresholds:
    | Record<InternalKnowledgeRetrievalMethod, number>
    | undefined;

  if (dataset !== "dev" && !isUnthresholdedRrfDiagnostic) {
    const entries = await Promise.all(
      methods.map(async (method) => {
        const thresholdsFile =
          thresholdsFileOverride ||
          `${baseDirectory}/../../.eval-results/internal-knowledge-retrieval/dev/${method}/thresholds.v1.json`;
        const calibration = JSON.parse(
          await readFile(thresholdsFile, "utf8"),
        ) as {
          metadata?: {
            dataset?: string;
            method?: string;
            corpusSha256?: string;
          };
          threshold?: number;
        };

        if (
          calibration.metadata?.dataset !== "dev" ||
          calibration.metadata.method !== method
        ) {
          throw new Error(
            `Frozen ${method} threshold must come from its dev calibration`,
          );
        }
        if (calibration.metadata.corpusSha256 !== corpusSha256) {
          throw new Error(
            `Frozen ${method} threshold was calibrated against a different corpus`,
          );
        }
        if (
          typeof calibration.threshold !== "number" ||
          !Number.isFinite(calibration.threshold)
        ) {
          throw new Error(`Frozen calibration is missing ${method} threshold`);
        }
        return [method, calibration.threshold] as const;
      }),
    );

    frozenThresholds = Object.fromEntries(entries) as Record<
      InternalKnowledgeRetrievalMethod,
      number
    >;
  }

  const tokenizer = await loadEmbeddingTokenizer();

  const evidenceTokenBudget =
    aiAnswerRetrievalLimits.sources.INTERNAL_KNOWLEDGE.maxEvidenceTokens;

  const countEvidenceTokens = (
    evidence: readonly InternalKnowledgeEvidence[],
  ) => tokenizer.encode(JSON.stringify(evidence)).length;

  const settings = {
    chunkTargetTokens: internalKnowledgeIndexConfig.chunkTargetTokens,
    chunkOverlapTokens: internalKnowledgeIndexConfig.chunkOverlapTokens,
  };

  const route = getLlmFeatureRoute("embeddings").primary;

  const corpusFixtureTokenCounts = corpus.map((fixture) => ({
    questionId: fixture.questionId,
    sourceQuestionId: fixture.sourceQuestionId ?? null,
    tokens: tokenizer.encode(fixture.body).length,
  }));

  const embeddingCache = await createDenseEmbeddingCache({
    directory: embeddingCacheDirectory,
  });

  const embeddingMetadata: unknown[] = [];

  const indexed = corpus.map((fixture) => {
    const blocks = parseInternalKnowledgeAnswerBlocks(fixture.body);

    const chunks = createInternalKnowledgeStructureAwareChunks({
      questionTitle: fixture.title,
      answerBody: fixture.body,
      tokenizer,
      settings,
    });

    const passages = chunks.map((chunk): InternalKnowledgePassage => {
      const chunkId = `${fixture.answerId}:chunk-${chunk.chunkIndex}`;
      return {
        chunkId,
        chunkIndex: chunk.chunkIndex,
        text: chunk.text,
        headingPath: chunk.headingPath,
        ...(chunk.codeFragment ? { codeFragment: chunk.codeFragment } : {}),
      };
    });

    return {
      fixture,
      blocks,
      passages,
      embeddingInputByChunkId: new Map(
        chunks.map((chunk) => [
          `${fixture.answerId}:chunk-${chunk.chunkIndex}`,
          chunk.embeddingInput,
        ]),
      ),
    };
  });

  const denseMethods = methods.some(
    (method) => method === "dense-v1" || method === "dense-bm25-rrf-v1",
  );

  if (denseMethods) {
    const passageSources = indexed.flatMap((item) =>
      item.passages.map((passage) => ({ item, passage })),
    );
    const vectors = await embeddingCache.embed({
      inputs: passageSources.map(
        ({ item, passage }) =>
          item.embeddingInputByChunkId.get(passage.chunkId)!,
      ),
      provider: route.provider,
      model: route.model,
      inputType: "document",
      embedBatch: async (inputs) => {
        const embeddings: number[][] = [];
        for (let start = 0; start < inputs.length; start += 64) {
          const result = await llmGateway.embedBatch({
            input: inputs.slice(start, start + 64),
            inputType: "document",
          });
          embeddingMetadata.push(result.metadata);
          embeddings.push(...result.embeddings);
        }
        return embeddings;
      },
    });
    passageSources.forEach(({ passage }, index) =>
      Object.assign(passage, {
        vector: vectors[index],
        model: route.model,
        dimensions: vectors[index]?.length,
      }),
    );
  }

  const usesReranker = methods.some(
    (method) => method === "cross-encoder-v1" || method === "full-answer-v1",
  );
  let rerankerWarmupLatencyMs: number | null = null;

  if (usesReranker) {
    const startedAt = performance.now();
    await scoreRerankerTextPairs([["retrieval evaluation warmup", "warmup"]]);
    rerankerWarmupLatencyMs = performance.now() - startedAt;
  }

  const queryVectorsByQuery = new Map<string, number[]>();
  const queryEmbeddingLatencyByQuery = new Map<string, number>();
  const queryEmbeddingCacheHitByQuery = new Map<string, boolean>();

  if (denseMethods) {
    for (const evalCase of cases) {
      if (queryVectorsByQuery.has(evalCase.query)) {
        continue;
      }

      const startedAt = performance.now();
      const cacheStatsBefore = embeddingCache.getStats();

      const vectors = await embeddingCache.embed({
        inputs: [evalCase.query],
        provider: route.provider,
        model: route.model,
        inputType: "query",
        embedBatch: async (inputs) => {
          const result = await llmGateway.embedBatch({
            input: inputs,
            inputType: "query",
          });
          embeddingMetadata.push(result.metadata);
          return result.embeddings;
        },
      });

      queryVectorsByQuery.set(evalCase.query, vectors[0] ?? []);
      queryEmbeddingLatencyByQuery.set(
        evalCase.query,
        performance.now() - startedAt,
      );
      const cacheStatsAfter = embeddingCache.getStats();

      queryEmbeddingCacheHitByQuery.set(
        evalCase.query,
        cacheStatsAfter.cacheHits > cacheStatsBefore.cacheHits,
      );
    }
  }

  const rawCaseResults: RawCaseResult[] = [];

  for (const evalCase of cases) {
    const fixtureCandidates = evalCase.candidateEdges.flatMap((edge) => {
      const { questionId, questionVersion, rank, score } = edge;
      const item = indexed.find(
        ({ fixture }) => fixture.questionId === questionId,
      );

      if (!item) {
        throw new Error(
          `${evalCase.id} references unknown candidate ${questionId}`,
        );
      }

      if (item.fixture.questionVersion !== questionVersion) {
        throw new Error(
          `${evalCase.id} has a stale candidate version for ${questionId}`,
        );
      }

      return [
        {
          item,
          candidate: {
            question: {
              questionId,
              questionVersion,
              similarQuestionRank: rank,
              similarQuestionScore: score,
            },
            answer: {
              id: item.fixture.answerId,
              questionId,
              questionVersion: item.fixture.questionVersion,
              aiAnswerVersion: item.fixture.answerVersion,
              body: item.fixture.body,
            },
          } satisfies InternalKnowledgeAnswerCandidate,
        },
      ];
    });

    const candidateAvailableFactIds = evalCase.requiredFacts
      .filter((fact) =>
        fact.evidenceSpans.some((span) =>
          fixtureCandidates.some(({ item }) =>
            item.blocks.some(
              (block) =>
                block.blockId === span.blockId &&
                block.text.includes(span.exactText),
            ),
          ),
        ),
      )
      .map(({ factId }) => factId);

    const candidateAvailableFactIdSet = new Set(candidateAvailableFactIds);
    const candidateMissedFactIds = evalCase.requiredFacts
      .filter(({ factId }) => !candidateAvailableFactIdSet.has(factId))
      .map(({ factId }) => factId);

    const candidateAvailableCriticalFactIds = evalCase.requiredFacts
      .filter(
        ({ factId, critical }) =>
          critical && candidateAvailableFactIdSet.has(factId),
      )
      .map(({ factId }) => factId);
    const candidateAvailableCriticalFactIdSet = new Set(
      candidateAvailableCriticalFactIds,
    );
    const candidateMissedCriticalFactIds = evalCase.requiredFacts
      .filter(
        ({ factId, critical }) =>
          critical && !candidateAvailableCriticalFactIdSet.has(factId),
      )
      .map(({ factId }) => factId);
    const candidateSourceTokens = fixtureCandidates.reduce(
      (total, { item }) => total + tokenizer.encode(item.fixture.body).length,
      0,
    );
    const hasExpandableCodeFragments = fixtureCandidates.some(({ item }) =>
      item.passages.some(({ codeFragment }) => codeFragment),
    );

    const methodResults: RawMethodResult[] = [];

    for (const method of methods) {
      const usesQueryEmbedding =
        method === "dense-v1" || method === "dense-bm25-rrf-v1";

      const queryEmbeddingLatencyMs = usesQueryEmbedding
        ? (queryEmbeddingLatencyByQuery.get(evalCase.query) ?? 0)
        : 0;
      const queryVector = usesQueryEmbedding
        ? (queryVectorsByQuery.get(evalCase.query) ?? [])
        : [];

      const runSearch = async (expandCodeFragments: boolean) => {
        const serviceStartedAt = performance.now();
        const result = await executeInternalKnowledgeSearch(
          {
            query: evalCase.query,
            sourceQuestionId: evalCase.sourceQuestionId,
            sourceQuestionVersion: evalCase.sourceQuestionVersion,
            retrievalVersion: evalCase.candidateRetrievalVersion,
            retrievalMethod: method,
            relevanceThreshold: -Number.MAX_VALUE,
            remainingEvidenceTokens: evidenceTokenBudget,
            resultLimit: 10,
          },
          {
            expandCodeFragments,
            loadCandidates: async () => ({
              status: "READY",
              candidates: fixtureCandidates.map(({ candidate }) => candidate),
            }),
            loadPassages: async () =>
              fixtureCandidates.map(({ item, candidate }) => ({
                candidate,
                passages: item.passages,
              })),
            embedQuery: async () => ({
              embedding: queryVector,
              model: route.model,
            }),
            rerank: async (pairs) =>
              (await scoreRerankerTextPairs(pairs)).scores,
            countEvidenceTokens,
          },
        );

        return {
          result,
          retrievalLatencyMs: performance.now() - serviceStartedAt,
        };
      };

      const expandedSearch = await runSearch(true);
      let evidenceWithoutContextExpansion: InternalKnowledgeEvidence[] | null =
        null;
      let retrievalLatencyWithoutContextExpansionMs: number | null = null;

      if (hasExpandableCodeFragments && method !== "full-answer-v1") {
        const unexpandedSearch = await runSearch(false);
        evidenceWithoutContextExpansion =
          unexpandedSearch.result.status === "SEARCH_COMPLETE"
            ? unexpandedSearch.result.evidence
            : [];
        retrievalLatencyWithoutContextExpansionMs =
          unexpandedSearch.retrievalLatencyMs;
      }

      const { result } = expandedSearch;
      const retrievalLatencyMs = expandedSearch.retrievalLatencyMs;
      const latencyMs = queryEmbeddingLatencyMs + retrievalLatencyMs;
      const queryEmbeddingCacheHit = usesQueryEmbedding
        ? (queryEmbeddingCacheHitByQuery.get(evalCase.query) ?? null)
        : null;

      const evidence =
        result.status === "SEARCH_COMPLETE" ? result.evidence : [];
      methodResults.push({
        method,
        status: result.status,
        queryEmbeddingCacheHit,
        queryEmbeddingLatencyMs,
        retrievalLatencyMs,
        latencyMs,
        onlineLatencyMs: queryEmbeddingCacheHit === true ? null : latencyMs,
        evidence,
        evidenceWithoutContextExpansion,
        retrievalLatencyWithoutContextExpansionMs,
      });
    }

    rawCaseResults.push({
      evalCase,
      candidateAvailableFactIds,
      candidateMissedFactIds,
      candidateSourceTokens,
      results: methodResults,
    });
  }

  const supportsFactSpan = (
    entry: InternalKnowledgeEvidence,
    span: { blockId: string; exactText: string },
  ) => {
    const item = indexed.find(
      ({ fixture }) => fixture.answerId === entry.aiAnswerId,
    );

    const sourceBlock = item?.blocks.find(
      ({ blockId }) => blockId === span.blockId,
    );

    return Boolean(
      item?.fixture.questionId === entry.questionId &&
        sourceBlock?.text.includes(span.exactText) &&
        entry.text.includes(span.exactText),
    );
  };

  const thresholds: Record<string, number> = {};

  if (isUnthresholdedRrfDiagnostic) {
    thresholds["dense-bm25-rrf-v1"] = -Number.MAX_VALUE;
  } else if (dataset === "dev") {
    for (const method of methods) {
      const outputs = rawCaseResults.flatMap((item) =>
        item.results
          .filter((result) => result.method === method)
          .map((result) => ({
            evalCase: item.evalCase,
            candidateAvailableFactIds: item.candidateAvailableFactIds,
            evidence: result.evidence,
          })),
      );
      const scores = [
        ...new Set(
          outputs.flatMap(({ evidence }) =>
            evidence.map(
              ({ score, relevanceScore }) => relevanceScore ?? score,
            ),
          ),
        ),
      ];
      const maximumScore = scores.length ? Math.max(...scores) : 0;
      const thresholdCandidates = scores.length
        ? [
            ...scores,
            maximumScore + Math.max(1e-9, Math.abs(maximumScore) * 1e-9),
          ]
        : [0];
      let best = {
        threshold: thresholdCandidates[0]!,
        unsupportedReturns: Number.POSITIVE_INFINITY,
        coveredFacts: -1,
      };

      for (const threshold of thresholdCandidates) {
        let unsupportedReturns = 0;
        let coveredFacts = 0;
        for (const output of outputs) {
          const { evidence } = selectEvidenceWithinBudget(
            output.evidence,
            threshold,
            evidenceTokenBudget,
            countEvidenceTokens,
          );
          const metrics = scoreEvidence(
            output.evalCase,
            evidence,
            new Set(output.candidateAvailableFactIds),
            supportsFactSpan,
          );

          unsupportedReturns += metrics.unsupportedReturns;
          if (output.evalCase.category === "ANSWERABLE") {
            coveredFacts += metrics.evidenceFacts.filter(
              ({ rank }) => rank !== null,
            ).length;
          }
        }

        if (
          unsupportedReturns < best.unsupportedReturns ||
          (unsupportedReturns === best.unsupportedReturns &&
            coveredFacts > best.coveredFacts) ||
          (unsupportedReturns === best.unsupportedReturns &&
            coveredFacts === best.coveredFacts &&
            threshold > best.threshold)
        ) {
          best = { threshold, unsupportedReturns, coveredFacts };
        }
      }
      thresholds[method] = best.threshold;
    }

    for (const method of methods) {
      const calibrationDirectory = fileURLToPath(
        new URL(
          `../../.eval-results/internal-knowledge-retrieval/dev/${method}`,
          import.meta.url,
        ),
      );
      await mkdir(calibrationDirectory, { recursive: true });
      await writeFile(
        `${calibrationDirectory}/thresholds.v1.json`,
        `${JSON.stringify(
          {
            metadata: {
              dataset: "dev",
              method,
              corpusSha256,
              casesSha256,
              calibratedAt: new Date().toISOString(),
              objective:
                "Minimize unsupported evidence returns, then maximize covered required facts; ties choose the higher threshold.",
            },
            threshold: thresholds[method],
          },
          null,
          2,
        )}\n`,
        "utf8",
      );
    }
  } else {
    Object.assign(thresholds, frozenThresholds);
  }

  const contextTokenBudgets = [512, 1024, 2048, evidenceTokenBudget]
    .filter(
      (budget, index, budgets) =>
        budget > 0 &&
        budget <= evidenceTokenBudget &&
        budgets.indexOf(budget) === index,
    )
    .sort((left, right) => left - right);

  const caseResults: CaseResult[] = rawCaseResults.map((rawCase) => {
    const {
      evalCase,
      candidateAvailableFactIds,
      candidateMissedFactIds,
      candidateSourceTokens,
      results,
    } = rawCase;
    const candidateAvailableFactIdSet = new Set(candidateAvailableFactIds);
    const candidateAvailableCriticalFactIds = evalCase.requiredFacts
      .filter(
        ({ factId, critical }) =>
          critical && candidateAvailableFactIdSet.has(factId),
      )
      .map(({ factId }) => factId);
    const candidateMissedCriticalFactIds = evalCase.requiredFacts
      .filter(
        ({ factId, critical }) =>
          critical && !candidateAvailableFactIdSet.has(factId),
      )
      .map(({ factId }) => factId);

    const scoredResults = results.map((rawResult) => {
      const threshold = thresholds[rawResult.method];

      const contextBudgetComparisons = contextTokenBudgets.map(
        (budgetTokens) => {
          const { evidence, evidenceTokensUsed } = selectEvidenceWithinBudget(
            rawResult.evidence,
            threshold,
            budgetTokens,
            countEvidenceTokens,
          );
          const metrics = scoreEvidence(
            evalCase,
            evidence,
            candidateAvailableFactIdSet,
            supportsFactSpan,
            evalCase.irrelevantEvidenceSpans,
          );
          const returnedSourceTokens = evidence.reduce(
            (total, item) => total + tokenizer.encode(item.text).length,
            0,
          );
          const response = evidence.length
            ? {
                status: "SEARCH_COMPLETE",
                evidence,
                evidenceTokensUsed,
                retrievedAt: "2026-01-01T00:00:00.000Z",
                retrievalMethod: rawResult.method,
              }
            : {
                status: "NO_RESULTS",
                message:
                  "No relevant passages fit the remaining evidence-token budget.",
              };
          const serializedResponseTokens = tokenizer.encode(
            JSON.stringify(response),
          ).length;
          const provenanceCompleteReturns = evidence.filter(
            (item) =>
              Boolean(item.questionId) &&
              Number.isInteger(item.questionVersion) &&
              Boolean(item.aiAnswerId) &&
              Number.isInteger(item.aiAnswerVersion) &&
              Boolean(item.chunkId) &&
              Number.isInteger(item.chunkIndex) &&
              Number.isInteger(item.similarQuestionRank) &&
              Number.isFinite(item.similarQuestionScore),
          ).length;
          const sourceCitationReturns = evidence.filter((item) =>
            /https?:\/\//i.test(item.text),
          ).length;
          const candidatePoolFactCoverage = evalCase.requiredFacts.length
            ? candidateAvailableFactIds.length / evalCase.requiredFacts.length
            : null;

          return {
            budgetTokens,
            returnedSourceTokens,
            serializedEvidenceTokens: evidenceTokensUsed,
            serializedResponseTokens,
            compressionRatio: candidateSourceTokens
              ? returnedSourceTokens / candidateSourceTokens
              : null,
            candidatePoolFactCoverage,
            conditionalFactCoverage: metrics.factCoverage,
            endToEndFactCoverage: metrics.endToEndFactCoverage,
            criticalFactCoverage: metrics.criticalFactCoverage,
            endToEndCriticalFactCoverage: metrics.endToEndCriticalFactCoverage,
            relevantEvidenceReturns: metrics.relevantReturns,
            irrelevantEvidenceReturns: metrics.irrelevantReturns,
            unjudgedEvidenceReturns: metrics.unjudgedReturns,
            unsupportedEvidenceReturns: metrics.unsupportedReturns,
            irrelevantContextRate: calculateIrrelevantContextRate(
              evalCase,
              evidence,
              supportsFactSpan,
              (text) => tokenizer.encode(text).length,
            ),
            evidenceFactsPer1000Tokens: returnedSourceTokens
              ? (metrics.coveredFactCount / returnedSourceTokens) * 1000
              : null,
            criticalFactsPer1000Tokens: returnedSourceTokens
              ? (metrics.coveredCriticalFactCount / returnedSourceTokens) * 1000
              : null,
            provenanceCompleteReturns,
            sourceCitationReturns,
          } satisfies ContextBudgetResult;
        },
      );

      const productionBudgetResult = contextBudgetComparisons.find(
        ({ budgetTokens }) => budgetTokens === evidenceTokenBudget,
      );

      if (!productionBudgetResult) {
        throw new Error(
          "Production context budget is missing from comparisons",
        );
      }

      const { evidence, evidenceTokensUsed } = selectEvidenceWithinBudget(
        rawResult.evidence,
        threshold,
        evidenceTokenBudget,
        countEvidenceTokens,
      );
      const metrics = scoreEvidence(
        evalCase,
        evidence,
        candidateAvailableFactIdSet,
        supportsFactSpan,
        evalCase.irrelevantEvidenceSpans,
      );
      let contextExpansion: ContextExpansionResult | null = null;

      if (rawResult.evidenceWithoutContextExpansion !== null) {
        const evidenceWithoutExpansion = selectEvidenceWithinBudget(
          rawResult.evidenceWithoutContextExpansion,
          threshold,
          evidenceTokenBudget,
          countEvidenceTokens,
        ).evidence;
        const metricsWithoutExpansion = scoreEvidence(
          evalCase,
          evidenceWithoutExpansion,
          candidateAvailableFactIdSet,
          supportsFactSpan,
          evalCase.irrelevantEvidenceSpans,
        );
        const factIdsWithoutExpansion = getCoveredFactIds(
          metricsWithoutExpansion,
        );
        const factIdsWithExpansion = getCoveredFactIds(metrics);
        const factIdsWithoutExpansionSet = new Set(factIdsWithoutExpansion);
        const recoveredFactIds = factIdsWithExpansion.filter(
          (factId) => !factIdsWithoutExpansionSet.has(factId),
        );
        const criticalFactIds = new Set(
          evalCase.requiredFacts
            .filter(({ critical }) => critical)
            .map(({ factId }) => factId),
        );
        const sourceTokensWithoutExpansion = evidenceWithoutExpansion.reduce(
          (total, item) => total + tokenizer.encode(item.text).length,
          0,
        );
        const sourceTokensWithExpansion = evidence.reduce(
          (total, item) => total + tokenizer.encode(item.text).length,
          0,
        );
        const sourceFidelityFailures = evidence.filter((item) => {
          const source = indexed.find(
            ({ fixture }) => fixture.answerId === item.aiAnswerId,
          );

          return (
            !source ||
            (!source.fixture.body.includes(item.text) &&
              !isOrderedSourceExcerpt(source.fixture.body, item.text))
          );
        }).length;
        const provenanceCompleteReturns = evidence.filter(
          (item) =>
            Boolean(item.questionId) &&
            Number.isInteger(item.questionVersion) &&
            Boolean(item.aiAnswerId) &&
            Number.isInteger(item.aiAnswerVersion) &&
            Boolean(item.chunkId) &&
            Number.isInteger(item.chunkIndex) &&
            Number.isInteger(item.similarQuestionRank) &&
            Number.isFinite(item.similarQuestionScore),
        ).length;

        contextExpansion = {
          eligible: true,
          evidenceFactIdsWithoutExpansion: factIdsWithoutExpansion,
          evidenceFactIdsWithExpansion: factIdsWithExpansion,
          recoveredFactIds,
          criticalFactIdsRecovered: recoveredFactIds.filter((factId) =>
            criticalFactIds.has(factId),
          ),
          sourceTokensWithoutExpansion,
          sourceTokensWithExpansion,
          addedSourceTokens:
            sourceTokensWithExpansion - sourceTokensWithoutExpansion,
          irrelevantContextRateWithoutExpansion: calculateIrrelevantContextRate(
            evalCase,
            evidenceWithoutExpansion,
            supportsFactSpan,
            (text) => tokenizer.encode(text).length,
          ),
          irrelevantContextRateWithExpansion: calculateIrrelevantContextRate(
            evalCase,
            evidence,
            supportsFactSpan,
            (text) => tokenizer.encode(text).length,
          ),
          exactDuplicateEvidenceRateWithoutExpansion: getExactDuplicateRate(
            evidenceWithoutExpansion,
          ),
          exactDuplicateEvidenceRateWithExpansion:
            getExactDuplicateRate(evidence),
          expansionChunkReferences: evidence.reduce(
            (total, item) => total + (item.contextChunkIds?.length ?? 0),
            0,
          ),
          sourceFidelityFailures,
          provenanceCompleteReturns,
          retrievalLatencyWithoutExpansionMs:
            rawResult.retrievalLatencyWithoutContextExpansionMs ?? 0,
        };
      }

      const status =
        rawResult.status === "SEARCH_COMPLETE" && evidence.length === 0
          ? "NO_RESULTS"
          : rawResult.status;
      const {
        evidenceWithoutContextExpansion: _evidenceWithoutContextExpansion,
        retrievalLatencyWithoutContextExpansionMs:
          _retrievalLatencyWithoutContextExpansionMs,
        ...reportableRawResult
      } = rawResult;

      return {
        ...reportableRawResult,
        status,
        ...metrics,
        evidenceTokensUsed,
        evidence,
        candidateSourceTokens,
        returnedSourceTokens: productionBudgetResult.returnedSourceTokens,
        serializedResponseTokens:
          productionBudgetResult.serializedResponseTokens,
        compressionRatio: productionBudgetResult.compressionRatio,
        irrelevantContextRate: productionBudgetResult.irrelevantContextRate,
        provenanceCompleteReturns:
          productionBudgetResult.provenanceCompleteReturns,
        sourceCitationReturns: productionBudgetResult.sourceCitationReturns,
        contextBudgetComparisons,
        contextExpansion,
      };
    });

    return {
      caseId: evalCase.id,
      description: evalCase.description,
      tags: evalCase.tags,
      category: evalCase.category,
      query: evalCase.query,
      sourceQuestionId: evalCase.sourceQuestionId,
      sourceQuestionVersion: evalCase.sourceQuestionVersion,
      candidateRetrievalVersion: evalCase.candidateRetrievalVersion,
      candidateEdges: evalCase.candidateEdges,
      candidatePoolSize: evalCase.candidateEdges.length,
      candidateMiss: evalCase.category === "CANDIDATE_MISS",
      candidateAvailableFactIds,
      candidateMissedFactIds,
      candidateFactCoverage: evalCase.requiredFacts.length
        ? candidateAvailableFactIds.length / evalCase.requiredFacts.length
        : null,
      candidateAvailableCriticalFactIds,
      candidateMissedCriticalFactIds,
      requiredFacts: evalCase.requiredFacts,
      irrelevantEvidenceSpans: evalCase.irrelevantEvidenceSpans,
      results: scoredResults,
    };
  });

  const summarize = (method: string) => {
    const rows = caseResults.flatMap((item) => {
      const result = item.results.find((row) => row.method === method);

      return result ? [{ ...item, result }] : [];
    });
    const targetCases = rows.filter(
      ({ category }) => category !== "NO_EVIDENCE",
    );
    const answerableCases = rows.filter(
      ({ category }) => category === "ANSWERABLE",
    );
    const noEvidenceCases = rows.filter(
      ({ category }) => category === "NO_EVIDENCE",
    );
    const getMean = (values: Array<number | null | undefined>) => {
      const measured = values.filter(
        (value): value is number => typeof value === "number",
      );

      return measured.length
        ? measured.reduce((sum, value) => sum + value, 0) / measured.length
        : null;
    };
    const getPercentile = (values: number[], percentile: number) => {
      if (!values.length) {
        return null;
      }

      const sorted = [...values].sort((left, right) => left - right);

      return sorted[Math.ceil(percentile * sorted.length) - 1] ?? null;
    };
    const onlineLatencies = rows.flatMap(({ result }) =>
      result.onlineLatencyMs === null ? [] : [result.onlineLatencyMs],
    );
    const queryEmbeddingLatencies = rows.map(
      ({ result }) => result.queryEmbeddingLatencyMs,
    );
    const retrievalLatencies = rows.map(
      ({ result }) => result.retrievalLatencyMs,
    );
    const contextBudgets = contextTokenBudgets.map((budgetTokens) => {
      const comparisons = rows.flatMap(({ result }) =>
        result.contextBudgetComparisons.filter(
          (comparison) => comparison.budgetTokens === budgetTokens,
        ),
      );

      return {
        budgetTokens,
        meanReturnedSourceTokens: getMean(
          comparisons.map(({ returnedSourceTokens }) => returnedSourceTokens),
        ),
        meanSerializedResponseTokens: getMean(
          comparisons.map(
            ({ serializedResponseTokens }) => serializedResponseTokens,
          ),
        ),
        meanCompressionRatio: getMean(
          comparisons.map(({ compressionRatio }) => compressionRatio),
        ),
        conditionalFactCoverage: getMean(
          comparisons
            .filter((comparison) => comparison.conditionalFactCoverage !== null)
            .map(({ conditionalFactCoverage }) => conditionalFactCoverage),
        ),
        endToEndFactCoverage: getMean(
          comparisons
            .filter((comparison) => comparison.endToEndFactCoverage !== null)
            .map(({ endToEndFactCoverage }) => endToEndFactCoverage),
        ),
        criticalFactCoverage: getMean(
          comparisons
            .filter((comparison) => comparison.criticalFactCoverage !== null)
            .map(({ criticalFactCoverage }) => criticalFactCoverage),
        ),
        endToEndCriticalFactCoverage: getMean(
          comparisons
            .filter(
              (comparison) => comparison.endToEndCriticalFactCoverage !== null,
            )
            .map(
              ({ endToEndCriticalFactCoverage }) =>
                endToEndCriticalFactCoverage,
            ),
        ),
        meanEvidenceFactsPer1000Tokens: getMean(
          comparisons.map(
            ({ evidenceFactsPer1000Tokens }) => evidenceFactsPer1000Tokens,
          ),
        ),
        meanCriticalFactsPer1000Tokens: getMean(
          comparisons.map(
            ({ criticalFactsPer1000Tokens }) => criticalFactsPer1000Tokens,
          ),
        ),
        irrelevantContextRate: getMean(
          comparisons.map(({ irrelevantContextRate }) => irrelevantContextRate),
        ),
      };
    });
    const contextExpansionResults = rows.flatMap(({ result }) =>
      result.contextExpansion ? [result.contextExpansion] : [],
    );
    const successfulExecutions = rows.filter(
      ({ result }) =>
        result.status === "SEARCH_COMPLETE" || result.status === "NO_RESULTS",
    ).length;
    const availableFacts = targetCases.flatMap(
      ({ candidateAvailableFactIds }) =>
        candidateAvailableFactIds.map(() => true),
    ).length;
    const missedFacts = targetCases.reduce(
      (total, item) => total + item.candidateMissedFactIds.length,
      0,
    );
    const coveredAvailableFacts = targetCases.reduce(
      (total, item) =>
        total +
        (item.results.find((result) => result.method === method)
          ?.coveredFactCount ?? 0),
      0,
    );
    const totalRequiredFacts = availableFacts + missedFacts;
    const returnedEvidenceTokens = rows.map(
      ({ result }) => result.returnedSourceTokens,
    );
    const candidateSourceTokens = rows.map(
      ({ result }) => result.candidateSourceTokens,
    );

    return {
      totalCases: rows.length,
      successfulExecutions,
      executionFailures: rows.length - successfulExecutions,
      candidateRetrievalFailures: rows.filter(
        ({ category }) => category === "CANDIDATE_MISS",
      ).length,
      candidateRetrievalMissedFacts: missedFacts,
      passageRetrievalFailures: availableFacts - coveredAvailableFacts,
      candidatePoolFactCoverage: totalRequiredFacts
        ? availableFacts / totalRequiredFacts
        : null,
      conditionalFactCoverage: getMean(
        answerableCases.map(({ result }) => result.factCoverage),
      ),
      endToEndFactCoverage: getMean(
        targetCases.map(({ result }) => result.endToEndFactCoverage),
      ),
      criticalFactCoverage: getMean(
        targetCases.map(({ result }) => result.criticalFactCoverage),
      ),
      endToEndCriticalFactCoverage: getMean(
        targetCases.map(({ result }) => result.endToEndCriticalFactCoverage),
      ),
      meanFactRecallAt5: getMean(
        answerableCases.map(({ result }) => result.factRecallAt5),
      ),
      meanFactNdcgAt5: getMean(
        answerableCases.map(({ result }) => result.factNdcgAt5),
      ),
      meanPrecision: getMean(rows.map(({ result }) => result.precision)),
      relevantReturns: rows.reduce(
        (sum, item) => sum + item.result.relevantReturns,
        0,
      ),
      irrelevantReturns: rows.reduce(
        (sum, item) => sum + item.result.irrelevantReturns,
        0,
      ),
      unjudgedReturns: rows.reduce(
        (sum, item) => sum + item.result.unjudgedReturns,
        0,
      ),
      meanJudgmentCoverage: getMean(
        rows.map(({ result }) => result.judgmentCoverage),
      ),
      unsupportedReturns: rows.reduce(
        (sum, item) => sum + item.result.unsupportedReturns,
        0,
      ),
      correctAbstentions: noEvidenceCases.filter(
        ({ result }) => result.status === "NO_RESULTS",
      ).length,
      falseAbstentions: answerableCases.filter(
        ({ result }) => result.status === "NO_RESULTS",
      ).length,
      validIncompleteEvidenceReturns: targetCases.filter(
        ({ result }) =>
          result.evidence.length > 0 &&
          result.endToEndFactCoverage !== null &&
          result.endToEndFactCoverage > 0 &&
          result.endToEndFactCoverage < 1,
      ).length,
      noEvidenceCases: noEvidenceCases.length,
      meanCandidateSourceTokens: getMean(candidateSourceTokens),
      meanReturnedSourceTokens: getMean(returnedEvidenceTokens),
      meanSerializedEvidenceTokens: getMean(
        rows.map(({ result }) => result.evidenceTokensUsed),
      ),
      meanSerializedResponseTokens: getMean(
        rows.map(({ result }) => result.serializedResponseTokens),
      ),
      meanCompressionRatio: getMean(
        rows.map(({ result }) => result.compressionRatio),
      ),
      meanIrrelevantContextRate: getMean(
        rows.map(({ result }) => result.irrelevantContextRate),
      ),
      provenanceCompleteReturns: rows.reduce(
        (sum, item) => sum + item.result.provenanceCompleteReturns,
        0,
      ),
      sourceCitationReturns: rows.reduce(
        (sum, item) => sum + item.result.sourceCitationReturns,
        0,
      ),
      meanOnlineLatencyMs: getMean(onlineLatencies),
      p50OnlineLatencyMs: getPercentile(onlineLatencies, 0.5),
      p95OnlineLatencyMs: getPercentile(onlineLatencies, 0.95),
      meanQueryEmbeddingLatencyMs: getMean(queryEmbeddingLatencies),
      p50QueryEmbeddingLatencyMs: getPercentile(queryEmbeddingLatencies, 0.5),
      p95QueryEmbeddingLatencyMs: getPercentile(queryEmbeddingLatencies, 0.95),
      meanRetrievalServiceLatencyMs: getMean(retrievalLatencies),
      p50RetrievalServiceLatencyMs: getPercentile(retrievalLatencies, 0.5),
      p95RetrievalServiceLatencyMs: getPercentile(retrievalLatencies, 0.95),
      contextExpansion: {
        eligibleCases: contextExpansionResults.length,
        recoveredFacts: contextExpansionResults.reduce(
          (total, item) => total + item.recoveredFactIds.length,
          0,
        ),
        recoveredCriticalFacts: contextExpansionResults.reduce(
          (total, item) => total + item.criticalFactIdsRecovered.length,
          0,
        ),
        meanAddedSourceTokens: getMean(
          contextExpansionResults.map(
            ({ addedSourceTokens }) => addedSourceTokens,
          ),
        ),
        meanIrrelevantContextRateWithoutExpansion: getMean(
          contextExpansionResults.map(
            ({ irrelevantContextRateWithoutExpansion }) =>
              irrelevantContextRateWithoutExpansion,
          ),
        ),
        meanIrrelevantContextRateWithExpansion: getMean(
          contextExpansionResults.map(
            ({ irrelevantContextRateWithExpansion }) =>
              irrelevantContextRateWithExpansion,
          ),
        ),
        exactDuplicateEvidenceRateWithoutExpansion: getMean(
          contextExpansionResults.map(
            ({ exactDuplicateEvidenceRateWithoutExpansion }) =>
              exactDuplicateEvidenceRateWithoutExpansion,
          ),
        ),
        exactDuplicateEvidenceRateWithExpansion: getMean(
          contextExpansionResults.map(
            ({ exactDuplicateEvidenceRateWithExpansion }) =>
              exactDuplicateEvidenceRateWithExpansion,
          ),
        ),
        expansionChunkReferences: contextExpansionResults.reduce(
          (total, item) => total + item.expansionChunkReferences,
          0,
        ),
        sourceFidelityFailures: contextExpansionResults.reduce(
          (total, item) => total + item.sourceFidelityFailures,
          0,
        ),
        provenanceCompleteReturns: contextExpansionResults.reduce(
          (total, item) => total + item.provenanceCompleteReturns,
          0,
        ),
        meanRetrievalLatencyWithoutExpansionMs: getMean(
          contextExpansionResults.map(
            ({ retrievalLatencyWithoutExpansionMs }) =>
              retrievalLatencyWithoutExpansionMs,
          ),
        ),
      },
      contextBudgets,
    };
  };

  const codeRevision = await getCodeRevisionMetadata();

  const corpusComposition = {
    fixtureCount: corpus.length,
    shortAnswerCount: corpusFixtureTokenCounts.filter(
      ({ tokens }) => tokens < 128,
    ).length,
    mediumAnswerCount: corpusFixtureTokenCounts.filter(
      ({ tokens }) => tokens >= 128 && tokens <= 512,
    ).length,
    longAnswerCount: corpusFixtureTokenCounts.filter(
      ({ tokens }) => tokens > 512,
    ).length,
    meanAnswerTokens:
      corpusFixtureTokenCounts.reduce((sum, item) => sum + item.tokens, 0) /
      corpusFixtureTokenCounts.length,
    sourceQuestionIdentityCoverage:
      corpusFixtureTokenCounts.filter(
        ({ sourceQuestionId }) => sourceQuestionId,
      ).length / corpusFixtureTokenCounts.length,
  };

  for (const method of methods) {
    const methodCaseResults = caseResults.map((evalCase) => ({
      ...evalCase,
      results: evalCase.results.filter((result) => result.method === method),
    }));
    const sizes = methodCaseResults.map(
      ({ candidatePoolSize }) => candidatePoolSize,
    );
    const summary = {
      ...summarize(method),
      candidatePoolSizes: {
        minimum: Math.min(...sizes),
        mean: sizes.reduce((sum, size) => sum + size, 0) / sizes.length,
        maximum: Math.max(...sizes),
      },
      candidateMissCases: methodCaseResults.filter(
        ({ category }) => category === "CANDIDATE_MISS",
      ).length,
      trueNoEvidenceCases: methodCaseResults.filter(
        ({ category }) => category === "NO_EVIDENCE",
      ).length,
    };
    const usesDenseEmbeddings =
      method === "dense-v1" || method === "dense-bm25-rrf-v1";
    const report = {
      metadata: {
        timestamp: new Date().toISOString(),
        dataset,
        retrievalName: method,
        evaluationMode: isUnthresholdedRrfDiagnostic
          ? "unthresholded-ranking-diagnostic"
          : "thresholded-context-evaluation",
        relevanceThreshold: isUnthresholdedRrfDiagnostic
          ? null
          : thresholds[method],
        codeRevision,
        corpusSha256,
        casesSha256,
        corpusComposition,
        candidateSnapshot: {
          retrievalVersion: "similar-questions-v1",
          candidateLimit: aiAnswerSimilarQuestionResultLimit,
          edgeOrder: "candidateEdges are frozen in rank order per case",
          scorePolicy:
            "Fixture similarity scores are fixed rank-shaped placeholders; candidate retrieval quality is not estimated from these synthetic edges.",
        },
        latencyScope:
          "Online latency includes query embedding on cache misses and the retrieval service call, including local scoring, fusion, expansion, deduplication, relevance filtering, token budgeting, and response preparation. Passage chunking and document embedding preparation are excluded as indexing work. Cached query lookups are reported separately and excluded from mean online latency.",
        unjudgedScoringPolicy:
          "Evidence without an annotated source span is reported as unjudged for answerable cases; candidate-pool misses are scored separately, and evidence from true no-evidence cases is unsupported.",
        chunkerVersion: `structure-aware-v1-${settings.chunkTargetTokens}-${settings.chunkOverlapTokens}`,
        candidateAnswerLimit: aiAnswerSimilarQuestionResultLimit,
        passageLimit: 10,
        evidenceTokenBudget,
        contextTokenBudgets,
        evidenceTokenCounter:
          "configured production tokenizer over serialized evidence and serialized search response; source-content token counts use the same configured tokenizer",
        embedding: usesDenseEmbeddings
          ? {
              provider: route.provider,
              model: route.model,
              cacheDirectory: embeddingCacheDirectory,
              cache: embeddingCache.getStats(),
              calls: embeddingMetadata,
            }
          : null,
        reranker: {
          model:
            method === "cross-encoder-v1" || method === "full-answer-v1"
              ? rerankerConfig.model
              : null,
          warmupLatencyMs:
            method === "cross-encoder-v1" || method === "full-answer-v1"
              ? rerankerWarmupLatencyMs
              : null,
        },
        thresholdPolicy: isUnthresholdedRrfDiagnostic
          ? "Relevance threshold is disabled to expose the raw fused ranking before abstention calibration."
          : method === "dense-bm25-rrf-v1"
            ? "RRF orders passages by reciprocal-rank fusion; abstention uses the Dense similarity relevance score. The relevance threshold is calibrated on dev to minimize unsupported returns, then maximize covered required facts; holdout and regression load this method's frozen dev threshold."
            : "This method's threshold is calibrated on dev to minimize unsupported returns, then maximize covered required facts; holdout and regression load this method's frozen dev threshold.",
      },
      summary,
      cases: methodCaseResults.map((evalCase) => {
        const [result] = evalCase.results;
        if (!result) {
          throw new Error(`${evalCase.caseId} is missing the ${method} result`);
        }
        const { method: _method, ...resultFields } = result;
        const { results: _results, ...caseFields } = evalCase;
        return {
          ...caseFields,
          retrievalName: method,
          ...resultFields,
        };
      }),
    };
    const reportDatasetDirectory =
      dataset === "holdout" ? "holdout-v1" : dataset;
    const reportDirectory = fileURLToPath(
      new URL(
        `../../.eval-results/internal-knowledge-retrieval/${reportDatasetDirectory}/${method}`,
        import.meta.url,
      ),
    );
    await mkdir(reportDirectory, { recursive: true });
    const reportPath = `${reportDirectory}/run-${new Date().toISOString().replace(/[.:]/g, "-")}.json`;
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    console.log(`Internal Knowledge retrieval eval: ${dataset} / ${method}`);
    console.log(JSON.stringify(summary, null, 2));
    console.log(`Report: ${reportPath}`);
  }
};

export { runInternalKnowledgeRetrievalEval };
