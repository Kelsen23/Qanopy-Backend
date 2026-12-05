import type { KnowledgeBaseContentBlock } from "../../knowledge-base-index.type.js";

type KnowledgeBaseDenseRetrievalInput = {
  query: string;
  limit: number;
  filters?: KnowledgeBaseRetrievalFilters;
};

type KnowledgeBaseRetrievalFilters = {
  technology?: string;
  version?: string;
  sourceType?: "OFFICIAL_DOCS" | "THIRD_PARTY" | "BOTH";
};

type KnowledgeBaseRetrievalCandidate = {
  chunkId: string;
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
  retrievalVersion: string;
  model: string;
  representationVersion: string;
};

export type {
  KnowledgeBaseDenseRetrievalInput,
  KnowledgeBaseRetrievalFilters,
  KnowledgeBaseRetrievalCandidate,
};
