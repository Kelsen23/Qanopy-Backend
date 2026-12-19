# Web Search

`executeWebSearchToolCall` is the tool-call entry point. It accepts model-provided query, freshness, and domain filters, plus trusted usage counters from the caller.

The entry point enforces the remaining generation-wide budgets and the configured Web Search per-source ceilings. It builds a bounded Brave Search request, applies the shared provider rate limit, and selects source snippets that fit the remaining evidence-token budget.

Web Search returns provider-derived source URLs, titles, domains, snippets, and retrieval metadata. Provider failures, rate limits, invalid responses, invalid arguments, and empty usable results have distinct statuses in the Web Search result schema.
