import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";

const getFileSha256 = async (filename: string) =>
  createHash("sha256")
    .update(await readFile(filename))
    .digest("hex");

const getCodeRevisionMetadata = async () => {
  try {
    const gitCommit = execFileSync("git", ["rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim();
    const workingTreeStatus = execFileSync(
      "git",
      ["status", "--porcelain=v1", "--untracked-files=all"],
      { encoding: "utf8" },
    );
    const trackedDiff = execFileSync(
      "git",
      ["diff", "--binary", "HEAD", "--"],
      { encoding: "buffer", maxBuffer: 50 * 1024 * 1024 },
    );
    const untrackedFiles = execFileSync(
      "git",
      ["ls-files", "--others", "--exclude-standard", "-z"],
      { encoding: "utf8" },
    )
      .split("\0")
      .filter(Boolean);
    const workingTreeHash = createHash("sha256").update(trackedDiff);

    for (const filename of untrackedFiles.sort()) {
      workingTreeHash.update(filename).update(await readFile(filename));
    }

    return {
      gitCommit,
      workingTreeClean: workingTreeStatus.length === 0,
      workingTreeFingerprint: workingTreeHash.digest("hex"),
    };
  } catch {
    return {
      gitCommit: undefined,
      workingTreeClean: undefined,
      workingTreeFingerprint: undefined,
    };
  }
};

export { getCodeRevisionMetadata, getFileSha256 };
