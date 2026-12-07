import { describe, expect, it } from "vitest";

import { getSourceBlockIdsForChunk } from "../../../../../../evals/knowledge-base-retrieval/source-grounded/evidence.js";

describe("getSourceBlockIdsForChunk", () => {
  const blockText =
    "The timeout cancels the current task after its deadline. The context manager turns that cancellation into TimeoutError, which callers catch outside the context.";
  const document = {
    blocks: [
      {
        blockId: "timeout-semantics",
        type: "PROSE" as const,
        headingPath: ["Asyncio", "Timeouts"],
        text: blockText,
      },
    ],
  };

  it("does not credit a chunk that contains only part of a source block", () => {
    expect(
      getSourceBlockIdsForChunk(
        document,
        ["Asyncio", "Timeouts"],
        "The timeout cancels the current task after its deadline.",
      ),
    ).toEqual([]);
  });

  it("credits a chunk containing the complete normalized source block", () => {
    expect(
      getSourceBlockIdsForChunk(
        document,
        ["Asyncio", "Timeouts"],
        `Title: Python asyncio\n${blockText}`,
      ),
    ).toEqual(["timeout-semantics"]);
  });
});
