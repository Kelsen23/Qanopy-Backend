import type { EmbeddingTokenizer } from "../../../infrastructure/llm-gateway/utils/embedding-tokenizer.util.js";

type KnowledgeBaseTableChunk = {
  text: string;
  prefix: string;
};

type ParsedKnowledgeBaseTable = {
  headerRows: string[];
  separator: string | null;
  headerCells: string[];
  rows: string[][];
};

const parseKnowledgeBaseTable = (text: string): ParsedKnowledgeBaseTable => {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const separatorIndex = lines.findIndex(isTableSeparator);

  if (separatorIndex <= 0) {
    return {
      headerRows: [],
      separator: null,
      headerCells: [],
      rows: lines.map(parseTableRow),
    };
  }

  const headerRows = lines.slice(0, separatorIndex).map(parseTableRow);
  const columnCount = Math.max(...headerRows.map((row) => row.length));
  const headerCells = Array.from({ length: columnCount }, (_, columnIndex) =>
    headerRows
      .map((row) => row[columnIndex])
      .filter((cell): cell is string => Boolean(cell))
      .filter((cell, index, cells) => index === 0 || cell !== cells[index - 1])
      .join(" / "),
  );

  return {
    headerRows: headerRows.map(renderTableRow),
    separator: renderTableRow(parseTableRow(lines[separatorIndex])),
    headerCells,
    rows: lines.slice(separatorIndex + 1).map(parseTableRow),
  };
};

const isTableSeparator = (line: string) => {
  const cells = parseTableRow(line);

  return (
    cells.length > 0 && cells.every((cell) => /^:?-+:?$/.test(cell.trim()))
  );
};

const parseTableRow = (line: string) => {
  const cells: string[] = [""];
  const normalizedLine = line.trim();
  const content = normalizedLine.startsWith("|")
    ? normalizedLine.slice(1)
    : normalizedLine;
  const rowContent = content.endsWith("|") ? content.slice(0, -1) : content;

  for (let index = 0; index < rowContent.length; index += 1) {
    const character = rowContent[index];

    if (character === "\\" && rowContent[index + 1] === "|") {
      cells[cells.length - 1] += "|";
      index += 1;
    } else if (character === "|") {
      cells.push("");
    } else {
      cells[cells.length - 1] += character;
    }
  }

  return cells.map((cell) => cell.trim());
};

const renderTableRow = (cells: string[]) =>
  `| ${cells.map((cell) => cell.replace(/\|/g, "\\|")).join(" | ")} |`;

const fitPrefixToText = (
  prefix: string,
  text: string,
  targetTokens: number,
  tokenizer: EmbeddingTokenizer,
) => {
  const prefixTokens = tokenizer.encode(prefix);
  const textTokenCount = tokenizer.encode(text).length;

  if (textTokenCount > targetTokens) return null;

  const availablePrefixTokens = targetTokens - textTokenCount;
  let fittedPrefix = tokenizer.decode(
    availablePrefixTokens === 0
      ? []
      : prefixTokens.slice(-availablePrefixTokens),
  );

  while (
    tokenizer.encode(`${fittedPrefix}${text}`).length > targetTokens &&
    fittedPrefix
  ) {
    const fittedTokens = tokenizer.encode(fittedPrefix);
    fittedPrefix = tokenizer.decode(fittedTokens.slice(1));
  }

  return tokenizer.encode(`${fittedPrefix}${text}`).length <= targetTokens
    ? fittedPrefix
    : null;
};

const splitTextAtTokenBoundaries = (
  text: string,
  tokenLimit: number,
  tokenizer: EmbeddingTokenizer,
) => {
  let remainingTokens = tokenizer.encode(text);
  const parts: string[] = [];

  while (remainingTokens.length > tokenLimit) {
    let sentenceBoundary = 0;
    let wordBoundary = 0;

    for (let tokenCount = 1; tokenCount <= tokenLimit; tokenCount += 1) {
      const candidate = tokenizer.decode(remainingTokens.slice(0, tokenCount));

      if (/[.!?;:]\s$/.test(candidate)) sentenceBoundary = tokenCount;
      if (/\s$/.test(candidate)) wordBoundary = tokenCount;
    }

    const consumedTokens = sentenceBoundary || wordBoundary || tokenLimit;
    const part = tokenizer.decode(remainingTokens.slice(0, consumedTokens));

    if (!part) {
      throw new Error("Knowledge Base table cell could not be split safely");
    }

    parts.push(part);
    remainingTokens = remainingTokens.slice(consumedTokens);
  }

  if (remainingTokens.length > 0) {
    parts.push(tokenizer.decode(remainingTokens));
  }

  return parts;
};

