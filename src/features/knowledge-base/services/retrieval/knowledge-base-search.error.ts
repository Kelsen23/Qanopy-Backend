class KnowledgeBaseIndexUnavailableError extends Error {
  constructor() {
    super("Knowledge Base dense index is unavailable");
    this.name = "KnowledgeBaseIndexUnavailableError";
  }
}

export { KnowledgeBaseIndexUnavailableError };
