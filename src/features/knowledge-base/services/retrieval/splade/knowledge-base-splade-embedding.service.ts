import { encodeSparseText } from "../../../../../infrastructure/retrieval/splade/splade-embedding-worker.service.js";

import spladeConfig from "../../../../../infrastructure/retrieval/splade/splade.config.js";

const knowledgeBaseSparseRepresentationVersion = "knowledge-splade-v1";

const generateKnowledgeBaseSparseEmbeddings = async ({
  inputs,
  mode,
}: {
  inputs: string[];
  mode: "query" | "document";
}) => {
  if (inputs.length === 0) return [];

  const vectors = await encodeSparseText(mode, inputs);
  if (vectors.length !== inputs.length) {
    throw new Error("SPLADE worker returned an unexpected vector count");
  }

  return vectors.map((vector) => ({
    ...vector,
    model: spladeConfig.model,
    representationVersion: knowledgeBaseSparseRepresentationVersion,
  }));
};

export {
  generateKnowledgeBaseSparseEmbeddings,
  knowledgeBaseSparseRepresentationVersion,
};
