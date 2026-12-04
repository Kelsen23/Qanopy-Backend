import { join } from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import z from "zod";

import type { AnnWorkloadEvaluation } from "./runner.js";
import type { ANNWorkloadProfile } from "./schema.js";
import { annQueryRecallScoreSchema } from "./score.js";
import { annRecallSummaryAtKSchema } from "./summary.js";

const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);

const annRunReportSchema = z
  .object({
    metadata: z
      .object({
        reportSchemaVersion: z.literal(1),
        createdAt: z.iso.datetime(),
        profileSha256: sha256Schema,
        corpusSize: z.number().int().positive(),
        queryCount: z.number().int().positive(),
        nodeVersion: z.string().min(1),
        platform: z.string().min(1),
        architecture: z.string().min(1),
      })
      .strict(),
    evaluation: z
      .object({
        profileSchemaVersion: z.literal(1),
        dataset: z
          .object({
            name: z.string().min(1),
            source: z.string().min(1),
            seed: z.number().int().nonnegative().optional(),
            generatorParameters: z
              .object({
                distribution: z.enum(["CLUSTERED", "UNIFORM", "ANISOTROPIC"]),
                clusterCount: z.number().int().positive().optional(),
                noiseScale: z.number().positive().optional(),
              })
              .strict()
              .optional(),
          })
          .strict(),
        dimensions: z.number().int().positive(),
        distanceMetric: z.literal("COSINE"),
        index: z
          .object({
            type: z.literal("HNSW"),
            parameters: z
              .object({
                m: z.number().int().positive(),
                efConstruction: z.number().int().positive(),
                efSearch: z.number().int().positive(),
                randomSeed: z.number().int(),
              })
              .strict(),
          })
          .strict(),
        queries: z.array(annQueryRecallScoreSchema).min(1),
        summary: z.array(annRecallSummaryAtKSchema),
        performance: z
          .object({
            measurementScope: z.string().min(1),
            warmupIterations: z.number().int().nonnegative(),
            measuredIterations: z.number().int().positive(),
            indexBuildMs: z
              .object({
                exactCosine: z.number().nonnegative(),
                hnsw: z.number().nonnegative(),
              })
              .strict(),
            queryLatencyMs: z
              .array(
                z
                  .object({
                    candidateDepth: z.number().int().positive(),
                    exactCosine: z
                      .object({
                        mean: z.number().nonnegative(),
                        p50: z.number().nonnegative(),
                        p95: z.number().nonnegative(),
                      })
                      .strict(),
                    hnsw: z
                      .object({
                        mean: z.number().nonnegative(),
                        p50: z.number().nonnegative(),
                        p95: z.number().nonnegative(),
                      })
                      .strict(),
                  })
                  .strict(),
              )
              .min(1),
          })
          .strict(),
      })
      .strict(),
  })
  .strict();

type AnnRunReport = z.infer<typeof annRunReportSchema>;

const createAnnRunReport = ({
  profile,
  profileSha256,
  evaluation,
  createdAt = new Date().toISOString(),
}: {
  profile: ANNWorkloadProfile;
  profileSha256: string;
  evaluation: AnnWorkloadEvaluation;
  createdAt?: string;
}): AnnRunReport =>
  annRunReportSchema.parse({
    metadata: {
      reportSchemaVersion: 1,
      createdAt,
      profileSha256,
      corpusSize: profile.corpus.length,
      queryCount: profile.queries.length,
      nodeVersion: process.version,
      platform: process.platform,
      architecture: process.arch,
    },
    evaluation,
  });

const writeAnnRunReport = async (report: AnnRunReport): Promise<string> => {
  const reportDirectory = fileURLToPath(
    new URL("../../.eval-results/ann/", import.meta.url),
  );
  const timestamp = report.metadata.createdAt.replace(/[.:]/g, "-");
  const reportPath = join(reportDirectory, `run-${timestamp}.json`);

  await mkdir(reportDirectory, { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, {
    encoding: "utf8",
    flag: "wx",
  });

  return reportPath;
};

export { annRunReportSchema, createAnnRunReport, writeAnnRunReport };
export type { AnnRunReport };
