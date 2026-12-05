import type { LLMMetadata } from "../../src/infrastructure/llm-gateway/services/llm-gateway.types.js";

import llmGateway from "../../src/infrastructure/llm-gateway/services/llm-gateway.service.js";

import type {
  WebSearchEvalCase,
  WebSearchEvalEvidence,
  WebSearchEvalJudgeBatchResult,
} from "./schema.js";
import { webSearchEvalJudgeBatchSchema } from "./schema.js";
import { webSearchEvalJudgePrompt } from "./judge.prompt.js";

type WebSearchJudgeItem = {
  caseId: string;
  query: string;
  referenceFacts: WebSearchEvalCase["assertions"]["referenceFacts"];
  results: Array<WebSearchEvalEvidence & { rank: number }>;
};

type WebSearchJudgeExecution = {
  result: WebSearchEvalJudgeBatchResult;
  metadata: LLMMetadata;
};

const DEFAULT_WEB_SEARCH_JUDGE_BATCH_SIZE = 1;

const judgeWebSearchBatch = async ({
  items,
}: {
  items: WebSearchJudgeItem[];
}): Promise<WebSearchJudgeExecution> => {
  if (items.length === 0) {
    throw new Error("Web search judge batch must contain at least one case");
  }

  const response = await llmGateway.generate({
    feature: "webSearchEvalJudge",
    mode: "json",
    messages: [
      { role: "system", content: webSearchEvalJudgePrompt },
      { role: "user", content: JSON.stringify({ cases: items }) },
    ],
    temperature: 0,
    maxTokens: 2500,
    structuredOutput: { enabled: true, required: false },
    schema: webSearchEvalJudgeBatchSchema,
  });

  if (response.mode !== "json") {
    throw new Error("Web search eval judge response was not JSON");
  }

  const expectedCaseIds = new Set(items.map(({ caseId }) => caseId));
  const actualCaseIds = new Set(
    response.data.judgments.map(({ caseId }) => caseId),
  );

  if (
    response.data.judgments.length !== items.length ||
    actualCaseIds.size !== expectedCaseIds.size ||
    [...expectedCaseIds].some((caseId) => !actualCaseIds.has(caseId))
  ) {
    throw new Error(
      "Web search eval judge did not return exactly one judgment for every case",
    );
  }

  const itemsByCaseId = new Map(items.map((item) => [item.caseId, item]));
  for (const judgment of response.data.judgments) {
    const item = itemsByCaseId.get(judgment.caseId);
    if (!item) continue;

    const factIds = new Set(item.referenceFacts.map(({ id }) => id));
    const ranks = new Set<number>();
    for (const resultJudgment of judgment.resultJudgments) {
      if (
        resultJudgment.rank > item.results.length ||
        ranks.has(resultJudgment.rank)
      ) {
        throw new Error(
          `Web search eval judge returned an invalid result rank for case ${judgment.caseId}`,
        );
      }

      ranks.add(resultJudgment.rank);

      if (
        resultJudgment.supportedFactIds.some((factId) => !factIds.has(factId))
      ) {
        throw new Error(
          `Web search eval judge referenced an unknown fact for case ${judgment.caseId}`,
        );
      }
    }

    if (ranks.size !== item.results.length) {
      throw new Error(
        `Web search eval judge omitted result judgments for case ${judgment.caseId}`,
      );
    }

    if (judgment.unsupportedFactIds.some((factId) => !factIds.has(factId))) {
      throw new Error(
        `Web search eval judge referenced an unknown unsupported fact for case ${judgment.caseId}`,
      );
    }
  }

  return { result: response.data, metadata: response.metadata };
};

const judgeWebSearchCases = async ({
  items,
  batchSize = DEFAULT_WEB_SEARCH_JUDGE_BATCH_SIZE,
  judge = judgeWebSearchBatch,
}: {
  items: WebSearchJudgeItem[];
  batchSize?: number;
  judge?: typeof judgeWebSearchBatch;
}) => {
  if (!Number.isSafeInteger(batchSize) || batchSize < 1) {
    throw new Error(
      "Web search eval judge batch size must be a positive integer",
    );
  }

  const judgments: WebSearchEvalJudgeBatchResult["judgments"] = [];
  const metadata: LLMMetadata[] = [];

  for (let offset = 0; offset < items.length; offset += batchSize) {
    const execution = await judge({
      items: items.slice(offset, offset + batchSize),
    });

    judgments.push(...execution.result.judgments);
    metadata.push(execution.metadata);
  }

  return { result: { judgments }, metadata };
};

export {
  DEFAULT_WEB_SEARCH_JUDGE_BATCH_SIZE,
  judgeWebSearchBatch,
  judgeWebSearchCases,
};

export type { WebSearchJudgeExecution, WebSearchJudgeItem };
