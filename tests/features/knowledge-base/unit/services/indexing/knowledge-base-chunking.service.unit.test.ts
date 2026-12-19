import { describe, expect, it } from "vitest";

import { createKnowledgeBaseChunks } from "../../../../../../src/features/knowledge-base/services/indexing/knowledge-base-chunking.service.js";

const createCharacterTokenizer = () => ({
  encode: (text: string) =>
    Array.from(text, (character) => character.charCodeAt(0)),
  decode: (tokens: number[]) =>
    tokens.map((token) => String.fromCharCode(token)).join(""),
});

describe("knowledge base chunking service", () => {
  it("preserves preformatted code indentation while chunking", () => {
    const code = "    if ready:\n        execute()";
    const chunks = createKnowledgeBaseChunks({
      title: "Code example",
      content: [{ type: "CODE", headingPath: [], text: code }],
      tokenizer: createCharacterTokenizer(),
      settings: { chunkTargetTokens: 512, chunkOverlapTokens: 0 },
    });

    expect(chunks).toHaveLength(1);
    expect(chunks[0].text).toContain(code);
  });

  it("keeps prose sentences intact at chunk boundaries within the token limit", () => {
    const destinationPermissionSentence =
      "The service identity needs decrypt permission in the destination region, not only the source.";
    const content = [
      "Confirm that every destination object can be decrypted before moving any records.",
      destinationPermissionSentence,
      "Compare checksums and metadata counts before switching application routing.",
      "A successful file transfer does not prove that the restored object can be read.",
      "Temporary key permissions should expire after the restore and integrity checks finish.",
      "The migration owner should record the source snapshot and destination namespace.",
    ].join(" ");
    const tokenizer = createCharacterTokenizer();
    const chunks = createKnowledgeBaseChunks({
      title:
        "Encrypted Object Storage Migration and Customer-Managed Key Rotation",
      content: [
        {
          type: "PROSE",
          headingPath: [
            "Platform operations and regional data placement",
            "Destination-region decryption and rollback readiness",
            "Operator confirmation of policy constraints and service identity permissions",
          ],
          text: content,
        },
      ],
      tokenizer,
      settings: { chunkTargetTokens: 512, chunkOverlapTokens: 64 },
    });

    expect(chunks.length).toBeGreaterThan(1);
    expect(
      chunks.some(({ text }) => text.includes(destinationPermissionSentence)),
    ).toBe(true);

    for (const chunk of chunks) {
      expect(tokenizer.encode(chunk.embeddingInput).length).toBeLessThanOrEqual(
        512,
      );
    }
  });

  it("token-splits an individual prose sentence only when it cannot fit", () => {
    const oversizedSentence = `${"A".repeat(240)}.`;
    const tokenizer = createCharacterTokenizer();
    const chunks = createKnowledgeBaseChunks({
      title: "T",
      content: [
        {
          type: "PROSE",
          headingPath: ["S"],
          text: oversizedSentence,
        },
      ],
      tokenizer,
      settings: { chunkTargetTokens: 160, chunkOverlapTokens: 0 },
    });

    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.map(({ text }) => text).join("")).toBe(oversizedSentence);

    for (const chunk of chunks) {
      expect(tokenizer.encode(chunk.embeddingInput).length).toBeLessThanOrEqual(
        160,
      );
    }
  });

  it("keeps the timeout qualifier in its source block without propagating it", () => {
    const chunks = createKnowledgeBaseChunks({
      title: "Session Expiration Warning",
      content: [
        {
          type: "PROSE",
          headingPath: ["Sessions", "Expiration"],
          text: "Access sessions expire after 30 minutes without activity.",
        },
        {
          type: "WARNING",
          headingPath: ["Sessions", "Expiration"],
          text: "Beginning with server version 4.2, changing the signing key invalidates all refresh tokens.",
        },
        {
          type: "PROSE",
          headingPath: ["Sessions", "Expiration"],
          text: "The 30-minute access-session timeout applies to versions 4.0 and later.",
        },
      ],
      tokenizer: createCharacterTokenizer(),
      settings: { chunkTargetTokens: 512, chunkOverlapTokens: 64 },
    });

    expect(chunks.map(({ contentType }) => contentType)).toEqual([
      "PROSE",
      "WARNING",
      "PROSE",
    ]);
    expect(chunks.map(({ text }) => text)).toEqual([
      "Access sessions expire after 30 minutes without activity.",
      "Beginning with server version 4.2, changing the signing key invalidates all refresh tokens.",
      "The 30-minute access-session timeout applies to versions 4.0 and later.",
    ]);
  });

  it("keeps list checkpoint conditions together across list chunks", () => {
    const checkpointCondition =
      "if the manifest checksum differs, do not resume writes or accept a partial restore.";
    const tokenizer = createCharacterTokenizer();
    const chunks = createKnowledgeBaseChunks({
      title: "Regional Backup Restore Checklist",
      content: [
        {
          type: "LIST",
          headingPath: ["Operations", "Backups", "Regional restore"],
          text: [
            "24. Confirm that queued work references restored identifiers rather than old shard-local keys.",
            "25. Stop and reconcile the restore if any manifest checksum differs from the copied content.",
            "CHECKPOINT. STOP: if the manifest checksum differs, do not resume writes or accept a partial restore.",
            "27. Do not continue by accepting a partial checksum match or by silently skipping the record.",
            "28. Record the operator, verification result, and snapshot position in the audit trail.",
          ].join("\n"),
        },
      ],
      tokenizer,
      settings: { chunkTargetTokens: 256, chunkOverlapTokens: 32 },
    });

    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.some(({ text }) => text.includes(checkpointCondition))).toBe(
      true,
    );

    for (const chunk of chunks) {
      expect(tokenizer.encode(chunk.embeddingInput).length).toBeLessThanOrEqual(
        256,
      );
    }
  });

  it("preserves oversized code source spans and records fragment metadata", () => {
    const dispatchFunction = [
      "async function dispatch(event: Event) {",
      "  validateEnvelope(event);",
      '  if (!event.idempotencyKey) throw new Error("Missing idempotency key");',
      '  if (!event.tenantId) throw new Error("Missing tenant identity");',
      "  const handler = handlers[event.type];",
      "  if (!handler) throw new Error(`Unsupported event: ${event.type}`);",
      "  await handler(event);",
      "}",
    ].join("\n");
    const handlers = [
      "const handlers: Record<EventName, Handler> = {",
      ...Array.from(
        { length: 20 },
        (_, index) =>
          `  EVENT_${index}: async (event) => handleEvent${index}(event.tenantId, event.payload),`,
      ),
      "};",
    ].join("\n");
    const tokenizer = createCharacterTokenizer();
    const sourceCode = [
      "type Event = { type: EventName; tenantId: string; payload: Record<string, unknown> };",
      "type Handler = (event: Event) => Promise<void>;",
      handlers,
      dispatchFunction,
      "export { dispatch, handlers };",
    ].join("\n\n");
    const chunks = createKnowledgeBaseChunks({
      title: "Event Handler Registry and Idempotency Guard",
      content: [
        {
          type: "CODE",
          blockId: "event-handler-registry",
          language: "ts",
          headingPath: ["Workers", "Event handlers", "Dispatch"],
          text: sourceCode,
        },
      ],
      tokenizer,
      settings: { chunkTargetTokens: 512, chunkOverlapTokens: 64 },
    });

    const codeChunks = chunks.filter(({ codeFragment }) => codeFragment);
    expect(codeChunks.length).toBeGreaterThan(1);
    expect(codeChunks[0]?.codeFragment).toMatchObject({
      blockId: "event-handler-registry",
      language: "ts",
      startOffset: 0,
      fragmentIndex: 1,
      fragmentCount: codeChunks.length,
    });

    let reconstructedSource = "";
    let previousEndOffset = 0;

    for (const [index, chunk] of codeChunks.entries()) {
      const fragment = chunk.codeFragment;
      expect(fragment).toBeDefined();
      if (!fragment) continue;

      expect(fragment.fragmentIndex).toBe(index + 1);
      expect(fragment.fragmentCount).toBe(codeChunks.length);
      expect(chunk.text).toBe(
        sourceCode.slice(fragment.startOffset, fragment.endOffset),
      );

      const overlapCharacters = previousEndOffset - fragment.startOffset;
      expect(overlapCharacters).toBeGreaterThanOrEqual(0);
      reconstructedSource += chunk.text.slice(overlapCharacters);
      previousEndOffset = fragment.endOffset;
    }

    expect(reconstructedSource).toBe(sourceCode);
    expect(
      chunks.some(({ text }) => text.includes("Partial container excerpt")),
    ).toBe(false);

    for (const chunk of chunks) {
      expect(tokenizer.encode(chunk.embeddingInput).length).toBeLessThanOrEqual(
        512,
      );
    }
  });

  it("splits oversized single-line code without exceeding the token target", () => {
    const baseTokenizer = createCharacterTokenizer();
    let encodeCalls = 0;
    const tokenizer = {
      ...baseTokenizer,
      encode: (text: string) => {
        encodeCalls += 1;
        return baseTokenizer.encode(text);
      },
    };
    const chunks = createKnowledgeBaseChunks({
      title: "Large generated payload",
      content: [
        {
          type: "CODE",
          headingPath: ["Generated configuration"],
          text: `const payload = "${"x".repeat(8000)}";`,
        },
      ],
      tokenizer,
      settings: { chunkTargetTokens: 160, chunkOverlapTokens: 0 },
    });

    expect(chunks.length).toBeGreaterThan(1);
    expect(encodeCalls).toBeLessThan(2_000);

    for (const chunk of chunks) {
      expect(tokenizer.encode(chunk.embeddingInput).length).toBeLessThanOrEqual(
        160,
      );
    }
  });

  it("prefers source separators when splitting compact code lines", () => {
    const tokenizer = createCharacterTokenizer();
    const sourceCode = JSON.stringify({
      policies: Object.fromEntries(
        Array.from({ length: 16 }, (_, index) => [
          `route-${String(index + 1).padStart(2, "0")}`,
          {
            permission: `resources:${index % 2 ? "write" : "read"}`,
            maxRequests: 30 + index,
          },
        ]),
      ),
    });
    const chunks = createKnowledgeBaseChunks({
      title: "Compact route policy JSON",
      content: [
        {
          type: "CODE",
          blockId: "compact-route-json",
          language: "json",
          headingPath: [],
          text: sourceCode,
        },
      ],
      tokenizer,
      settings: { chunkTargetTokens: 180, chunkOverlapTokens: 0 },
    });
    const codeChunks = chunks.filter(({ codeFragment }) => codeFragment);

    expect(codeChunks.length).toBeGreaterThan(1);
    expect(
      codeChunks.slice(0, -1).every(({ text }) => text.endsWith(",")),
    ).toBe(true);
    expect(codeChunks.map(({ text }) => text).join("")).toBe(sourceCode);

    for (const chunk of codeChunks) {
      expect(tokenizer.encode(chunk.embeddingInput).length).toBeLessThanOrEqual(
        180,
      );
    }
  });

  it("repeats headers for single-column tables split across chunks", () => {
    const header = "| Required permission |";
    const separator = "| --- |";
    const rows = [
      "| permission-one-with-a-long-description |",
      "| permission-two-with-a-long-description |",
      "| permission-three-with-a-long-description |",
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
      settings: { chunkTargetTokens: 128, chunkOverlapTokens: 16 },
    });

    expect(chunks.length).toBeGreaterThan(1);
    expect(
      chunks.every(({ text }) => text.startsWith(`${header}\n${separator}`)),
    ).toBe(true);
    expect(chunks.flatMap(({ text }) => text.split("\n").slice(2))).toEqual(
      rows,
    );
  });

  it("uses the single-column header when labeling oversized cells", () => {
    const tokenizer = createCharacterTokenizer();
    const chunks = createKnowledgeBaseChunks({
      title: "T",
      content: [
        {
          type: "TABLE",
          headingPath: ["S"],
          text: [
            "| Required permission |",
            "| --- |",
            `| ${"permission-value ".repeat(30).trim()} |`,
          ].join("\n"),
        },
      ],
      tokenizer,
      settings: { chunkTargetTokens: 128, chunkOverlapTokens: 0 },
    });

    expect(chunks.length).toBeGreaterThan(1);
    expect(
      chunks.every(({ text }) => text.includes("column Required permission")),
    ).toBe(true);

    for (const chunk of chunks) {
      expect(tokenizer.encode(chunk.embeddingInput).length).toBeLessThanOrEqual(
        128,
      );
    }
  });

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
