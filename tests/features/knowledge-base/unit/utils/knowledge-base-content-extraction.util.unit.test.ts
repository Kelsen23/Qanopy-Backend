import { describe, expect, it } from "vitest";

import { extractKnowledgeContent } from "../../../../../src/features/knowledge-base/utils/knowledge-base-content-extraction.util.js";

describe("knowledge base content extraction", () => {
  it("keeps heading paths dense when HTML skips heading levels", () => {
    const result = extractKnowledgeContent(
      `<html><body><main class="docs"><h2>Setup</h2><p>Install the package.</p><h1>Usage</h1><h3>Advanced</h3><p>Use the advanced option.</p></main></body></html>`,
      "https://docs.example.test/guide",
      [".docs"],
      [],
    );

    expect(result.blocks.map(({ headingPath }) => headingPath)).toEqual([
      ["Setup"],
      ["Usage", "Advanced"],
    ]);
    expect(
      result.blocks.every(({ headingPath }) =>
        headingPath.every((heading) => typeof heading === "string"),
      ),
    ).toBe(true);
  });

  it("preserves indentation and tabs in preformatted code blocks", () => {
    const result = extractKnowledgeContent(
      `<html><body><main class="docs"><pre><code>if ready:\n\t    execute()</code></pre></main></body></html>`,
      "https://docs.example.test/code",
      [".docs"],
      [],
    );

    expect(result.blocks[0].text).toBe("if ready:\n\t    execute()");
  });

  it("serializes table rows, headers, escaped pipes, and spanning cells", () => {
    const result = extractKnowledgeContent(
      `<html><body><main class="docs"><h1>Gateway Limits</h1><table>
        <thead><tr><th>Route</th><th>Limit</th><th>Note | detail</th></tr></thead>
        <tbody>
          <tr><td>/v1/accounts</td><td>5/min</td><td>Writes require a key</td></tr>
          <tr><td rowspan="2">/v1/sessions</td><td>10/min</td><td>Refresh access</td></tr>
          <tr><td>20/min</td><td>Rotate credentials</td></tr>
        </tbody>
      </table></main></body></html>`,
      "https://docs.example.test/gateway/limits",
      [".docs"],
      [],
    );

    expect(result.blocks).toHaveLength(1);
    expect(result.blocks[0].type).toBe("TABLE");
    expect(result.blocks[0].text).toBe(
      [
        "| Route | Limit | Note \\| detail |",
        "| --- | --- | --- |",
        "| /v1/accounts | 5/min | Writes require a key |",
        "| /v1/sessions | 10/min | Refresh access |",
        "| /v1/sessions | 20/min | Rotate credentials |",
      ].join("\n"),
    );
  });

  it("serializes headerless tables without inventing a header", () => {
    const result = extractKnowledgeContent(
      `<html><body><main class="docs"><table><tbody>
        <tr><th scope="row">alpha</th><td>one</td></tr>
        <tr><th scope="row">beta</th><td>two</td></tr>
      </tbody></table></main></body></html>`,
      "https://docs.example.test/data",
      [".docs"],
      [],
    );

    expect(result.blocks[0].text).toBe("| alpha | one |\n| beta | two |");
  });

  it("rejects table spans above the bounded expansion limit", () => {
    expect(() =>
      extractKnowledgeContent(
        `<html><body><main class="docs"><table><tbody>
          <tr><td rowspan="33">shared</td><td>one</td></tr>
        </tbody></table></main></body></html>`,
        "https://docs.example.test/data",
        [".docs"],
        [],
      ),
    ).toThrow("Knowledge Base table rowspan exceeds the supported span limit");
  });
});
