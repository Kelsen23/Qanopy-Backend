# Knowledge Base Retrieval

The production retrieval architecture is Dense v1.

The production entrypoint is `knowledge-base-search.service.ts`. The AI Answer
tool calls this entrypoint to retrieve evidence from the active Knowledge Base.

## Production code

- `dense/knowledge-base-dense-retrieval.service.ts` retrieves stored document
  embeddings from the process-local HNSW index, validates active sources and
  revisions, applies filters, and returns ranked candidates.
- `dense/knowledge-base-dense-corpus.service.ts` builds and refreshes the
  process-local index from active Knowledge Base documents and their stored
  dense embeddings.
- `retrieval.types.ts` contains the candidate and filter contracts shared by
  the production path and the offline evaluation adapters.

## Offline benchmark code

- `dense/knowledge-base-dense-exact-retrieval.service.ts` is the exhaustive
  cosine-similarity reference used to compare approximate dense retrieval.
- `dense/knowledge-base-dense-hnsw-retrieval.service.ts` is the in-memory HNSW
  adapter used by the evaluation corpus. It is separate from the production
  MongoDB-backed entrypoint, but uses the same HNSW builder and defaults.
- `bm25/` contains lexical retrieval used only by the benchmark.
- `splade/` contains sparse retrieval used only by the benchmark.
- `hybrid/` contains reciprocal-rank fusion combinations used only by the
  benchmark.
- `knowledge-base-retrieval-suite.service.ts` assembles those strategies for
  evaluation. It is not the production retrieval entrypoint.

Offline retrieval implementations and the suite must not be imported into
application request or worker paths unless a strategy is explicitly promoted.

## Evaluation

The evaluation suites are under `evals/knowledge-base-retrieval/`. Both runners
support `dense-exact-v1`, `dense-hnsw-v1`, `bm25-v1`, `splade-v1`,
`dense-bm25-rrf-v1`, `dense-splade-rrf-v1`, and `bm25-splade-rrf-v1`.

Run the synthetic corpus with:

```bash
npm run eval:knowledge-base-retrieval:synthetic -- --dataset=dev --retrieval=dense-hnsw-v1
```

Run the source-grounded corpus with:

```bash
npm run eval:knowledge-base-retrieval:source-grounded -- --dataset=dev --retrieval=dense-hnsw-v1
```

Reports are written under `.eval-results/knowledge-base-retrieval/synthetic/`
and `.eval-results/knowledge-base-retrieval/source-grounded/`, grouped by
dataset and retrieval name. The holdout reports use `holdout-v1` in the dataset
directory.
