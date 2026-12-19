import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";

import { parseInternalKnowledgeAnswerBlocks } from "../../src/features/ai-answer/services/indexing/internal-knowledge-chunking.service.js";

import type { AnswerFixture, RetrievalCase } from "./schema.js";
import { answerFixtureSchema, retrievalCaseSchema } from "./schema.js";

const readJsonl = async <T>(filename: string, parse: (value: unknown) => T) => {
  const rows: T[] = [];
  const lines = createInterface({
    input: createReadStream(filename),
    crlfDelay: Infinity,
  });
  let lineNumber = 0;

  for await (const line of lines) {
    lineNumber += 1;

    if (!line.trim()) {
      continue;
    }

    try {
      rows.push(parse(JSON.parse(line)));
    } catch (error) {
      throw new Error(
        `${filename}:${lineNumber}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  return rows;
};

const loadCases = (filename: string) =>
  readJsonl(filename, (value) => retrievalCaseSchema.parse(value));

const loadCorpus = (filename: string) =>
  readJsonl(filename, (value) => answerFixtureSchema.parse(value));

const hasEvidenceSpan = (
  fixture: AnswerFixture,
  span: { blockId: string; exactText: string },
) => {
  const block = parseInternalKnowledgeAnswerBlocks(fixture.body).find(
    ({ blockId }) => blockId === span.blockId,
  );

  return Boolean(block?.text.includes(span.exactText));
};

const validateCases = (cases: RetrievalCase[], corpus: AnswerFixture[]) => {
  const caseIds = new Set(cases.map(({ id }) => id));

  if (caseIds.size !== cases.length) {
    throw new Error("Retrieval eval case IDs must be unique");
  }

  const questionIds = new Set(corpus.map(({ questionId }) => questionId));

  if (questionIds.size !== corpus.length) {
    throw new Error("Corpus question IDs must be unique");
  }

  for (const evalCase of cases) {
    for (const edge of evalCase.candidateEdges) {
      if (!questionIds.has(edge.questionId)) {
        throw new Error(
          `${evalCase.id} references unknown candidate ${edge.questionId}`,
        );
      }

      const fixture = corpus.find(
        ({ questionId }) => questionId === edge.questionId,
      );

      if (fixture?.questionVersion !== edge.questionVersion) {
        throw new Error(
          `${evalCase.id} has a stale version for candidate ${edge.questionId}`,
        );
      }
    }

    const spans = evalCase.requiredFacts.flatMap(
      ({ evidenceSpans }) => evidenceSpans,
    );

    const matches = spans.map((span) => ({
      span,
      fixtures: corpus.filter((fixture) => hasEvidenceSpan(fixture, span)),
    }));

    if (matches.some(({ fixtures }) => fixtures.length === 0)) {
      throw new Error(
        `${evalCase.id} contains an evidence span that cannot be resolved in the corpus`,
      );
    }

    if (evalCase.category === "ANSWERABLE") {
      for (const fact of evalCase.requiredFacts) {
        const candidateSupportsFact = fact.evidenceSpans.some((span) =>
          corpus.some(
            (fixture) =>
              evalCase.candidateEdges.some(
                ({ questionId }) => questionId === fixture.questionId,
              ) && hasEvidenceSpan(fixture, span),
          ),
        );
        if (!candidateSupportsFact) {
          throw new Error(
            `${evalCase.id}/${fact.factId} has no evidence in its candidate pool`,
          );
        }
      }

      continue;
    }

    if (evalCase.category === "CANDIDATE_MISS") {
      if (
        !matches.some(({ span, fixtures }) =>
          fixtures.some(
            (fixture) =>
              !evalCase.candidateEdges.some(
                ({ questionId }) => questionId === fixture.questionId,
              ) && hasEvidenceSpan(fixture, span),
          ),
        )
      ) {
        throw new Error(`${evalCase.id} is not a candidate-coverage miss`);
      }

      continue;
    }

    if (matches.length > 0) {
      throw new Error(
        `${evalCase.id} is labeled no-evidence but has source spans`,
      );
    }
  }
};

export { loadCases, loadCorpus, validateCases };
