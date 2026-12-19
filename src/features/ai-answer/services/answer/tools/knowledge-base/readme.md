# Knowledge Base search

`executeKnowledgeBaseSearchToolCall` is the tool-call entry point. It accepts model-provided query and content filters, plus trusted usage counters and an answer-model token counter from the caller.

The entry point enforces the remaining generation-wide budgets and the configured Knowledge Base per-source ceilings. It searches the Knowledge Base index, selects eligible passages, and may expand a selected passage with adjacent section context when the expanded evidence fits the remaining token budget.

The result includes Knowledge Base provenance such as the canonical URL, publisher, source type, versions, and heading path. `INDEX_UNAVAILABLE` means the index could not serve the request; `NO_RESULTS` means no usable evidence fit the request and remaining budget. Other outcomes are described by the Knowledge Base search result schema.
