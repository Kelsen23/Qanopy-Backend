import { describe, expect, it } from "vitest";

import {
  createInternalKnowledgeStructureAwareChunks,
  getInternalKnowledgeChunkerVersion,
} from "../../../../../../src/features/ai-answer/services/indexing/internal-knowledge-chunking.service.js";
import type { EmbeddingTokenizer } from "../../../../../../src/infrastructure/llm-gateway/utils/embedding-tokenizer.util.js";

const tokenizer: EmbeddingTokenizer = {
  encode: (text) =>
    Array.from(text, (character) => character.codePointAt(0) ?? 0),
  decode: (tokens) => String.fromCodePoint(...tokens),
};

const settings = {
  chunkTargetTokens: 128,
  chunkOverlapTokens: 16,
};

describe("internal knowledge answer chunking", () => {
  it("keeps Markdown sections separate and carries heading context into embeddings", () => {
    const chunks = createInternalKnowledgeStructureAwareChunks({
      questionTitle: "How should a database pool recover?",
      answerBody: [
        "# Connection setup",
        "Create a bounded pool and return connections in a finally block.",
        "",
        "## Recovery",
        "Retry transient failures with backoff.",
        "",
        "```ts",
        "const retry = async () => {",
        "  return runWithBackoff();",
        "};",
        "```",
      ].join("\n"),
      tokenizer,
      settings,
    });

    expect(chunks[0]?.headingPath).toEqual(["Connection setup"]);
    expect(
      chunks.some(({ headingPath }) => headingPath.includes("Recovery")),
    ).toBe(true);
    const recoveryChunk = chunks.find(({ headingPath }) =>
      headingPath.includes("Recovery"),
    );
    expect(recoveryChunk?.embeddingInput).toContain(
      "Section: Connection setup > Recovery",
    );
    const indexedText = chunks.map(({ text }) => text).join(" ");
    expect(indexedText).toContain("const retry = async");
    expect(indexedText).toContain("runWithBackoff");
    expect(
      chunks.every(
        ({ embeddingInput }) => tokenizer.encode(embeddingInput).length <= 128,
      ),
    ).toBe(true);
  });

  it("splits an oversized structure-aware block with overlap", () => {
    const chunks = createInternalKnowledgeStructureAwareChunks({
      questionTitle: "How do connection pools behave?",
      answerBody: `## Pool behavior\n\n${"A checked out connection occupies one pool slot. ".repeat(12)}`,
      tokenizer,
      settings,
    });

    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[1]?.text).toContain(chunks[0]?.text.slice(-12).trim());
    expect(
      chunks.every(({ headingPath }) => headingPath[0] === "Pool behavior"),
    ).toBe(true);
  });

  it("includes the chunker version and settings in its version key", () => {
    expect(getInternalKnowledgeChunkerVersion(settings)).toBe(
      "structure-aware-v1-128-16",
    );
  });

  it("rejects empty answers and invalid target settings", () => {
    expect(() =>
      createInternalKnowledgeStructureAwareChunks({
        questionTitle: "A valid title",
        answerBody: "  ",
        tokenizer,
        settings,
      }),
    ).toThrow("non-empty answer");
    expect(() =>
      createInternalKnowledgeStructureAwareChunks({
        questionTitle: "A valid title",
        answerBody: "A valid answer body.",
        tokenizer,
        settings: { ...settings, chunkOverlapTokens: 128 },
      }),
    ).toThrow("settings are invalid");
  });
});
