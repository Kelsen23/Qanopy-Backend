import { clearTimeout, setTimeout } from "node:timers";

import type {
  KnowledgeBaseCrawlCounts,
  KnowledgeBaseCrawlLeaseState,
  KnowledgeBaseCrawlSource,
} from "../../knowledge-base-crawl.type.js";

import { discoverKnowledgeBaseUrls } from "./knowledge-base-crawl-discovery.service.js";
import { createKnowledgeBasePageCrawler } from "./knowledge-base-page-request-handler.service.js";
import { markKnowledgeDocumentsVerificationAttempted } from "./knowledge-base-revision-persistence.service.js";

import { isUrlAllowed } from "../../utils/knowledge-base-url-policy.util.js";

import KnowledgeDocument from "../../models/knowledge-document.model.js";

type CrawlPageResult = {
  timedOut: boolean;
};

const crawlKnowledgeBasePages = async (
  source: KnowledgeBaseCrawlSource,
  runId: string,
  leaseToken: string,
  deadlineAt: number,
  leaseState: KnowledgeBaseCrawlLeaseState,
  counts: KnowledgeBaseCrawlCounts,
): Promise<CrawlPageResult> => {
  const discovery = await discoverKnowledgeBaseUrls(source, deadlineAt);
  const verificationUrls = await getDocumentsForVerification(
    source,
    leaseToken,
    discovery.urls,
  );
  const discoveredUrls = new Set([...verificationUrls, ...discovery.urls]);

  counts.pagesDiscovered = discoveredUrls.size;

  const seedUrls = [...discoveredUrls].slice(0, source.crawl.maxPages);
  const crawler = createKnowledgeBasePageCrawler(
    source,
    runId,
    leaseToken,
    deadlineAt,
    discovery.robotsByOrigin,
    leaseState,
    counts,
    seedUrls,
  );

  const timeout = setTimeout(
    () => crawler.stop("Configured crawl duration reached"),
    Math.max(1, deadlineAt - Date.now()),
  );

  try {
    await crawler.run(seedUrls.map((url) => ({ url, userData: { depth: 0 } })));
  } finally {
    clearTimeout(timeout);
  }

  return { timedOut: Date.now() >= deadlineAt };
};

const getDocumentsForVerification = async (
  source: KnowledgeBaseCrawlSource,
  leaseToken: string,
  discoveredUrls: Set<string>,
): Promise<string[]> => {
  const verificationPageLimit = Math.floor(source.crawl.maxPages / 2);
  const missingDocuments = await KnowledgeDocument.find({
    sourceId: source._id,
    status: "MISSING_PENDING_VERIFICATION",
  })
    .sort({ lastCrawledAt: 1 })
    .limit(verificationPageLimit)
    .select("canonicalUrl")
    .lean();
  const activeVerificationLimit = Math.max(
    0,
    verificationPageLimit - missingDocuments.length,
  );
  const activeDocuments =
    activeVerificationLimit === 0
      ? []
      : await KnowledgeDocument.find({
          sourceId: source._id,
          status: "ACTIVE",
          canonicalUrl: {
            $nin: [
              ...discoveredUrls,
              ...missingDocuments.map(({ canonicalUrl }) => canonicalUrl),
            ],
          },
        })
          .sort({ lastCrawledAt: 1 })
          .limit(activeVerificationLimit)
          .select("_id canonicalUrl")
          .lean();
  const documents = [...missingDocuments, ...activeDocuments];

  await markKnowledgeDocumentsVerificationAttempted(
    source._id.toString(),
    documents.map(({ _id }) => _id.toString()),
    leaseToken,
  );

  const urls: string[] = [];
  for (const document of documents) {
    if (!isUrlAllowed(document.canonicalUrl, source)) {
      continue;
    }

    urls.push(document.canonicalUrl);
  }

  return urls;
};

export { crawlKnowledgeBasePages };
