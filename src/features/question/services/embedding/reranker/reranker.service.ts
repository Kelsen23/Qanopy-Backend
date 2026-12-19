import normalizeText from "../../../utils/normalize-text.util.js";

const rerankerRepresentationVersion = "dense-reranker-text-v1";

const truncateText = (text: string, maxCharacters: number) =>
  text.length > maxCharacters ? text.slice(0, maxCharacters) : text;

const buildRerankerText = (
  {
    title,
    body,
    tags,
  }: {
    title: string;
    body: string;
    tags: string[];
  },
  { maxCharacters = Number.MAX_SAFE_INTEGER }: { maxCharacters?: number } = {},
) =>
  truncateText(
    `Title: ${normalizeText(title)}\nTags: ${tags.map(normalizeText).join(", ")}\nBody: ${body.trim().replace(/\r\n/g, "\n")}`,
    maxCharacters ?? Number.MAX_SAFE_INTEGER,
  );

export { buildRerankerText, rerankerRepresentationVersion };
