import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import type { ZodError } from "zod";

import type { ANNWorkloadProfile } from "./schema.js";
import { annWorkloadProfileSchema } from "./schema.js";

const formatValidationIssues = (error: ZodError) =>
  error.issues
    .map(({ path, message }) => {
      const issuePath = path.length > 0 ? `.${path.join(".")}` : "";

      return `${issuePath} ${message}`;
    })
    .join("; ");

const loadAnnWorkloadProfile = async (
  filename: string,
): Promise<{ profile: ANNWorkloadProfile; sha256: string }> => {
  let contents: string;

  try {
    contents = await readFile(filename, "utf8");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    throw new Error(
      `${filename}: unable to read ANN workload profile: ${message}`,
    );
  }

  let parsedProfile: unknown;

  try {
    parsedProfile = JSON.parse(contents);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    throw new Error(`${filename}: invalid JSON: ${message}`);
  }

  const result = annWorkloadProfileSchema.safeParse(parsedProfile);

  if (!result.success) {
    throw new Error(
      `${filename}: invalid ANN workload profile: ${formatValidationIssues(result.error)}`,
    );
  }

  return {
    profile: result.data,
    sha256: createHash("sha256").update(contents).digest("hex"),
  };
};

export { loadAnnWorkloadProfile };
