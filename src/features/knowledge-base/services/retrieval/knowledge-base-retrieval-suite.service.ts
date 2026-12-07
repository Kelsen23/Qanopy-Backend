import type {
  KnowledgeBaseRetrievalCandidate,
  KnowledgeBaseRetrievalCorpus,
  KnowledgeBaseRetrievalFunction,
  KnowledgeBaseRetrievalQuery,
  KnowledgeBaseRetrievalSuite,
} from "./retrieval.types.js";

import {
  buildKnowledgeBaseBm25Index,
  findKnowledgeBaseBm25Candidates,
} from "./bm25/knowledge-base-bm25-retrieval.service.js";
import {
  buildKnowledgeBaseDenseHnswIndex,
  findKnowledgeBaseDenseHnswCandidates,
} from "./dense/knowledge-base-dense-hnsw-retrieval.service.js";
import { findKnowledgeBaseDenseExactCandidates } from "./dense/knowledge-base-dense-exact-retrieval.service.js";
import { fuseKnowledgeBaseCandidatesByRrf } from "./hybrid/knowledge-base-rrf-retrieval.service.js";
import { knowledgeBaseRetrievalCandidateDepth } from "./knowledge-base-retrieval.shared.js";
import { findKnowledgeBaseSpladeCandidates } from "./splade/knowledge-base-splade-retrieval.service.js";

const createKnowledgeBaseRetrievalSuite = (
  corpus: KnowledgeBaseRetrievalCorpus,
): KnowledgeBaseRetrievalSuite => {
  const chunkIds = corpus.documents.map(({ chunkId }) => chunkId);

  if (new Set(chunkIds).size !== chunkIds.length) {
    throw new Error("Knowledge Base retrieval corpus chunk IDs must be unique");
  }

  const denseIndexes = new Map<
    string,
    ReturnType<typeof buildKnowledgeBaseDenseHnswIndex>
  >();

  const bm25Index = buildKnowledgeBaseBm25Index(corpus.documents);

  const getDenseIndex = (filters: KnowledgeBaseRetrievalQuery["filters"]) => {
    const key = JSON.stringify([
      filters?.sourceType ?? "BOTH",
      filters?.technology?.trim().toLowerCase() ?? "",
      filters?.version ?? "",
    ]);

    if (denseIndexes.has(key)) return denseIndexes.get(key) ?? null;

    const index = buildKnowledgeBaseDenseHnswIndex(corpus, filters);

    denseIndexes.set(key, index);
    return index;
  };

  const retrieve =
    (
      fn: (
        input: KnowledgeBaseRetrievalQuery & {
          corpus: KnowledgeBaseRetrievalCorpus;
        },
      ) => Promise<KnowledgeBaseRetrievalCandidate[]>,
    ): KnowledgeBaseRetrievalFunction =>
    (input) =>
      fn({ ...input, corpus });

  const denseExact = retrieve(findKnowledgeBaseDenseExactCandidates);

  const denseHnsw = (input: KnowledgeBaseRetrievalQuery) =>
    findKnowledgeBaseDenseHnswCandidates({
      ...input,
      corpus,
      index: getDenseIndex(input.filters),
    });

  const bm25 = (input: KnowledgeBaseRetrievalQuery) =>
    findKnowledgeBaseBm25Candidates({
      ...input,
      corpus,
      index: bm25Index,
    });

  const splade = retrieve(findKnowledgeBaseSpladeCandidates);

  const retrieveHybrid =
    (
      retrievalVersion: string,
      branches: Array<"dense" | "bm25" | "sparse">,
    ): KnowledgeBaseRetrievalFunction =>
    async (input) => {
      const branchLimit = Math.max(
        input.limit,
        knowledgeBaseRetrievalCandidateDepth,
      );
      const branchInput = { ...input, limit: branchLimit };
      const branchResults = await Promise.all(
        branches.map(async (branch) => {
          const candidates =
            branch === "dense"
              ? await denseHnsw(branchInput)
              : branch === "bm25"
                ? await bm25(branchInput)
                : await splade(branchInput);
          return { name: branch, candidates };
        }),
      );

      return fuseKnowledgeBaseCandidatesByRrf({
        branches: branchResults,
        limit: input.limit,
        retrievalVersion,
      });
    };

  return {
    "dense-exact-v1": denseExact,
    "dense-hnsw-v1": denseHnsw,
    "bm25-v1": bm25,
    "splade-v1": splade,
    "dense-bm25-rrf-v1": retrieveHybrid("dense-bm25-rrf-v1", ["dense", "bm25"]),
    "dense-splade-rrf-v1": retrieveHybrid("dense-splade-rrf-v1", [
      "dense",
      "sparse",
    ]),
    "bm25-splade-rrf-v1": retrieveHybrid("bm25-splade-rrf-v1", [
      "bm25",
      "sparse",
    ]),
  };
};

export { createKnowledgeBaseRetrievalSuite };
