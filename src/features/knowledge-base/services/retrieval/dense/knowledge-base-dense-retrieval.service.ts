import { Types } from "mongoose";

import type {
  KnowledgeBaseDenseRetrievalInput,
  KnowledgeBaseRetrievalCandidate,
} from "../retrieval.types.js";

import { KnowledgeBaseIndexUnavailableError } from "../knowledge-base-search.error.js";
import llmGateway from "../../../../../infrastructure/llm-gateway/services/llm-gateway.service.js";
import { getKnowledgeBaseDenseIndex } from "./knowledge-base-dense-corpus.service.js";
import { knowledgeBaseDenseRepresentationVersion } from "../../indexing/knowledge-base-dense-embedding.service.js";

import { getLlmFeatureRoute } from "../../../../../infrastructure/llm-gateway/llm-gateway.config.js";

import {
  attachKnowledgeBaseContextChunks,
  knowledgeBaseContextChunkRadius,
  type KnowledgeBaseContextChunkRecord,
} from "../../../utils/knowledge-base-context-expansion.util.js";
import { getKnowledgeBaseDenseCandidateDepth } from "../../../utils/knowledge-base-dense-candidate-depth.util.js";

import KnowledgeChunk from "../../../models/knowledge-chunk.model.js";
import KnowledgeDocument from "../../../models/knowledge-document.model.js";
import KnowledgeSource from "../../../models/knowledge-source.model.js";

type KnowledgeBaseDenseIndex = NonNullable<
  Awaited<ReturnType<typeof getKnowledgeBaseDenseIndex>>
>;

type KnowledgeBaseChunkCandidateRecord = {
  _id: Types.ObjectId;
  documentId: Types.ObjectId;
  revisionId: Types.ObjectId;
  sourceId: Types.ObjectId;
  chunkIndex: number;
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
  sourceId: Types.ObjectId;
  activeRevisionId: Types.ObjectId;
};

type EnabledSourceRecord = {
  _id: Types.ObjectId;
};

type KnowledgeBaseContextChunkDocument = {
  _id: Types.ObjectId;
  documentId: Types.ObjectId;
  revisionId: Types.ObjectId;
  chunkIndex: number;
  text: string;
  headingPath: string[];
};

const knowledgeBaseDenseRetrievalVersion = "dense-hnsw-v1";
const knowledgeBaseDenseMaximumCandidateDepth = 1000;

const matchesRetrievalFilters = (
  candidate: KnowledgeBaseChunkCandidateRecord,
  filters: KnowledgeBaseDenseRetrievalInput["filters"],
) => {
  if (!filters) return true;

  if (
    filters.sourceType &&
    filters.sourceType !== "BOTH" &&
    candidate.sourceType !== filters.sourceType
  ) {
    return false;
  }

  if (
    filters.technology &&
    candidate.technology?.trim().toLowerCase() !==
      filters.technology.trim().toLowerCase()
  ) {
    return false;
  }

  if (
    filters.version &&
    (candidate.versions ?? []).length > 0 &&
    !candidate.versions.includes(filters.version)
  ) {
    return false;
  }

  return true;
};

