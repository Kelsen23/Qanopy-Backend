import { createHash } from "node:crypto";
import { load, type Cheerio, type CheerioAPI } from "cheerio";
import type { AnyNode } from "domhandler";

type KnowledgeContentType = "CODE" | "TABLE" | "LIST" | "WARNING" | "PROSE";

type ExtractedLink = { text: string; url: string };

type ExtractedBlock = {
  type: KnowledgeContentType;
  text: string;
  headingPath: string[];
  links: ExtractedLink[];
  language?: string;
};

const extractKnowledgeContent = (
  html: string,
  url: string,
  contentSelectors: string[],
  removeSelectors: string[],
) => {
  const $ = load(html);
  removeUnwantedElements($, removeSelectors);

  const contentRoot = selectContentRoot($, contentSelectors);
  const title = getPageTitle($, contentRoot, url);
  const blocks = extractContentBlocks($, contentRoot, url);
  const plainText = blocks.map(({ text }) => text).join("\n\n");
  const contentHash = hashContent(title, blocks);

  return {
    title,
    blocks,
    plainText,
    contentHash,
    canonicalUrl: getCanonicalUrl($, url),
  };
};

const removeUnwantedElements = ($: CheerioAPI, selectors: string[]) => {
  for (const selector of selectors) {
    try {
      $(selector).remove();
    } catch {
      continue;
    }
  }
};

const selectContentRoot = (
  $: CheerioAPI,
  selectors: string[],
): Cheerio<AnyNode> => {
  for (const selector of selectors) {
    try {
      const candidate = $(selector).first();
      if (candidate.length > 0 && normalizeText(candidate.text())) {
        return candidate;
      }
    } catch {
      continue;
    }
  }

  return $("body").first();
};

const getPageTitle = (
  $: CheerioAPI,
  contentRoot: Cheerio<AnyNode>,
  url: string,
) =>
  normalizeText(
    contentRoot.find("h1").first().text() || $("title").first().text() || url,
  );

const extractContentBlocks = (
  $: CheerioAPI,
  contentRoot: Cheerio<AnyNode>,
  pageUrl: string,
) => {
  const blocks: ExtractedBlock[] = [];
  const headingPath: string[] = [];

  contentRoot
    .find("h1,h2,h3,h4,h5,h6,p,pre,table,ul,ol,blockquote")
    .each((_, element) => {
      if (!("tagName" in element)) {
        return;
      }

      const node = $(element);
      if (node.parents("p,pre,table,ul,ol,blockquote").length > 0) {
        return;
      }

      const tagName = element.tagName.toLowerCase();
      const type = getContentType(tagName);
      const text =
        type === "TABLE"
          ? serializeTable($, node)
          : type === "LIST"
            ? serializeList($, node)
            : type === "CODE"
              ? normalizeCodeText(node.text())
              : normalizeText(node.text());

      if (!text) {
        return;
      }

      if (isHeading(tagName)) {
        updateHeadingPath(headingPath, tagName, text);
        return;
      }

      blocks.push({
        type,
        text,
        headingPath: [...headingPath],
        links: extractLinks($, node, pageUrl),
        ...getCodeLanguage(node, type),
      });
    });

  return blocks;
};

const isHeading = (tagName: string) => /^h[1-6]$/.test(tagName);

const updateHeadingPath = (
  headingPath: string[],
  tagName: string,
  text: string,
) => {
  const level = Number(tagName.slice(1));
  headingPath.length = Math.min(headingPath.length, level - 1);
  headingPath.push(text);
};

const MAX_TABLE_SPAN = 32;

const serializeTable = ($: CheerioAPI, table: Cheerio<AnyNode>) => {
  const tableElement = table[0];
  const rows = table
    .find("tr")
    .toArray()
    .filter((row) => $(row).parents("table").first()[0] === tableElement);

  if (rows.length === 0) {
    return normalizeText(table.text());
  }

  const grid: string[][] = [];

  rows.forEach((row, rowIndex) => {
    grid[rowIndex] ??= [];

    const cells = $(row)
      .find("th,td")
      .toArray()
      .filter((cell) => $(cell).parents("tr").first()[0] === row);

    let columnIndex = 0;

    for (const cell of cells) {
      while (grid[rowIndex][columnIndex] !== undefined) columnIndex += 1;

      const cellText = normalizeText($(cell).text());
      const rowSpan = getTableSpan($(cell).attr("rowspan"), "rowspan");
      const columnSpan = getTableSpan($(cell).attr("colspan"), "colspan");

      for (let rowOffset = 0; rowOffset < rowSpan; rowOffset += 1) {
        const targetRowIndex = rowIndex + rowOffset;
        grid[targetRowIndex] ??= [];

        for (
          let columnOffset = 0;
          columnOffset < columnSpan;
          columnOffset += 1
        ) {
          grid[targetRowIndex][columnIndex + columnOffset] = cellText;
        }
      }

      columnIndex += columnSpan;
    }
  });

  const headerRowIndices = new Set(
    rows.flatMap((row, index) =>
      $(row).parents("thead").length > 0 ? [index] : [],
    ),
  );

  if (headerRowIndices.size === 0) {
    const firstRowCells = $(rows[0])
      .find("th,td")
      .toArray()
      .filter((cell) => $(cell).parents("tr").first()[0] === rows[0]);
    const firstRowContainsOnlyHeaderCells =
      firstRowCells.length > 0 &&
      firstRowCells.every(
        (cell) => "tagName" in cell && cell.tagName.toLowerCase() === "th",
      );

    if (firstRowContainsOnlyHeaderCells) headerRowIndices.add(0);
  }
  const headerRows = rows.flatMap((_, index) =>
    headerRowIndices.has(index) ? [grid[index]] : [],
  );
  const dataRows = rows.flatMap((_, index) =>
    headerRowIndices.has(index) ? [] : [grid[index]],
  );

  if (headerRows.length === 0) {
    return dataRows.map(renderTableRow).join("\n");
  }

  const serializedHeaderRows = headerRows.map(renderTableRow);
  const separator = renderTableRow(
    headerRows[headerRows.length - 1].map(() => "---"),
  );
  return [
    ...serializedHeaderRows,
    separator,
    ...dataRows.map(renderTableRow),
  ].join("\n");
};

