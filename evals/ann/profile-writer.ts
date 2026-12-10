import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import type { ANNWorkloadProfile } from "./schema.js";
import { annWorkloadProfileSchema } from "./schema.js";

const createAnnWorkloadProfile = (
  profile: ANNWorkloadProfile,
): ANNWorkloadProfile => annWorkloadProfileSchema.parse(profile);

const writeAnnWorkloadProfile = async (
  filename: string,
  profile: ANNWorkloadProfile,
) => {
  const validatedProfile = createAnnWorkloadProfile(profile);
  const contents = `${JSON.stringify(validatedProfile, null, 2)}\n`;

  await mkdir(dirname(filename), { recursive: true });
  await writeFile(filename, contents, { encoding: "utf8", flag: "wx" });

  return {
    filename,
    sha256: createHash("sha256").update(contents).digest("hex"),
  };
};

export { createAnnWorkloadProfile, writeAnnWorkloadProfile };