const findKnowledgeBaseDenseCandidates = async ({
  query,
  limit,
  filters,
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
  const index = await getKnowledgeBaseDenseIndex(configuredModel);

  if (!index) {
    const enabledSources = await KnowledgeSource.find({ enabled: true })
      .select("_id")
      .lean<EnabledSourceRecord[]>();
    const enabledSourceIds = enabledSources.map(({ _id }) => _id);
    const activeDocument = enabledSourceIds.length
      ? await KnowledgeDocument.exists({
          sourceId: { $in: enabledSourceIds },
          status: "ACTIVE",
          activeRevisionId: { $exists: true, $ne: null },
        })
      : null;

    if (activeDocument) {
      throw new KnowledgeBaseIndexUnavailableError();
    }

    return [];
  }

  const embedding = await llmGateway.embed({
    input: query,
    inputType: "query",
  });

  if (embedding.metadata.model !== configuredModel) {
    throw new Error(
      `Knowledge Base query used unexpected embedding model ${embedding.metadata.model}`,
    );
  }

  if (embedding.embedding.length !== index.dimensions) {
    throw new Error(
      "Knowledge Base query and document embedding dimensions differ",
    );
  }

  const loadEligibleCandidates = async (
    matches: ReturnType<KnowledgeBaseDenseIndex["search"]>,
  ): Promise<KnowledgeBaseRetrievalCandidate[]> => {
    if (matches.length === 0) return [];

    const chunks = await KnowledgeChunk.find({
      _id: { $in: matches.map(({ id }) => new Types.ObjectId(id)) },
    })
      .select(
        "_id documentId revisionId sourceId chunkIndex text headingPath contentType canonicalUrl title publisher sourceType technology versions",
      )
      .lean<KnowledgeBaseChunkCandidateRecord[]>();

    const chunkById = new Map(
      chunks.map((chunk) => [String(chunk._id), chunk]),
    );

    const documents = await KnowledgeDocument.find({
      _id: { $in: chunks.map(({ documentId }) => documentId) },
      status: "ACTIVE",
    })
      .select("_id sourceId activeRevisionId")
      .lean<ActiveDocumentRecord[]>();

    const activeRevisionByDocumentId = new Map(
      documents.map((document) => [
        String(document._id),
        String(document.activeRevisionId),
      ]),
    );

    const enabledSources = await KnowledgeSource.find({
      _id: { $in: documents.map(({ sourceId }) => sourceId) },
      enabled: true,
    })
      .select("_id")
      .lean<EnabledSourceRecord[]>();
    const enabledSourceIds = new Set(
      enabledSources.map(({ _id }) => String(_id)),
    );

    return matches.flatMap(({ id, distance, payload }) => {
      const chunk = chunkById.get(id);
      const activeRevisionId = activeRevisionByDocumentId.get(
        payload.documentId,
      );

      if (
        !chunk ||
        String(chunk.documentId) !== payload.documentId ||
        String(chunk.revisionId) !== payload.revisionId ||
        activeRevisionId !== payload.revisionId ||
        !enabledSourceIds.has(String(chunk.sourceId)) ||
        !matchesRetrievalFilters(chunk, filters)
      ) {
        return [];
      }

      return [
        {
          chunkId: id,
          chunkIndex: chunk.chunkIndex,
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
          contextChunks: [],
          retrievalVersion: knowledgeBaseDenseRetrievalVersion,
          model: configuredModel,
          representationVersion: knowledgeBaseDenseRepresentationVersion,
        },
      ];
    });
  };

  const maximumCandidateDepth = Math.max(
    limit,
    knowledgeBaseDenseMaximumCandidateDepth,
  );
  let candidateDepth = Math.min(
    getKnowledgeBaseDenseCandidateDepth(limit),
    maximumCandidateDepth,
  );
  let candidates: KnowledgeBaseRetrievalCandidate[] = [];

  while (true) {
    const matches = index.search(embedding.embedding, candidateDepth);
    candidates = await loadEligibleCandidates(matches);

    if (
      candidates.length >= limit ||
      matches.length < candidateDepth ||
      candidateDepth >= maximumCandidateDepth
    ) {
      break;
    }

    candidateDepth = Math.min(candidateDepth * 2, maximumCandidateDepth);
  }

  candidates = candidates.slice(0, limit);

  if (candidates.length === 0) return candidates;

  const contextChunkDocuments = await KnowledgeChunk.find({
    $or: candidates.map((candidate) => ({
      documentId: new Types.ObjectId(candidate.documentId),
      revisionId: new Types.ObjectId(candidate.revisionId),
      headingPath: candidate.headingPath,
      chunkIndex: {
        $gte: Math.max(
          0,
          candidate.chunkIndex - knowledgeBaseContextChunkRadius,
        ),
        $lte: candidate.chunkIndex + knowledgeBaseContextChunkRadius,
      },
    })),
  })
    .select("_id documentId revisionId chunkIndex text headingPath")
    .lean<KnowledgeBaseContextChunkDocument[]>();
  const contextChunks: KnowledgeBaseContextChunkRecord[] =
    contextChunkDocuments.map((contextChunk) => ({
      chunkId: String(contextChunk._id),
      documentId: String(contextChunk.documentId),
      revisionId: String(contextChunk.revisionId),
      chunkIndex: contextChunk.chunkIndex,
      headingPath: contextChunk.headingPath,
      text: contextChunk.text,
    }));

  return attachKnowledgeBaseContextChunks(
    candidates,
    contextChunks,
    knowledgeBaseContextChunkRadius,
  );
};

export {
  findKnowledgeBaseDenseCandidates,
  knowledgeBaseContextChunkRadius,
  knowledgeBaseDenseRetrievalVersion,
};
