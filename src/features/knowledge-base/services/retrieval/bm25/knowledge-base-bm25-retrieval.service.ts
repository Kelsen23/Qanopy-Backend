import type {
  KnowledgeBaseRetrievalCandidate,
  KnowledgeBaseRetrievalCorpus,
  KnowledgeBaseRetrievalDocument,
  KnowledgeBaseRetrievalQuery,
} from "../retrieval.types.js";

import {
  matchesKnowledgeBaseRetrievalFilters,
  toKnowledgeBaseRetrievalCandidate,
  validateRetrievalInput,
} from "../knowledge-base-retrieval.shared.js";

const knowledgeBaseBm25RetrievalVersion = "bm25-v1";
const knowledgeBaseBm25K1 = 1.2;
const knowledgeBaseBm25B = 0.75;

const tokenizeKnowledgeBaseBm25 = (text: string) =>
  text.toLocaleLowerCase().match(/[a-z0-9]+(?:[._:/#-][a-z0-9]+)*/g) ?? [];

const buildKnowledgeBaseBm25Index = (
  documents: KnowledgeBaseRetrievalDocument[],
) => {
  const tokenizedDocuments = documents.map((document) => ({
    document,
    terms: tokenizeKnowledgeBaseBm25(
      [document.title, ...document.headingPath, document.text].join(" "),
    ),
  }));
  const documentFrequency = new Map<string, number>();
  const averageLength =
    tokenizedDocuments.length === 0
      ? 0
      : tokenizedDocuments.reduce(
          (total, entry) => total + entry.terms.length,
          0,
        ) / tokenizedDocuments.length;

  for (const { terms } of tokenizedDocuments) {
    for (const term of new Set(terms)) {
      documentFrequency.set(term, (documentFrequency.get(term) ?? 0) + 1);
    }
  }

  return { tokenizedDocuments, documentFrequency, averageLength };
};

const scoreKnowledgeBaseBm25Document = ({
  queryTerms,
  terms,
  documentFrequency,
  documentCount,
  averageLength,
}: {
  queryTerms: Set<string>;
  terms: string[];
  documentFrequency: Map<string, number>;
  documentCount: number;
  averageLength: number;
}) => {
  if (!terms.length || !documentCount) return 0;

  const termFrequency = new Map<string, number>();
  for (const term of terms) {
    termFrequency.set(term, (termFrequency.get(term) ?? 0) + 1);
  }

  let score = 0;
  for (const term of queryTerms) {
    const frequency = termFrequency.get(term) ?? 0;
    const documentCountWithTerm = documentFrequency.get(term) ?? 0;
    if (!frequency || !documentCountWithTerm) continue;

    const inverseDocumentFrequency = Math.log(
      1 +
        (documentCount - documentCountWithTerm + 0.5) /
          (documentCountWithTerm + 0.5),
    );
    const normalization =
      knowledgeBaseBm25K1 *
      (1 -
        knowledgeBaseBm25B +
        knowledgeBaseBm25B * (terms.length / Math.max(averageLength, 1)));

    score +=
      inverseDocumentFrequency *
      ((frequency * (knowledgeBaseBm25K1 + 1)) / (frequency + normalization));
  }

  return score;
};

const findKnowledgeBaseBm25Candidates = async ({
  query,
  limit,
  filters,
  corpus,
  index = buildKnowledgeBaseBm25Index(corpus.documents),
}: KnowledgeBaseRetrievalQuery & {
  corpus: KnowledgeBaseRetrievalCorpus;
  index?: ReturnType<typeof buildKnowledgeBaseBm25Index>;
}): Promise<KnowledgeBaseRetrievalCandidate[]> => {
  validateRetrievalInput({ query, limit });
  const queryTerms = new Set(tokenizeKnowledgeBaseBm25(query));
  const eligibleDocuments = new Set(
    corpus.documents
      .filter((document) =>
        matchesKnowledgeBaseRetrievalFilters(document, filters),
      )
      .map(({ chunkId }) => chunkId),
  );

  return index.tokenizedDocuments
    .filter(({ document }) => eligibleDocuments.has(document.chunkId))
    .map(({ document, terms }) => ({
      document,
      score: scoreKnowledgeBaseBm25Document({
        queryTerms,
        terms,
        documentFrequency: index.documentFrequency,
        documentCount: index.tokenizedDocuments.length,
        averageLength: index.averageLength,
      }),
    }))
    .filter(({ score }) => score > 0)
    .sort(
      (left, right) =>
        right.score - left.score ||
        left.document.chunkId.localeCompare(right.document.chunkId),
    )
    .slice(0, limit)
    .map(({ document, score }, indexPosition) => ({
      ...toKnowledgeBaseRetrievalCandidate({
        document,
        score,
        retrievalVersion: knowledgeBaseBm25RetrievalVersion,
        model: "bm25",
        representationVersion: knowledgeBaseBm25RetrievalVersion,
      }),
      diagnostics: { bm25: { rank: indexPosition + 1, score } },
    }));
};

export {
  buildKnowledgeBaseBm25Index,
  findKnowledgeBaseBm25Candidates,
  knowledgeBaseBm25B,
  knowledgeBaseBm25K1,
  knowledgeBaseBm25RetrievalVersion,
  scoreKnowledgeBaseBm25Document,
  tokenizeKnowledgeBaseBm25,
};
