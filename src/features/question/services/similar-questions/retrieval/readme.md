# Similar Questions Retrieval

The production retrieval architecture is Dense v1.

The production entrypoint is `../similarQuestionsSearch.service.ts`.

The entrypoint uses `dense/` and `retrieval.types.ts` to load eligible current versions, score stored embeddings, validate candidates, and return ranked results.

## Production code

- `dense/` contains the production corpus, scoring, and eligibility validation services. It uses the shared HNSW builder in `src/infrastructure/retrieval/ann/` for index mechanics.
- `retrieval.types.ts` contains the shared input and candidate types used by the production seam and offline adapters.

## Offline benchmark code

- `bm25/` contains lexical retrieval used only by benchmarks.
- `splade/` contains sparse retrieval used only by benchmarks.
- `colbert/` contains multivector retrieval used only as a benchmark reference.
- `hybrid/` contains experimental fusion and candidate-expansion strategies.
- `reranker/` contains the benchmark-only Dense reranker.

Offline implementations must not be imported into application request or worker paths unless explicitly promoted.

## Evaluation

The runner is `evals/similar-questions-retrieval/run.ts` and defaults to `dense-v1`.

Development and holdout datasets report ranking quality using Recall, nDCG, and MRR. Regression cases use explicit retrieval and pairwise ranking assertions instead; their aggregate ranking metrics are omitted. Reports separate execution status from assertion status, and the regression command exits non-zero when an assertion or execution fails.

Run the production architecture with:

```bash
npm run eval:similar-questions-retrieval -- --dataset=dev --retrieval=dense-v1
```

Run behavioral regression assertions with:

```bash
npm run eval:similar-questions-retrieval -- --dataset=regression --retrieval=dense-v1
```

Run an offline architecture only when its optional worker and configuration are installed.

Reports are written to `.eval-results/similar-questions-retrieval/<dataset>/<retrieval-name>/`.
