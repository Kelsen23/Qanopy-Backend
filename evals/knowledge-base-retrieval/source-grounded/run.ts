import { createReadStream } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

import type {
  KnowledgeBaseRetrievalCandidate,
  KnowledgeBaseRetrievalDocument,
} from "../../../src/features/knowledge-base/services/retrieval/retrieval.types.js";
import type { KnowledgeBaseContentBlock } from "../../../src/features/knowledge-base/knowledge-base-index.type.js";

import {
  createKnowledgeBaseChunks,
  getKnowledgeBaseChunkerVersion,
} from "../../../src/features/knowledge-base/services/indexing/knowledge-base-chunking.service.js";
import { createKnowledgeBaseRetrievalSuite } from "../../../src/features/knowledge-base/services/retrieval/knowledge-base-retrieval-suite.service.js";
import { closeSparseEmbeddingWorker } from "../../../src/infrastructure/retrieval/splade/splade-embedding-worker.service.js";

import aiAnswerRetrievalLimits from "../../../src/features/ai-answer/config/ai-answer-retrieval.config.js";
import knowledgeBaseIndexConfig from "../../../src/features/knowledge-base/config/knowledge-base-index.config.js";

import {
  attachKnowledgeBaseContextChunks,
  knowledgeBaseContextChunkRadius,
} from "../../../src/features/knowledge-base/utils/knowledge-base-context-expansion.util.js";
import {
  loadKnowledgeBaseTokenizer,
  type KnowledgeBaseTokenizer,
} from "../../../src/features/knowledge-base/utils/knowledge-base-tokenizer.util.js";

import { MAX_KNOWLEDGE_BASE_SEARCH_RESULTS } from "../../../src/features/ai-answer/validations/knowledge-base-search.schema.js";

import { prepareKnowledgeBaseRetrievalCorpus } from "../shared/prepare.js";
import {
  getRetrievalMetadata,
  parseRetrievalName,
} from "../shared/retrievals.js";
import {
  getCodeRevisionMetadata,
  getFileSha256,
} from "../shared/reproducibility.js";
import { calculateFactNdcgAtK } from "./metrics.js";
import type { SourceDocument, SourceRetrievalCase } from "./schema.js";
import { sourceDocumentSchema, sourceRetrievalCaseSchema } from "./schema.js";
import { getSourceBlockIdsForChunk } from "./evidence.js";

type SourcePassage = KnowledgeBaseRetrievalDocument & {
  sourceBlockIds: string[];
};

type SourceDatasetName = "dev" | "holdout" | "regression";

const getSourceCasesFile = (dataset: SourceDatasetName) => {
  if (dataset === "dev") {
    return "cases.dev.jsonl";
  }

  if (dataset === "holdout") {
    return "cases.holdout.v1.jsonl";
  }

  return "cases.regression.jsonl";
};

const getSourceReportDatasetDirectory = (dataset: SourceDatasetName) =>
  dataset === "holdout" ? "holdout-v1" : dataset;

