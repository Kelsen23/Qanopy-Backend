import type { KnowledgeBaseContentBlock } from "../../knowledge-base-index.type.js";

type KnowledgeBaseDenseRetrievalInput = {
  query: string;
  limit: number;
  filters?: KnowledgeBaseRetrievalFilters;
};

type KnowledgeBaseSparseVector = {
  indices: number[];
  values: number[];
};

type KnowledgeBaseRetrievalDocument = Omit<
  KnowledgeBaseRetrievalCandidate,
  | "score"
  | "contextChunks"
  | "retrievalVersion"
  | "model"
  | "representationVersion"
  | "diagnostics"
> & {
  denseVector: number[];
  sparseVector?: KnowledgeBaseSparseVector;
};

type KnowledgeBaseRetrievalCorpus = {
  documents: KnowledgeBaseRetrievalDocument[];
  denseModel: string;
  denseRepresentationVersion: string;
  sparseModel: string;
  sparseRepresentationVersion: string;
};

type KnowledgeBaseRetrievalQuery = {
  query: string;
  limit: number;
  filters?: KnowledgeBaseRetrievalFilters;
  denseVector?: number[];
  sparseVector?: KnowledgeBaseSparseVector;
};

type KnowledgeBaseRetrievalFunction = (
  input: KnowledgeBaseRetrievalQuery,
) => Promise<KnowledgeBaseRetrievalCandidate[]>;

type KnowledgeBaseRetrievalSuite = Record<
  KnowledgeBaseRetrievalName,
  KnowledgeBaseRetrievalFunction
>;

type KnowledgeBaseRetrievalName =
  | "dense-exact-v1"
  | "dense-hnsw-v1"
  | "bm25-v1"
  | "splade-v1"
  | "dense-bm25-rrf-v1"
  | "dense-splade-rrf-v1"
  | "bm25-splade-rrf-v1";

type KnowledgeBaseRetrievalFilters = {
  technology?: string;
  version?: string;
  sourceType?: "OFFICIAL_DOCS" | "THIRD_PARTY" | "BOTH";
};

type KnowledgeBaseRetrievalCandidate = {
  chunkId: string;
  chunkIndex: number;
  documentId: string;
  revisionId: string;
  text: string;
  headingPath: string[];
  contentType: KnowledgeBaseContentBlock["type"];
  canonicalUrl: string;
  title: string;
  publisher: string;
  sourceType: "OFFICIAL_DOCS" | "THIRD_PARTY";
  technology?: string;
  versions: string[];
  score: number;
  contextChunks: KnowledgeBaseRetrievalContextChunk[];
  retrievalVersion: string;
  model: string;
  representationVersion: string;
  diagnostics?: {
    dense?: { rank: number; score: number };
    bm25?: { rank: number; score: number };
    sparse?: { rank: number; score: number };
    rrf?: { k: number; weights: Record<string, number> };
  };
};

type KnowledgeBaseRetrievalContextChunk = {
  chunkId: string;
  chunkIndex: number;
  text: string;
};

export type {
  KnowledgeBaseDenseRetrievalInput,
  KnowledgeBaseSparseVector,
  KnowledgeBaseRetrievalDocument,
  KnowledgeBaseRetrievalCorpus,
  KnowledgeBaseRetrievalQuery,
  KnowledgeBaseRetrievalFunction,
  KnowledgeBaseRetrievalSuite,
  KnowledgeBaseRetrievalName,
  KnowledgeBaseRetrievalFilters,
  KnowledgeBaseRetrievalCandidate,
  KnowledgeBaseRetrievalContextChunk,
};
