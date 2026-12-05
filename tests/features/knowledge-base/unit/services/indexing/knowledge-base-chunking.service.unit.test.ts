import { describe, expect, it } from "vitest";

import { createKnowledgeBaseChunks } from "../../../../../../src/features/knowledge-base/services/indexing/knowledge-base-chunking.service.js";

const createCharacterTokenizer = () => ({
  encode: (text: string) =>
    Array.from(text, (character) => character.charCodeAt(0)),
  decode: (tokens: number[]) =>
    tokens.map((token) => String.fromCharCode(token)).join(""),
});

describe("knowledge base chunking service", () => {
  it("keeps table rows intact and repeats headers across chunks", () => {
    const header = "| Name | Limit | Notes |";
    const separator = "| --- | --- | --- |";
    const rows = [
      "| item-a | 1/min | note-a-long-enough-to-force-a-row-boundary |",
      "| item-b | 2/min | note-b-long-enough-to-force-a-row-boundary |",
      "| item-c | 3/min | note-c-long-enough-to-force-a-row-boundary |",
      "| item-d | 4/min | note-d-long-enough-to-force-a-row-boundary |",
    ];
    const tokenizer = createCharacterTokenizer();
    const chunks = createKnowledgeBaseChunks({
      title: "T",
      content: [
        {
          type: "TABLE",
          headingPath: ["S"],
          text: [header, separator, ...rows].join("\n"),
        },
      ],
      tokenizer,
      settings: { chunkTargetTokens: 160, chunkOverlapTokens: 64 },
    });

    expect(chunks.length).toBeGreaterThan(1);

    for (const chunk of chunks) {
      const lines = chunk.text.split("\n");

      expect(lines.slice(0, 2)).toEqual([header, separator]);
      expect(lines.slice(2)).toHaveLength(1);
      expect(lines[2]).toMatch(
        /^\| item-[a-d] \| \d+\/min \| note-[a-d]-long-enough-to-force-a-row-boundary \|$/,
      );
      expect(tokenizer.encode(chunk.embeddingInput).length).toBeLessThanOrEqual(
        160,
      );
    }

    expect(chunks.flatMap((chunk) => chunk.text.split("\n").slice(2))).toEqual(
      rows,
    );
  });

  it("splits oversized table cells with row and column labels", () => {
    const tokenizer = createCharacterTokenizer();
    const oversizedCell = "A long cell value. ".repeat(30).trim();
    const chunks = createKnowledgeBaseChunks({
      title: "T",
      content: [
        {
          type: "TABLE",
          headingPath: ["S"],
          text: [
            "| Name | Notes |",
            "| --- | --- |",
            `| item-a | ${oversizedCell} |`,
          ].join("\n"),
        },
      ],
      tokenizer,
      settings: { chunkTargetTokens: 160, chunkOverlapTokens: 0 },
    });

    expect(chunks.length).toBeGreaterThan(1);

    for (const chunk of chunks) {
      expect(tokenizer.encode(chunk.embeddingInput).length).toBeLessThanOrEqual(
        160,
      );
    }

    expect(chunks[0].text).toBe("Table row 1, column Name part 1/1: item-a");

    const noteFragments = chunks
      .filter((chunk) => chunk.text.startsWith("Table row 1, column Notes"))
      .map((chunk) =>
        chunk.text.replace(/^Table row 1, column Notes part \d+\/\d+: /, ""),
      );

    expect(noteFragments.length).toBeGreaterThan(1);
    expect(noteFragments.join("")).toBe(oversizedCell);
  });

  it("does not combine adjacent tables that share a heading", () => {
    const chunks = createKnowledgeBaseChunks({
      title: "T",
      content: [
        {
          type: "TABLE",
          headingPath: ["S"],
          text: "| First |\n| --- |\n| alpha |",
        },
        {
          type: "TABLE",
          headingPath: ["S"],
          text: "| Second |\n| --- |\n| beta |",
        },
      ],
      tokenizer: createCharacterTokenizer(),
      settings: { chunkTargetTokens: 160, chunkOverlapTokens: 64 },
    });

    expect(chunks.map(({ text }) => text)).toEqual([
      "| First |\n| --- |\n| alpha |",
      "| Second |\n| --- |\n| beta |",
    ]);
  });
});