const splitOversizedRow = ({
  row,
  rowIndex,
  headerCells,
  prefix,
  targetTokens,
  tokenizer,
}: {
  row: string[];
  rowIndex: number;
  headerCells: string[];
  prefix: string;
  targetTokens: number;
  tokenizer: EmbeddingTokenizer;
}): KnowledgeBaseTableChunk[] => {
  const chunks: KnowledgeBaseTableChunk[] = [];

  row.forEach((cell, columnIndex) => {
    const columnName = headerCells[columnIndex] || `Column ${columnIndex + 1}`;
    const value = cell || "(empty)";
    let maxValueTokens = tokenizer.encode(value).length;

    while (maxValueTokens > 0) {
      const reserveLabel = `Table row ${rowIndex + 1}, column ${columnName} part 999999/999999: `;
      const reserveText = `${reserveLabel}x`;
      const cellPrefix = fitPrefixToText(
        prefix,
        reserveText,
        targetTokens,
        tokenizer,
      );

      if (cellPrefix === null) {
        throw new Error(
          "Knowledge Base table header or row label exceeds the chunk token target",
        );
      }

      const labelTokenCount = tokenizer.encode(
        `${cellPrefix}${reserveLabel}`,
      ).length;
      const valueTokenLimit = Math.min(
        maxValueTokens,
        targetTokens - labelTokenCount,
      );

      if (valueTokenLimit < 1) {
        throw new Error(
          "Knowledge Base table row label leaves no room for cell content",
        );
      }

      const parts = splitTextAtTokenBoundaries(
        value,
        valueTokenLimit,
        tokenizer,
      );

      if (parts.length > 999999) {
        throw new Error("Knowledge Base table cell has too many fragments");
      }
      const cellChunks = parts.map((part, partIndex) => {
        const label = `Table row ${rowIndex + 1}, column ${columnName} part ${partIndex + 1}/${parts.length}: `;
        const text = `${label}${part}`;
        const fittedPrefix = fitPrefixToText(
          prefix,
          text,
          targetTokens,
          tokenizer,
        );

        if (fittedPrefix === null) {
          throw new Error("Knowledge Base table cell exceeds its token target");
        }

        return { text, prefix: fittedPrefix };
      });

      if (
        cellChunks.every(
          ({ text: chunkText, prefix: chunkPrefix }) =>
            tokenizer.encode(`${chunkPrefix}${chunkText}`).length <=
            targetTokens,
        )
      ) {
        chunks.push(...cellChunks);
        return;
      }

      maxValueTokens -= 1;
    }

    if (maxValueTokens === 0 && tokenizer.encode(value).length > 0) {
      throw new Error(
        "Knowledge Base table cell could not fit its token target",
      );
    }
  });

  return chunks;
};

const splitKnowledgeBaseTable = ({
  text,
  prefix,
  targetTokens,
  tokenizer,
}: {
  text: string;
  prefix: string;
  targetTokens: number;
  tokenizer: EmbeddingTokenizer;
}): KnowledgeBaseTableChunk[] => {
  const table = parseKnowledgeBaseTable(text);
  const headerText = [
    ...table.headerRows,
    ...(table.separator ? [table.separator] : []),
  ].join("\n");

  if (table.rows.length === 0) {
    const emptyTableText = headerText || text;
    const emptyTablePrefix = fitPrefixToText(
      prefix,
      emptyTableText,
      targetTokens,
      tokenizer,
    );

    if (emptyTablePrefix === null) {
      throw new Error(
        "Knowledge Base table header exceeds the chunk token target",
      );
    }

    return [{ text: emptyTableText, prefix: emptyTablePrefix }];
  }

  const tablePrefix = fitPrefixToText(
    prefix,
    `${headerText}${headerText ? "\n" : ""}x`,
    targetTokens,
    tokenizer,
  );

  if (tablePrefix === null) {
    return table.rows.flatMap((row, rowIndex) =>
      splitOversizedRow({
        row,
        rowIndex,
        headerCells: table.headerCells,
        prefix,
        targetTokens,
        tokenizer,
      }),
    );
  }

  const chunks: KnowledgeBaseTableChunk[] = [];
  let currentRows: string[] = [];

  const getChunkText = (rows: string[]) =>
    [
      ...table.headerRows,
      ...(table.separator ? [table.separator] : []),
      ...rows,
    ]
      .filter(Boolean)
      .join("\n");

  const flushRows = () => {
    if (currentRows.length === 0) return;

    chunks.push({ text: getChunkText(currentRows), prefix: tablePrefix });
    currentRows = [];
  };

  table.rows.forEach((row, rowIndex) => {
    const rowText = renderTableRow(row);
    const candidateText = getChunkText([...currentRows, rowText]);

    if (
      tokenizer.encode(`${tablePrefix}${candidateText}`).length <= targetTokens
    ) {
      currentRows.push(rowText);
      return;
    }

    flushRows();

    const singleRowText = getChunkText([rowText]);

    if (
      tokenizer.encode(`${tablePrefix}${singleRowText}`).length <= targetTokens
    ) {
      currentRows.push(rowText);
      return;
    }

    chunks.push(
      ...splitOversizedRow({
        row,
        rowIndex,
        headerCells: table.headerCells,
        prefix,
        targetTokens,
        tokenizer,
      }),
    );
  });

  flushRows();
  return chunks;
};

export { splitKnowledgeBaseTable };
export type { KnowledgeBaseTableChunk };
