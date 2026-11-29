import { Types } from "mongoose";

import type {
  KnowledgeBaseDenseRetrievalInput,
  KnowledgeBaseRetrievalCandidate,
} from "../retrieval.types.js";

import llmGateway from "../../../../../infrastructure/llmGateway/services/llmGateway.service.js";
import { getKnowledgeBaseDenseIndex } from "./knowledgeBaseDenseCorpus.service.js";
import { knowledgeBaseDenseRepresentationVersion } from "../../indexing/knowledgeBaseDenseEmbedding.service.js";

import { getLlmFeatureRoute } from "../../../../../infrastructure/llmGateway/llmGateway.config.js";

import KnowledgeChunk from "../../../models/knowledgeChunk.model.js";
import KnowledgeDocument from "../../../models/knowledgeDocument.model.js";

type KnowledgeBaseChunkCandidateRecord = {
  _id: Types.ObjectId;
  documentId: Types.ObjectId;
  revisionId: Types.ObjectId;
  text: string;
  headingPath: string[];
  contentType: KnowledgeBaseRetrievalCandidate["contentType"];
  canonicalUrl: string;
  title: string;
  publisher: string;
  sourceType: KnowledgeBaseRetrievalCandidate["sourceType"];
  technology?: string;
  versions: string[];
};

type ActiveDocumentRecord = {
  _id: Types.ObjectId;
  activeRevisionId: Types.ObjectId;
};

const knowledgeBaseDenseRetrievalVersion = "dense-hnsw-v1";
const candidateOversampleFactor = 5;
const minimumCandidateLimit = 101;

const findKnowledgeBaseDenseCandidates = async ({
  query,
  limit,
}: KnowledgeBaseDenseRetrievalInput): Promise<
  KnowledgeBaseRetrievalCandidate[]
> => {
  if (!query.trim()) {
    throw new Error("Knowledge Base retrieval requires a non-empty query");
  }

  if (!Number.isInteger(limit) || limit < 1) {
    throw new Error(
      "Knowledge Base retrieval limit must be a positive integer",
    );
  }

  const configuredModel = getLlmFeatureRoute("embeddings").primary.model;
  const embedding = await llmGateway.embed({
    input: query,
    inputType: "query",
  });

  if (embedding.metadata.model !== configuredModel) {
    throw new Error(
      `Knowledge Base query used unexpected embedding model ${embedding.metadata.model}`,
    );
  }

  const index = await getKnowledgeBaseDenseIndex(configuredModel);

  if (!index) return [];

  if (embedding.embedding.length !== index.dimensions) {
    throw new Error(
      "Knowledge Base query and document embedding dimensions differ",
    );
  }

  const matches = index.search(
    embedding.embedding,
    Math.max(limit * candidateOversampleFactor, minimumCandidateLimit),
  );

  if (matches.length === 0) return [];

  const chunks = await KnowledgeChunk.find({
    _id: { $in: matches.map(({ id }) => new Types.ObjectId(id)) },
  })
    .select(
      "_id documentId revisionId text headingPath contentType canonicalUrl title publisher sourceType technology versions",
    )
    .lean<KnowledgeBaseChunkCandidateRecord[]>();
  const chunkById = new Map(chunks.map((chunk) => [String(chunk._id), chunk]));
  const documents = await KnowledgeDocument.find({
    _id: { $in: chunks.map(({ documentId }) => documentId) },
    status: "ACTIVE",
  })
    .select("_id activeRevisionId")
    .lean<ActiveDocumentRecord[]>();
  const activeRevisionByDocumentId = new Map(
    documents.map((document) => [
      String(document._id),
      String(document.activeRevisionId),
    ]),
  );

  return matches
    .flatMap(({ id, distance, payload }) => {
      const chunk = chunkById.get(id);
      const activeRevisionId = activeRevisionByDocumentId.get(
        payload.documentId,
      );

      if (
        !chunk ||
        String(chunk.documentId) !== payload.documentId ||
        String(chunk.revisionId) !== payload.revisionId ||
        activeRevisionId !== payload.revisionId
      ) {
        return [];
      }

      return [
        {
          chunkId: id,
          documentId: payload.documentId,
          revisionId: payload.revisionId,
          text: chunk.text,
          headingPath: chunk.headingPath,
          contentType: chunk.contentType,
          canonicalUrl: chunk.canonicalUrl,
          title: chunk.title,
          publisher: chunk.publisher,
          sourceType: chunk.sourceType,
          technology: chunk.technology,
          versions: chunk.versions,
          score: 1 - distance,
          retrievalVersion: knowledgeBaseDenseRetrievalVersion,
          model: configuredModel,
          representationVersion: knowledgeBaseDenseRepresentationVersion,
        },
      ];
    })
    .slice(0, limit);
};

export { findKnowledgeBaseDenseCandidates, knowledgeBaseDenseRetrievalVersion };
