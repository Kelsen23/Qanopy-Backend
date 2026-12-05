import { describe, expect, it } from "vitest";

import { packKnowledgeBaseTextUnits } from "../../../../../src/features/knowledge-base/utils/knowledge-base-prose-chunking.util.js";

const createCharacterTokenizer = () => ({
  encode: (text: string) =>
    Array.from(text, (character) => character.charCodeAt(0)),
  decode: (tokens: number[]) =>
    tokens.map((token) => String.fromCharCode(token)).join(""),
});

describe("knowledge base prose chunking util", () => {
  it("shrinks overlap to keep new content in the next chunk", () => {
    const chunks = packKnowledgeBaseTextUnits(
      [
        { text: "A".repeat(20), separatorBefore: "" },
        { text: "B".repeat(20), separatorBefore: "" },
        { text: "C".repeat(20), separatorBefore: "" },
        { text: "D".repeat(95), separatorBefore: "" },
      ],
      "",
      128,
      50,
      createCharacterTokenizer(),
    );

    expect(chunks.map(({ text }) => text)).toEqual([
      `${"A".repeat(20)}${"B".repeat(20)}${"C".repeat(20)}`,
      `${"C".repeat(20)}${"D".repeat(95)}`,
    ]);
  });
});
