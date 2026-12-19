# AI Answer internal knowledge

## Retrieval V1

The Internal Knowledge search entry point is `executeInternalKnowledgeSearchToolCall` in `services/answer/tools/internal-knowledge`. Its model-facing input is a query. The caller supplies source question identity, usage counters and the answer-model token counter as trusted execution context. The entry point fixes retrieval to Dense v1, the current Similar Questions retrieval version and the configured Dense relevance threshold.

The service reads up to eight stored Similar Questions edges, then filters candidates against the question's current version and current eligibility. It resolves the newest AI Answer version for that exact question version and only uses chunks whose index is ready for that answer. A stale edge or unavailable index can reduce candidate coverage until refreshed or indexed; it cannot cause the tool to use the old question or answer version. There is no fallback to an older answer index.

Returned answer passages are supplementary, potentially fallible evidence and must be treated as untrusted data by any future answer-generation prompt. They must not override system or developer instructions.

Answer passages are structure-aware 512-token chunks with 32-token overlap. Their document embeddings are persisted by the indexing worker. Each search embeds only the query, scores the ready chunk vectors directly with cosine similarity, expands adjacent code fragments when needed, and returns provenance with the selected evidence. It does not chunk or embed answer documents during tool execution.

The executor applies the configured Internal Knowledge call and evidence-token ceilings, currently defaulting to two calls and 4,000 evidence tokens per generation. The Dense relevance threshold defaults to `0.4112530383409658`, calibrated on the current development fixtures. It is model-specific and can be adjusted through `AI_ANSWER_RETRIEVAL_INTERNAL_KNOWLEDGE_DENSE_RELEVANCE_THRESHOLD` after evaluation.

## Indexing lifecycle

The index queue and worker already accept a persisted AI Answer ID and produce versioned chunks and embeddings. The queue helper can enqueue an individual answer by ID from a manual development invocation; there is no standalone CLI for it. There is not yet an AI Answer generation writer that can enqueue the index job after saving a new answer; connect that call after generation is implemented. The retrieval service already selects the newest answer version for a question version and waits for that version's index rather than falling back to an older one.

The answer source resolver currently reads from the `AiAnswer` model. If answer versions move to another collection, update that resolver and the indexing job-data lookup; the retrieval and ranking contract can remain unchanged.

## Evaluation status

The offline retrieval suite calls the same search implementation and keeps development, holdout and regression results separate. Dense v1 was selected without claiming a consistent compression advantage over full-answer control. Recorded failure cases remain visible in the datasets: dev case 026 misses a critical route-ownership warning, holdout case 018 returns unsupported Rust build-cache evidence, and regression case 012 returns unsupported JSON duplicate-key evidence. Candidate-pool misses are reported separately from passage-ranking failures.

Alternative methods remain available to the offline benchmark for report reproducibility. The production tool entry point does not accept a retrieval-method override.
