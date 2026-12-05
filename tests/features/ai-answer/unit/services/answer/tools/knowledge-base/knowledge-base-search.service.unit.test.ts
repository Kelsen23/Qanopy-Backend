import { beforeEach, describe, expect, it, vi } from "vitest";

import { searchKnowledgeBase } from "../../../../../../../../src/features/knowledge-base/services/retrieval/knowledge-base-search.service.js";
import type { KnowledgeBaseRetrievalCandidate } from "../../../../../../../../src/features/knowledge-base/services/retrieval/retrieval.types.js";
import { executeKnowledgeBaseSearch } from "../../../../../../../../src/features/ai-answer/services/answer/tools/knowledge-base/knowledge-base-search.service.js";

vi.mock(
  "../../../../../../../../src/features/knowledge-base/services/retrieval/knowledge-base-search.service.js",
  () => ({ searchKnowledgeBase: vi.fn() }),
);

const candidate: KnowledgeBaseRetrievalCandidate = {
  chunkId: "timeout-claim",
  chunkIndex: 0,
  documentId: "session-doc",
  revisionId: "session-revision",
  text: "Access sessions expire after 30 minutes without activity.",
  headingPath: ["Sessions", "Expiration"],
  contentType: "PROSE",
  canonicalUrl: "https://docs.example.test/sessions",
  title: "Session Expiration",
  publisher: "Example",
  sourceType: "OFFICIAL_DOCS",
  versions: [],
  score: 0.9,
  contextChunks: [
    {
      chunkId: "signing-warning",
      chunkIndex: 1,
      text: "Beginning with server version 4.2, changing the signing key invalidates refresh tokens.",
    },
    {
      chunkId: "version-qualifier",
      chunkIndex: 2,
      text: "The 30-minute access-session timeout applies to versions 4.0 and later.",
    },
  ],
  retrievalVersion: "dense-hnsw-v2",
  model: "test-model",
  representationVersion: "dense-v1",
};

const countEvidenceTokens = (evidence: readonly { text: string }[]) =>
  evidence.reduce(
    (total, item) => total + item.text.trim().split(/\s+/).length,
    0,
  );

describe("Knowledge Base search evidence context", () => {
  beforeEach(() => {
    vi.mocked(searchKnowledgeBase).mockReset();
    vi.mocked(searchKnowledgeBase).mockResolvedValue([candidate]);
  });

  it("adds nearby section context while retaining the ranked chunk as citation anchor", async () => {
    const result = await executeKnowledgeBaseSearch({
      query: "session timeout version",
      remainingEvidenceTokens: 100,
      countEvidenceTokens,
    });

    expect(result.status).toBe("SEARCH_COMPLETE");

    if (result.status !== "SEARCH_COMPLETE") return;

    expect(result.evidence[0].chunkId).toBe("timeout-claim");
    expect(result.evidence[0].text).toContain("[Retrieved passage]");
    expect(result.evidence[0].text).toContain("[Adjacent section context]");
    expect(result.evidence[0].text).toContain(
      "The 30-minute access-session timeout applies to versions 4.0 and later.",
    );
    expect(result.evidenceTokensUsed).toBeLessThanOrEqual(100);
  });

  it("returns the direct passage when adjacent context exceeds the evidence budget", async () => {
    const result = await executeKnowledgeBaseSearch({
      query: "session timeout version",
      remainingEvidenceTokens: 10,
      countEvidenceTokens,
    });

    expect(result.status).toBe("SEARCH_COMPLETE");

    if (result.status !== "SEARCH_COMPLETE") return;

    expect(result.evidence[0].text).toBe(candidate.text);
    expect(result.evidenceTokensUsed).toBeLessThanOrEqual(10);
  });
});
