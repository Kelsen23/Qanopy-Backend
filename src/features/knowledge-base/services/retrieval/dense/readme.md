# Dense Retrieval

This directory contains the production Dense v1 retrieval path and the offline
dense evaluation adapters.

The production entrypoint is `../knowledge-base-search.service.ts`.

## Production runtime

`knowledge-base-dense-retrieval.service.ts` embeds a query with the configured
embedding route, searches the process-local HNSW index, and validates returned
chunks against enabled sources and active document revisions before returning
them. `knowledge-base-dense-corpus.service.ts` builds that index from stored
embeddings for active Knowledge Base revisions and refreshes it when its cache
expires or the document state changes.

Production HNSW index mechanics come from
`src/infrastructure/retrieval/ann/hnsw-vector-index.service.ts`. Its defaults
are `M=16`, `efConstruction=200`, `efSearch=800`, and random seed `100`. These
are the production settings selected for the current Dense v1 architecture.

Document embeddings are produced by the Knowledge Base indexing worker and
stored before retrieval can use them. The configured embedding provider and
model come from the shared LLM Gateway configuration.

## Offline evaluation adapters

- `knowledge-base-dense-exact-retrieval.service.ts` scores every eligible
  passage with cosine similarity and serves as the exact-search reference.
- `knowledge-base-dense-hnsw-retrieval.service.ts` builds an in-memory index
  over the supplied benchmark corpus. `dense-hnsw-v1` uses `M=16`,
  `efConstruction=200`, `efSearch=800`, and random seed `100`.

These adapters are selected through
`evals/knowledge-base-retrieval/shared/retrievals.ts` and are not called by the
production search entrypoint. The production corpus comes from MongoDB and
persisted embeddings; the evaluation adapter operates on a supplied in-memory
corpus. Both use the same HNSW parameters, including `efSearch=800`.