const getTableSpan = (value: string | undefined, attribute: string) => {
  if (!value || !/^\d+$/.test(value)) return 1;

  const span = Number(value);

  if (span <= 0) return 1;
  if (span > MAX_TABLE_SPAN) {
    throw new Error(
      `Knowledge Base table ${attribute} exceeds the supported span limit`,
    );
  }

  return span;
};

const renderTableRow = (cells: string[]) =>
  `| ${cells.map((cell) => cell.replace(/\|/g, "\\|")).join(" | ")} |`;

const serializeList = ($: CheerioAPI, list: Cheerio<AnyNode>) => {
  const root = list[0];

  if (!root || !("tagName" in root)) return "";

  const serializeItems = (listElement: AnyNode, depth: number): string[] => {
    if (!("tagName" in listElement)) return [];

    const listNode = $(listElement);
    const isOrdered = listElement.tagName.toLowerCase() === "ol";
    let nextNumber = Number(listNode.attr("start") ?? 1);

    if (!Number.isSafeInteger(nextNumber)) nextNumber = 1;

    const lines: string[] = [];

    listNode.children("li").each((_, item) => {
      const itemNode = $(item);
      const itemText = itemNode.clone().find("ul,ol").remove().end().text();
      const normalizedItemText = normalizeText(itemText);
      const explicitNumber = Number(itemNode.attr("value"));

      if (isOrdered && Number.isSafeInteger(explicitNumber)) {
        nextNumber = explicitNumber;
      }

      if (normalizedItemText) {
        const marker = isOrdered ? `${nextNumber}.` : "-";
        lines.push(`${"  ".repeat(depth)}${marker} ${normalizedItemText}`);
      }

      itemNode
        .find("ul,ol")
        .filter(
          (_, nestedList) =>
            $(nestedList).parents("ul,ol").first()[0] === listElement,
        )
        .each((_, nestedList) => {
          lines.push(...serializeItems(nestedList, depth + 1));
        });

      if (isOrdered) nextNumber += 1;
    });

    return lines;
  };

  return serializeItems(root, 0).join("\n");
};

const getContentType = (tagName: string): KnowledgeContentType => {
  if (tagName === "pre") {
    return "CODE";
  }

  if (tagName === "table") {
    return "TABLE";
  }

  if (tagName === "ul" || tagName === "ol") {
    return "LIST";
  }

  if (tagName === "blockquote") {
    return "WARNING";
  }

  return "PROSE";
};

const getCodeLanguage = (
  node: Cheerio<AnyNode>,
  type: KnowledgeContentType,
) => {
  if (type !== "CODE") {
    return {};
  }

  const className = node.find("code").attr("class") ?? node.attr("class");

  if (!className) {
    return {};
  }

  return { language: className.replace(/language-/, "") };
};

const extractLinks = (
  $: CheerioAPI,
  node: Cheerio<AnyNode>,
  baseUrl: string,
): ExtractedLink[] => {
  const links: ExtractedLink[] = [];

  node
    .find("a[href]")
    .addBack("a[href]")
    .each((_, anchor) => {
      const href = $(anchor).attr("href");

      if (!href) {
        return;
      }

      try {
        const target = new URL(href, baseUrl);

        if (target.protocol !== "http:" && target.protocol !== "https:") {
          return;
        }

        links.push({
          text: normalizeText($(anchor).text()) || href,
          url: target.toString(),
        });
      } catch {
        return;
      }
    });

  return links;
};

const getCanonicalUrl = ($: CheerioAPI, pageUrl: string) => {
  const canonicalHref = $("link[rel='canonical']").attr("href");
  return canonicalHref ? new URL(canonicalHref, pageUrl).toString() : pageUrl;
};

const hashContent = (title: string, blocks: ExtractedBlock[]) =>
  createHash("sha256").update(JSON.stringify({ title, blocks })).digest("hex");

const normalizeText = (value: string) =>
  value
    .replace(/\u00a0/g, " ")
    .replace(/[\t\r\f ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .trim();

const normalizeCodeText = (value: string) => value.replace(/\r\n?/g, "\n");

export { extractKnowledgeContent };