const readJsonl = async <T>(filename: string, parse: (value: unknown) => T) => {
  const rows: T[] = [];
  const lines = createInterface({
    input: createReadStream(filename),
    crlfDelay: Infinity,
  });

  let lineNumber = 0;

  for await (const line of lines) {
    lineNumber += 1;

    if (!line.trim()) continue;

    try {
      rows.push(parse(JSON.parse(line)));
    } catch (error) {
      throw new Error(
        `${filename}:${lineNumber}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  return rows;
};

const parseWithSchema =
  <T>(schema: { parse: (value: unknown) => T }) =>
  (value: unknown) =>
    schema.parse(value);

const getArgument = (args: string[], name: string, fallback: string) => {
  const index = args.findIndex((argument) => argument === name);
  const separateValue = index >= 0 ? args[index + 1] : undefined;

  const inlineValue = args
    .find((argument) => argument.startsWith(`${name}=`))
    ?.slice(name.length + 1);
  const value = separateValue ?? inlineValue ?? fallback;

  if (!value || value.startsWith("--")) {
    throw new Error(`Missing value for ${name}`);
  }

  return value;
};

const parsePositiveInteger = (value: string, name: string) => {
  const number = Number(value);

  if (!Number.isSafeInteger(number) || number < 0) {
    throw new Error(`${name} must be a non-negative integer`);
  }
  return number;
};

const createSourcePassages = (
  documents: SourceDocument[],
  tokenizer: KnowledgeBaseTokenizer,
  chunkTargetTokens: number,
  chunkOverlapTokens: number,
) => {
  const settings = { chunkTargetTokens, chunkOverlapTokens };
  const chunkerVersion = getKnowledgeBaseChunkerVersion(settings);

  const passages = documents.flatMap((document) => {
    const content = document.blocks as KnowledgeBaseContentBlock[];
    const chunks = createKnowledgeBaseChunks({
      title: document.title,
      content,
      tokenizer,
      settings,
    });

    return chunks.map(
      (chunk) =>
        ({
          chunkId: `${document.documentId}-${chunkerVersion}-${chunk.chunkIndex}`,
          chunkIndex: chunk.chunkIndex,
          documentId: document.documentId,
          revisionId: `${document.documentId}-source-v1`,
          title: document.title,
          canonicalUrl: document.canonicalUrl,
          publisher: document.publisher,
          sourceType: document.sourceType,
          technology: document.technology,
          versions: document.versions,
          headingPath: chunk.headingPath,
          contentType: chunk.contentType,
          text: chunk.text,
          denseVector: [],
          sourceBlockIds: getSourceBlockIdsForChunk(
            document,
            chunk.headingPath,
            chunk.text,
          ),
        }) satisfies SourcePassage,
    );
  });

  if (passages.some(({ sourceBlockIds }) => sourceBlockIds.length === 0)) {
    throw new Error("A generated chunk could not be mapped to source blocks");
  }

  return { chunkerVersion, passages };
};

const validateSourceReferences = (
  documents: SourceDocument[],
  cases: SourceRetrievalCase[],
) => {
  const blockIds = new Set(
    documents.flatMap(({ blocks }) => blocks.map(({ blockId }) => blockId)),
  );

  for (const evalCase of cases) {
    for (const fact of evalCase.requiredFacts) {
      for (const group of fact.evidenceGroups) {
        if (!group.some((blockId) => blockIds.has(blockId))) {
          throw new Error(
            `${evalCase.id}/${fact.factId} references no source block in ${group.join(", ")}`,
          );
        }
      }
    }
  }
};

const validateChunkEvidenceReferences = (
  cases: SourceRetrievalCase[],
  sourceBlockIdsByChunkId: Map<string, string[]>,
) => {
  const indexedBlockIds = new Set([...sourceBlockIdsByChunkId.values()].flat());

  for (const evalCase of cases) {
    for (const fact of evalCase.requiredFacts) {
      for (const group of fact.evidenceGroups) {
        if (!group.some((blockId) => indexedBlockIds.has(blockId))) {
          throw new Error(
            `${evalCase.id}/${fact.factId} evidence was lost during chunking: ${group.join(", ")}`,
          );
        }
      }
    }
  }
};

const getFactIdsCoveredAtK = (
  evalCase: SourceRetrievalCase,
  candidates: KnowledgeBaseRetrievalCandidate[],
  sourceBlockIdsByChunkId: Map<string, string[]>,
  limit: number,
) => {
  const retrievedBlockIds = new Set(
    candidates
      .slice(0, limit)
      .flatMap((candidate) =>
        getCandidateSourceBlockIds(candidate, sourceBlockIdsByChunkId),
      ),
  );

  return evalCase.requiredFacts
    .filter(({ evidenceGroups }) =>
      evidenceGroups.every((group) =>
        group.some((blockId) => retrievedBlockIds.has(blockId)),
      ),
    )
    .map(({ factId }) => factId);
};

const getCriticalFactIdsCoveredAtK = (
  evalCase: SourceRetrievalCase,
  candidates: KnowledgeBaseRetrievalCandidate[],
  sourceBlockIdsByChunkId: Map<string, string[]>,
  limit: number,
) => {
  const criticalFactIds = new Set(
    evalCase.requiredFacts
      .filter(({ critical }) => critical)
      .map(({ factId }) => factId),
  );

  return getFactIdsCoveredAtK(
    evalCase,
    candidates,
    sourceBlockIdsByChunkId,
    limit,
  ).filter((factId) => criticalFactIds.has(factId));
};

const getCandidateSourceBlockIds = (
  candidate: KnowledgeBaseRetrievalCandidate,
  sourceBlockIdsByChunkId: Map<string, string[]>,
) => [
  ...new Set([
    ...(sourceBlockIdsByChunkId.get(candidate.chunkId) ?? []),
    ...candidate.contextChunks.flatMap(
      ({ chunkId }) => sourceBlockIdsByChunkId.get(chunkId) ?? [],
    ),
  ]),
];

const measureBudgetedFactCoverage = (
  evalCase: SourceRetrievalCase,
  candidates: KnowledgeBaseRetrievalCandidate[],
  sourceBlockIdsByChunkId: Map<string, string[]>,
  tokenizer: KnowledgeBaseTokenizer,
  evidenceTokenBudget: number,
) => {
  const evidence: Array<{ chunkId: string; text: string; metadata: unknown }> =
    [];
  const coveredChunkIds = new Set<string>();
  const retrievedBlockIds = new Set<string>();

  for (const candidate of candidates.slice(
    0,
    MAX_KNOWLEDGE_BASE_SEARCH_RESULTS,
  )) {
    if (coveredChunkIds.has(candidate.chunkId)) continue;

    const candidateMetadata = {
      title: candidate.title,
      canonicalUrl: candidate.canonicalUrl,
      publisher: candidate.publisher,
      sourceType: candidate.sourceType,
      ...(candidate.technology ? { technology: candidate.technology } : {}),
      versions: candidate.versions,
      headingPath: candidate.headingPath,
    };

    const contextChunks = [...candidate.contextChunks].sort(
      (left, right) =>
        Math.abs(left.chunkIndex - candidate.chunkIndex) -
          Math.abs(right.chunkIndex - candidate.chunkIndex) ||
        left.chunkIndex - right.chunkIndex,
    );
    const includedContextChunks: typeof contextChunks = [];
    const createEvidence = () => ({
      chunkId: candidate.chunkId,
      metadata: candidateMetadata,
      text: [
        {
          chunkId: candidate.chunkId,
          chunkIndex: candidate.chunkIndex,
          text: `[Retrieved passage]\n${candidate.text}`,
        },
        ...includedContextChunks.map((contextChunk) => ({
          ...contextChunk,
          text: `[Adjacent section context]\n${contextChunk.text}`,
        })),
      ]
        .sort((left, right) => left.chunkIndex - right.chunkIndex)
        .map(({ text }) => text)
        .join("\n\n"),
    });

    const baseEvidence = createEvidence();

    if (
      tokenizer.encode(JSON.stringify([...evidence, baseEvidence])).length >
      evidenceTokenBudget
    ) {
      continue;
    }

    evidence.push(baseEvidence);
    coveredChunkIds.add(candidate.chunkId);

    sourceBlockIdsByChunkId
      .get(candidate.chunkId)
      ?.forEach((blockId) => retrievedBlockIds.add(blockId));

    for (const contextChunk of contextChunks) {
      if (coveredChunkIds.has(contextChunk.chunkId)) continue;

      includedContextChunks.push(contextChunk);
      const expandedEvidence = createEvidence();
      const proposedEvidence = [...evidence.slice(0, -1), expandedEvidence];

      if (
        tokenizer.encode(JSON.stringify(proposedEvidence)).length >
        evidenceTokenBudget
      ) {
        includedContextChunks.pop();
        continue;
      }

      evidence[evidence.length - 1] = expandedEvidence;
      coveredChunkIds.add(contextChunk.chunkId);

      sourceBlockIdsByChunkId
        .get(contextChunk.chunkId)
        ?.forEach((blockId) => retrievedBlockIds.add(blockId));
    }
  }

  const factsSatisfied = evalCase.requiredFacts
    .filter(({ evidenceGroups }) =>
      evidenceGroups.every((group) =>
        group.some((blockId) => retrievedBlockIds.has(blockId)),
      ),
    )
    .map(({ factId }) => factId);

  const tokenCount = tokenizer.encode(JSON.stringify(evidence)).length;
  const factRecall = factsSatisfied.length / evalCase.requiredFacts.length;

  const criticalFactIds = new Set(
    evalCase.requiredFacts
      .filter(({ critical }) => critical)
      .map(({ factId }) => factId),
  );
  const criticalFactsSatisfied = factsSatisfied.filter((factId) =>
    criticalFactIds.has(factId),
  );

  return {
    tokenCount,
    evidenceCount: evidence.length,
    factsSatisfied,
    factRecall,
    allFactsSatisfied: factsSatisfied.length === evalCase.requiredFacts.length,
    budgetUtilization: tokenCount / evidenceTokenBudget,
    criticalFactRecall:
      criticalFactIds.size > 0
        ? criticalFactsSatisfied.length / criticalFactIds.size
        : null,
    allCriticalFactsSatisfied:
      criticalFactIds.size > 0 &&
      criticalFactsSatisfied.length === criticalFactIds.size,
  };
};

const createSourceCaseResult = (
  evalCase: SourceRetrievalCase,
  candidates: KnowledgeBaseRetrievalCandidate[],
  sourceBlockIdsByChunkId: Map<string, string[]>,
) => {
  const relevantBlockIds = new Set(
    evalCase.requiredFacts.flatMap(({ evidenceGroups }) =>
      evidenceGroups.flat(),
    ),
  );
  const relevantCandidates = candidates.filter((candidate) =>
    getCandidateSourceBlockIds(candidate, sourceBlockIdsByChunkId).some(
      (blockId) => relevantBlockIds.has(blockId),
    ),
  );
  const topFiveRelevant = candidates
    .slice(0, 5)
    .filter((candidate) =>
      getCandidateSourceBlockIds(candidate, sourceBlockIdsByChunkId).some(
        (blockId) => relevantBlockIds.has(blockId),
      ),
    ).length;

  const factCoverage = {
    factRecallAt5:
      getFactIdsCoveredAtK(evalCase, candidates, sourceBlockIdsByChunkId, 5)
        .length / evalCase.requiredFacts.length,
    factRecallAt10:
      getFactIdsCoveredAtK(evalCase, candidates, sourceBlockIdsByChunkId, 10)
        .length / evalCase.requiredFacts.length,
    factRecallAt15:
      getFactIdsCoveredAtK(evalCase, candidates, sourceBlockIdsByChunkId, 15)
        .length / evalCase.requiredFacts.length,
  };

  const factsAtFive = getFactIdsCoveredAtK(
    evalCase,
    candidates,
    sourceBlockIdsByChunkId,
    5,
  );
  const factNdcgAt5 = calculateFactNdcgAtK(
    evalCase,
    candidates,
    sourceBlockIdsByChunkId,
    5,
  );
  const criticalFactsAtFive = getCriticalFactIdsCoveredAtK(
    evalCase,
    candidates,
    sourceBlockIdsByChunkId,
    5,
  );
  const criticalFactCount = evalCase.requiredFacts.filter(
    ({ critical }) => critical,
  ).length;

  return {
    caseId: evalCase.id,
    description: evalCase.description,
    query: evalCase.query,
    tags: evalCase.tags,
    requiredFacts: evalCase.requiredFacts,
    actual: candidates.map((candidate, index) => ({
      ...candidate,
      rank: index + 1,
      sourceBlockIds: getCandidateSourceBlockIds(
        candidate,
        sourceBlockIdsByChunkId,
      ),
      judgedRelevant: relevantCandidates.some(
        ({ chunkId }) => chunkId === candidate.chunkId,
      ),
    })),
    metrics: {
      relevantChunkCount: relevantCandidates.length,
      relevantRetrievedAt5: topFiveRelevant,
      reciprocalRank:
        relevantCandidates.length === 0
          ? 0
          : 1 /
            (candidates.findIndex(({ chunkId }) =>
              relevantCandidates.some(
                (relevant) => relevant.chunkId === chunkId,
              ),
            ) +
              1),
      factCoverage,
      factNdcgAt5: factNdcgAt5.score,
      factRanksAt5: factNdcgAt5.factRanks,
      factsSatisfiedAt5: factsAtFive.length,
      allFactsSatisfiedAt5:
        factsAtFive.length === evalCase.requiredFacts.length,
      criticalFactCoverageAt5:
        criticalFactCount > 0
          ? criticalFactsAtFive.length / criticalFactCount
          : null,
      allCriticalFactsSatisfiedAt5:
        criticalFactCount > 0 &&
        criticalFactsAtFive.length === criticalFactCount,
    },
  };
};

const run = async () => {
  const args = process.argv.slice(2);
  const dataset = getArgument(args, "--dataset", "dev");
  if (dataset !== "dev" && dataset !== "holdout" && dataset !== "regression") {
    throw new Error("--dataset must be dev, holdout, or regression");
  }
  const retrievalName = parseRetrievalName(args);
  const chunkTargetTokens = parsePositiveInteger(
    getArgument(
      args,
      "--chunk-target",
      String(knowledgeBaseIndexConfig.chunkTargetTokens),
    ),
    "--chunk-target",
  );
  const chunkOverlapTokens = parsePositiveInteger(
    getArgument(
      args,
      "--chunk-overlap",
      String(knowledgeBaseIndexConfig.chunkOverlapTokens),
    ),
    "--chunk-overlap",
  );
  const sourceDirectory = fileURLToPath(new URL(".", import.meta.url));
  const [documents, cases, tokenizer] = await Promise.all([
    readJsonl(
      `${sourceDirectory}/corpus.v1.jsonl`,
      parseWithSchema(sourceDocumentSchema),
    ),
    readJsonl(
      `${sourceDirectory}/${getSourceCasesFile(dataset)}`,
      parseWithSchema(sourceRetrievalCaseSchema),
    ),
    loadKnowledgeBaseTokenizer(),
  ]);
  validateSourceReferences(documents, cases);

  const { chunkerVersion, passages } = createSourcePassages(
    documents,
    tokenizer,
    chunkTargetTokens,
    chunkOverlapTokens,
  );
  const sourceBlockIdsByChunkId = new Map(
    passages.map(({ chunkId, sourceBlockIds }) => [chunkId, sourceBlockIds]),
  );
  const contextChunkRecords = passages.map(
    ({ chunkId, chunkIndex, text, documentId, revisionId, headingPath }) => ({
      chunkId,
      chunkIndex,
      text,
      documentId,
      revisionId,
      headingPath,
    }),
  );
  validateChunkEvidenceReferences(cases, sourceBlockIdsByChunkId);
  const {
    retrievalCorpus,
    queryEmbedding,
    embeddingInputCount,
    embeddingMetadata,
    getDenseEmbeddingMetadata,
  } = await prepareKnowledgeBaseRetrievalCorpus(passages, retrievalName);
  const retrievalSuite = createKnowledgeBaseRetrievalSuite(retrievalCorpus);
  const results: Array<
    | (ReturnType<typeof createSourceCaseResult> & {
        status: "PASS";
        latencyMs: number;
        matchedOnlyMetrics: ReturnType<
          typeof createSourceCaseResult
        >["metrics"];
        budgetedEvidence: {
          matchedOnly: ReturnType<typeof measureBudgetedFactCoverage> & {
            unbudgetedTokenCount: number;
            budgetOverflowTokens: number;
            budgetSaturated: boolean;
            unbudgetedFactRecall: number;
            factsLostToBudget: string[];
            tokensPerFactCovered: number | null;
          };
          expanded: ReturnType<typeof measureBudgetedFactCoverage> & {
            unbudgetedTokenCount: number;
            budgetOverflowTokens: number;
            budgetSaturated: boolean;
            unbudgetedFactRecall: number;
            factsLostToBudget: string[];
            tokensPerFactCovered: number | null;
          };
        };
      })
    | {
        status: "EXECUTION_FAILURE";
        caseId: string;
        description: string;
        query: string;
        error: string;
        latencyMs: number;
      }
  > = [];

  for (const evalCase of cases) {
    const startedAt = performance.now();

    try {
      const queryVectors = await queryEmbedding(evalCase.query);

      const actual = await retrievalSuite[retrievalName]({
        query: evalCase.query,
        ...queryVectors,
        limit: 100,
        filters: evalCase.filters,
      });
      const expandedActual = attachKnowledgeBaseContextChunks(
        actual,
        contextChunkRecords,
        knowledgeBaseContextChunkRadius,
      );

      const matchedOnlyResult = createSourceCaseResult(
        evalCase,
        actual,
        sourceBlockIdsByChunkId,
      );

      const expandedResult = createSourceCaseResult(
        evalCase,
        expandedActual,
        sourceBlockIdsByChunkId,
      );
      const evidenceTokenBudget =
        aiAnswerRetrievalLimits.sources.KNOWLEDGE_BASE.maxEvidenceTokens;

      const matchedOnlyBudget = measureBudgetedFactCoverage(
        evalCase,
        actual,
        sourceBlockIdsByChunkId,
        tokenizer,
        evidenceTokenBudget,
      );
      const matchedOnlyUnbudgeted = measureBudgetedFactCoverage(
        evalCase,
        actual,
        sourceBlockIdsByChunkId,
        tokenizer,
        Number.MAX_SAFE_INTEGER,
      );

      const expandedBudget = measureBudgetedFactCoverage(
        evalCase,
        expandedActual,
        sourceBlockIdsByChunkId,
        tokenizer,
        evidenceTokenBudget,
      );
      const expandedUnbudgeted = measureBudgetedFactCoverage(
        evalCase,
        expandedActual,
        sourceBlockIdsByChunkId,
        tokenizer,
        Number.MAX_SAFE_INTEGER,
      );

      results.push({
        status: "PASS",
        ...expandedResult,
        matchedOnlyMetrics: matchedOnlyResult.metrics,
        budgetedEvidence: {
          matchedOnly: {
            ...matchedOnlyBudget,
            unbudgetedTokenCount: matchedOnlyUnbudgeted.tokenCount,
            budgetOverflowTokens: Math.max(
              0,
              matchedOnlyUnbudgeted.tokenCount - evidenceTokenBudget,
            ),
            budgetSaturated:
              matchedOnlyUnbudgeted.tokenCount > evidenceTokenBudget,
            unbudgetedFactRecall: matchedOnlyUnbudgeted.factRecall,
            factsLostToBudget: matchedOnlyUnbudgeted.factsSatisfied.filter(
              (factId) => !matchedOnlyBudget.factsSatisfied.includes(factId),
            ),
            tokensPerFactCovered:
              matchedOnlyBudget.factsSatisfied.length > 0
                ? matchedOnlyBudget.tokenCount /
                  matchedOnlyBudget.factsSatisfied.length
                : null,
          },
          expanded: {
            ...expandedBudget,
            unbudgetedTokenCount: expandedUnbudgeted.tokenCount,
            budgetOverflowTokens: Math.max(
              0,
              expandedUnbudgeted.tokenCount - evidenceTokenBudget,
            ),
            budgetSaturated:
              expandedUnbudgeted.tokenCount > evidenceTokenBudget,
            unbudgetedFactRecall: expandedUnbudgeted.factRecall,
            factsLostToBudget: expandedUnbudgeted.factsSatisfied.filter(
              (factId) => !expandedBudget.factsSatisfied.includes(factId),
            ),
            tokensPerFactCovered:
              expandedBudget.factsSatisfied.length > 0
                ? expandedBudget.tokenCount /
                  expandedBudget.factsSatisfied.length
                : null,
          },
        },
        latencyMs: performance.now() - startedAt,
      });
    } catch (error) {
      results.push({
        status: "EXECUTION_FAILURE",
        caseId: evalCase.id,
        description: evalCase.description,
        query: evalCase.query,
        error: error instanceof Error ? error.message : String(error),
        latencyMs: performance.now() - startedAt,
      });
    }
  }

  const successfulResults = results.filter(
    (result): result is Extract<(typeof results)[number], { status: "PASS" }> =>
      result.status === "PASS",
  );
  const averageFactRecallAt5 = successfulResults.length
    ? successfulResults.reduce(
        (sum, result) => sum + result.metrics.factCoverage.factRecallAt5,
        0,
      ) / successfulResults.length
    : null;
  const averageMatchedOnlyFactRecallAt5 = successfulResults.length
    ? successfulResults.reduce(
        (sum, result) =>
          sum + result.matchedOnlyMetrics.factCoverage.factRecallAt5,
        0,
      ) / successfulResults.length
    : null;
  const averageBudgetedMatchedFactRecall = successfulResults.length
    ? successfulResults.reduce(
        (sum, result) => sum + result.budgetedEvidence.matchedOnly.factRecall,
        0,
      ) / successfulResults.length
    : null;
  const averageBudgetedExpandedFactRecall = successfulResults.length
    ? successfulResults.reduce(
        (sum, result) => sum + result.budgetedEvidence.expanded.factRecall,
        0,
      ) / successfulResults.length
    : null;
  const criticalCoverageResults = successfulResults.filter(
    ({ metrics }) => metrics.criticalFactCoverageAt5 !== null,
  );
  const meanCriticalFactCoverageAt5 = criticalCoverageResults.length
    ? criticalCoverageResults.reduce(
        (sum, result) => sum + (result.metrics.criticalFactCoverageAt5 ?? 0),
        0,
      ) / criticalCoverageResults.length
    : null;

  const criticalBudgetedResults = successfulResults.filter(
    ({ budgetedEvidence }) =>
      budgetedEvidence.expanded.criticalFactRecall !== null,
  );
  const meanBudgetedCriticalFactRecall = criticalBudgetedResults.length
    ? criticalBudgetedResults.reduce(
        (sum, result) =>
          sum + (result.budgetedEvidence.expanded.criticalFactRecall ?? 0),
        0,
      ) / criticalBudgetedResults.length
    : null;

  const timestamp = new Date().toISOString();
  const reportDatasetDirectory = getSourceReportDatasetDirectory(dataset);
  const resultDirectory = fileURLToPath(
    new URL(
      `../../../.eval-results/knowledge-base-retrieval/source-grounded/${reportDatasetDirectory}/${retrievalName}`,
      import.meta.url,
    ),
  );
  const reportPath = `${resultDirectory}/run-${timestamp.replace(/[.:]/g, "-")}.json`;
  const casesPath = `${sourceDirectory}/${getSourceCasesFile(dataset)}`;
  const [codeRevision, corpusSha256, casesSha256] = await Promise.all([
    getCodeRevisionMetadata(),
    getFileSha256(`${sourceDirectory}/corpus.v1.jsonl`),
    getFileSha256(casesPath),
  ]);

  const report = {
    metadata: {
      timestamp,
      dataset,
      corpusVersion: "v1",
      corpusSha256,
      casesSha256,
      codeRevision,
      retrievalName,
      ...getRetrievalMetadata(retrievalName),
      corpusType: "source-documents-chunked-by-production-pipeline",
      chunkerVersion,
      chunkTargetTokens,
      chunkOverlapTokens,
      contextExpansionRadius: knowledgeBaseContextChunkRadius,
      evidenceTokenBudget:
        aiAnswerRetrievalLimits.sources.KNOWLEDGE_BASE.maxEvidenceTokens,
      evidenceTokenCounter:
        "configured Knowledge Base chunk tokenizer over serialized evidence; estimate only",
      documentCount: documents.length,
      passageCount: passages.length,
      embeddingInputCount,
      embeddingMetadata,
      denseVectors: getDenseEmbeddingMetadata(),
    },
    summary: {
      totalCases: results.length,
      successfulExecutions: successfulResults.length,
      executionFailures: results.length - successfulResults.length,
      meanFactRecallAt5: averageFactRecallAt5,
      meanMatchedOnlyFactRecallAt5: averageMatchedOnlyFactRecallAt5,
      meanExpandedFactRecallAt5: averageFactRecallAt5,
      meanCriticalFactCoverageAt5,
      meanBudgetedCriticalFactRecall,
      meanBudgetedMatchedFactRecall: averageBudgetedMatchedFactRecall,
      meanBudgetedExpandedFactRecall: averageBudgetedExpandedFactRecall,
      meanFactNdcgAt5: successfulResults.length
        ? successfulResults.reduce(
            (sum, result) => sum + result.metrics.factNdcgAt5,
            0,
          ) / successfulResults.length
        : null,
      casesWithAllFactsSatisfiedAt5: successfulResults.filter(
        ({ metrics }) => metrics.allFactsSatisfiedAt5,
      ).length,
      casesWithAllBudgetedFactsMatchedOnly: successfulResults.filter(
        ({ budgetedEvidence }) =>
          budgetedEvidence.matchedOnly.allFactsSatisfied,
      ).length,
      casesWithAllBudgetedFactsExpanded: successfulResults.filter(
        ({ budgetedEvidence }) => budgetedEvidence.expanded.allFactsSatisfied,
      ).length,
    },
    cases: results,
  };

  await mkdir(resultDirectory, { recursive: true });

  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(
    `Knowledge Base source-document retrieval eval: ${dataset} / v1 / ${retrievalName}`,
  );
  console.log(`Documents: ${documents.length}; passages: ${passages.length}`);
  console.log(
    `Cases: ${results.length}; execution failures: ${results.length - successfulResults.length}`,
  );
  console.log(`Mean fact recall@5: ${averageFactRecallAt5 ?? "n/a"}`);
  console.log(
    `Mean critical fact coverage@5: ${meanCriticalFactCoverageAt5 ?? "n/a"}`,
  );
  console.log(
    `Matched-only fact recall@5: ${averageMatchedOnlyFactRecallAt5 ?? "n/a"}; with context expansion: ${averageFactRecallAt5 ?? "n/a"}`,
  );
  console.log(
    `Mean fact nDCG@5: ${report.summary.meanFactNdcgAt5 ?? "n/a"}; budgeted fact recall: ${averageBudgetedExpandedFactRecall ?? "n/a"}; budgeted critical fact recall: ${meanBudgetedCriticalFactRecall ?? "n/a"}`,
  );
  console.log(`Report: ${reportPath}`);
};

void run()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(closeSparseEmbeddingWorker);
