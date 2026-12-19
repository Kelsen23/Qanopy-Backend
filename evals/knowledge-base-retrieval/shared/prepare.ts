import { createHash } from "node:crypto";

import type {
  KnowledgeBaseRetrievalCorpus,
  KnowledgeBaseRetrievalDocument,
  KnowledgeBaseSparseVector,
} from "../../../src/features/knowledge-base/services/retrieval/retrieval.types.js";
import type { LLMMetadata } from "../../../src/infrastructure/llm-gateway/services/llm-gateway.types.js";

import type { RetrievalName } from "./retrievals.js";

import { generateKnowledgeBaseSparseEmbeddings } from "../../../src/features/knowledge-base/services/retrieval/splade/knowledge-base-splade-embedding.service.js";
import llmGateway from "../../../src/infrastructure/llm-gateway/services/llm-gateway.service.js";
import { getLlmFeatureRoute } from "../../../src/infrastructure/llm-gateway/llm-gateway.config.js";
import {
  createDenseEmbeddingCache,
  fingerprintDenseEmbeddings,
} from "../../shared/dense-embedding-cache.js";

type RetrievalCorpusPassage = Omit<
  KnowledgeBaseRetrievalDocument,
  "denseVector" | "sparseVector"
>;

const needsDenseRepresentation = (retrievalName: RetrievalName) =>
  retrievalName.includes("dense");

const needsSparseRepresentation = (retrievalName: RetrievalName) =>
  retrievalName.includes("splade");

const buildEmbeddingInput = ({
  title,
  headingPath,
  text,
}: RetrievalCorpusPassage) =>
  `Title: ${title}\nSection: ${headingPath.join(" > ")}\nContent: ${text}`;

const embedInBatches = async (
  inputs: string[],
  inputType: "query" | "document",
  metadata: LLMMetadata[],
  embeddingCache: Awaited<ReturnType<typeof createDenseEmbeddingCache>>,
  provider: string,
  model: string,
) => {
  const embeddings: number[][] = [];

  for (let start = 0; start < inputs.length; start += 64) {
    const batch = inputs.slice(start, start + 64);
    const batchEmbeddings = await embeddingCache.embed({
      inputs: batch,
      provider,
      model,
      inputType,
      embedBatch: async (missingInputs) => {
        const result = await llmGateway.embedBatch({
          input: missingInputs,
          inputType,
        });
        metadata.push(result.metadata);
        return result.embeddings;
      },
    });
    embeddings.push(...batchEmbeddings);
  }

  return embeddings;
};

const prepareKnowledgeBaseRetrievalCorpus = async (
  passages: RetrievalCorpusPassage[],
  retrievalName: RetrievalName,
) => {
  const embeddingMetadata: LLMMetadata[] = [];
  const embeddingInputs = passages.map(buildEmbeddingInput);

  const embeddingRoute = getLlmFeatureRoute("embeddings").primary;
  const denseEmbeddingCache = needsDenseRepresentation(retrievalName)
    ? await createDenseEmbeddingCache()
    : undefined;

  const [denseVectors, sparseVectors] = await Promise.all([
    needsDenseRepresentation(retrievalName)
      ? embedInBatches(
          embeddingInputs,
          "document",
          embeddingMetadata,
          denseEmbeddingCache!,
          embeddingRoute.provider,
          embeddingRoute.model,
        )
      : Promise.resolve([]),
    needsSparseRepresentation(retrievalName)
      ? generateKnowledgeBaseSparseEmbeddings({
          inputs: embeddingInputs,
          mode: "document",
        })
      : Promise.resolve([]),
  ]);

  if (denseVectors.length && denseVectors.length !== passages.length) {
    throw new Error(
      "Dense provider returned a different vector count than passages",
    );
  }

  if (sparseVectors.length && sparseVectors.length !== passages.length) {
    throw new Error(
      "SPLADE provider returned a different vector count than passages",
    );
  }

  const documents: KnowledgeBaseRetrievalDocument[] = passages.map(
    (passage, index) => ({
      ...passage,
      denseVector: denseVectors[index] ?? [],
      ...(sparseVectors[index]
        ? {
            sparseVector: {
              indices: sparseVectors[index].indices,
              values: sparseVectors[index].values,
            } as KnowledgeBaseSparseVector,
          }
        : {}),
    }),
  );

  const denseModel = needsDenseRepresentation(retrievalName)
    ? embeddingRoute.model
    : "not-used";
  const sparseModel =
    sparseVectors[0]?.model ??
    (needsSparseRepresentation(retrievalName) ? "splade" : "not-used");
  const sparseRepresentationVersion =
    sparseVectors[0]?.representationVersion ??
    (needsSparseRepresentation(retrievalName)
      ? "knowledge-splade-v1"
      : "not-used");
  const denseDocumentVectorFingerprint = needsDenseRepresentation(retrievalName)
    ? fingerprintDenseEmbeddings(denseVectors)
    : undefined;
  const queryVectorFingerprints = new Map<string, string>();
  const retrievalCorpus: KnowledgeBaseRetrievalCorpus = {
    documents,
    denseModel,
    denseRepresentationVersion: needsDenseRepresentation(retrievalName)
      ? "knowledge-dense-v1"
      : "not-used",
    sparseModel,
    sparseRepresentationVersion,
  };

  return {
    retrievalCorpus,
    embeddingMetadata,
    embeddingInputCount: embeddingInputs.length,
    queryEmbedding: async (query: string) => {
      const [queryDenseVectors, querySparseVectors] = await Promise.all([
        needsDenseRepresentation(retrievalName)
          ? embedInBatches(
              [query],
              "query",
              embeddingMetadata,
              denseEmbeddingCache!,
              embeddingRoute.provider,
              embeddingRoute.model,
            )
          : Promise.resolve([]),
        needsSparseRepresentation(retrievalName)
          ? generateKnowledgeBaseSparseEmbeddings({
              inputs: [query],
              mode: "query",
            })
          : Promise.resolve([]),
      ]);

      if (queryDenseVectors[0]) {
        queryVectorFingerprints.set(
          createHash("sha256").update(query).digest("hex"),
          fingerprintDenseEmbeddings(queryDenseVectors),
        );
      }

      return {
        ...(queryDenseVectors[0] ? { denseVector: queryDenseVectors[0] } : {}),
        ...(querySparseVectors[0]
          ? {
              sparseVector: {
                indices: querySparseVectors[0].indices,
                values: querySparseVectors[0].values,
              },
            }
          : {}),
      };
    },
    getDenseEmbeddingMetadata: () =>
      denseEmbeddingCache
        ? {
            cacheVersion: "dense-embeddings-v1",
            provider: embeddingRoute.provider,
            model: embeddingRoute.model,
            cache: denseEmbeddingCache.getStats(),
            documentVectorFingerprint: denseDocumentVectorFingerprint,
            queryVectorFingerprints: Object.fromEntries(
              [...queryVectorFingerprints.entries()].sort(([left], [right]) =>
                left.localeCompare(right),
              ),
            ),
          }
        : undefined,
  };
};

export { prepareKnowledgeBaseRetrievalCorpus };
