import { beforeEach, describe, expect, it, vi } from "vitest";
import { Types } from "mongoose";

import type { KnowledgeBaseCrawlSource } from "../../../../../../src/features/knowledge-base/knowledge-base-crawl.type.js";

const { createCrawler, markVerificationAttempted, mockDocuments, discover } =
  vi.hoisted(() => ({
    createCrawler: vi.fn(),
    markVerificationAttempted: vi.fn(),
    mockDocuments: vi.fn(),
    discover: vi.fn(),
  }));

vi.mock(
  "../../../../../../src/features/knowledge-base/services/crawl/knowledge-base-crawl-discovery.service.js",
  () => ({ discoverKnowledgeBaseUrls: discover }),
);
vi.mock(
  "../../../../../../src/features/knowledge-base/services/crawl/knowledge-base-page-request-handler.service.js",
  () => ({ createKnowledgeBasePageCrawler: createCrawler }),
);
vi.mock(
  "../../../../../../src/features/knowledge-base/services/crawl/knowledge-base-revision-persistence.service.js",
  () => ({
    markKnowledgeDocumentsVerificationAttempted: markVerificationAttempted,
  }),
);
vi.mock(
  "../../../../../../src/features/knowledge-base/utils/knowledge-base-url-policy.util.js",
  () => ({ isUrlAllowed: () => true }),
);
vi.mock(
  "../../../../../../src/features/knowledge-base/models/knowledge-document.model.js",
  () => ({ default: { find: mockDocuments } }),
);

import { crawlKnowledgeBasePages } from "../../../../../../src/features/knowledge-base/services/crawl/knowledge-base-page-crawler.service.js";

describe("knowledge base page crawler", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    discover.mockResolvedValue({
      urls: new Set(["https://docs.example.test/new-page"]),
      robotsByOrigin: new Map(),
    });
    createCrawler.mockReturnValue({
      run: vi.fn().mockResolvedValue(undefined),
      stop: vi.fn(),
    });
    markVerificationAttempted.mockResolvedValue(undefined);
  });

  it("reserves bounded crawl capacity to recheck active pages missing from discovery", async () => {
    const staleDocument = {
      _id: { toString: () => "stale-document-id" },
      canonicalUrl: "https://docs.example.test/removed-from-sitemap",
    };

    const missingDocument = {
      _id: { toString: () => "missing-document-id" },
      canonicalUrl: "https://docs.example.test/previously-404",
    };
    const missingQuery = createQuery([missingDocument]);
    const staleQuery = createQuery([staleDocument]);

    mockDocuments
      .mockReturnValueOnce(missingQuery)
      .mockReturnValueOnce(staleQuery);
    const source = createSource(4);
    const counts = createCounts();

    await crawlKnowledgeBasePages(
      source,
      "run-id",
      "lease-token",
      Date.now() + 60_000,
      { lost: false },
      counts,
    );

    expect(staleQuery.limit).toHaveBeenCalledWith(1);

    expect(mockDocuments.mock.calls[1]?.[0]).toMatchObject({
      sourceId: source._id,
      status: "ACTIVE",
    });
    expect(
      (
        mockDocuments.mock.calls[1]?.[0] as {
          canonicalUrl: { $nin: string[] };
        }
      ).canonicalUrl.$nin,
    ).toContain("https://docs.example.test/new-page");

    expect(markVerificationAttempted).toHaveBeenCalledWith(
      source._id.toString(),
      ["missing-document-id", "stale-document-id"],
      "lease-token",
    );

    const crawler = createCrawler.mock.results[0]?.value;

    expect(crawler.run).toHaveBeenCalledWith([
      {
        url: missingDocument.canonicalUrl,
        userData: { depth: 0 },
      },
      {
        url: staleDocument.canonicalUrl,
        userData: { depth: 0 },
      },
      {
        url: "https://docs.example.test/new-page",
        userData: { depth: 0 },
      },
    ]);

    expect(counts.pagesDiscovered).toBe(3);
  });

  it("does not issue an unlimited query when pending missing pages use the verification budget", async () => {
    const missingDocuments = [
      {
        _id: { toString: () => "missing-1" },
        canonicalUrl: "https://docs.example.test/missing-1",
      },
      {
        _id: { toString: () => "missing-2" },
        canonicalUrl: "https://docs.example.test/missing-2",
      },
    ];

    const missingQuery = createQuery(missingDocuments);
    mockDocuments.mockReturnValueOnce(missingQuery);

    await crawlKnowledgeBasePages(
      createSource(4),
      "run-id",
      "lease-token",
      Date.now() + 60_000,
      { lost: false },
      createCounts(),
    );

    expect(mockDocuments).toHaveBeenCalledTimes(1);

    expect(createCrawler.mock.results[0]?.value.run).toHaveBeenCalledWith([
      ...missingDocuments.map(({ canonicalUrl }) => ({
        url: canonicalUrl,
        userData: { depth: 0 },
      })),
      {
        url: "https://docs.example.test/new-page",
        userData: { depth: 0 },
      },
    ]);
  });
});

const createQuery = (documents: unknown[]) => {
  const query = {
    limit: vi.fn(),
    sort: vi.fn(),
    select: vi.fn(),
    lean: vi.fn().mockResolvedValue(documents),
  };
  query.limit.mockReturnValue(query);
  query.sort.mockReturnValue(query);
  query.select.mockReturnValue(query);
  return query;
};

const createSource = (maxPages: number): KnowledgeBaseCrawlSource => ({
  _id: new Types.ObjectId("507f1f77bcf86cd799439011"),
  publisher: "Example Publisher",
  sourceType: "OFFICIAL_DOCS",
  rootUrls: ["https://docs.example.test/"],
  allowedHosts: ["docs.example.test"],
  allowedPathPrefixes: ["/"],
  crawl: {
    maxPages,
    maxDepth: 1,
    maxConcurrency: 1,
    maxRequestsPerMinute: 10,
    maxDurationSeconds: 60,
    maxResponseBytes: 1_000_000,
    userAgent: "QanopyTest/1.0",
  },
  extraction: {},
  versions: [],
});

const createCounts = () => ({
  pagesDiscovered: 0,
  pagesFetched: 0,
  pagesExtracted: 0,
  pagesChanged: 0,
  pagesFailed: 0,
});
