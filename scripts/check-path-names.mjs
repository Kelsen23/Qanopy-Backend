import fs from "node:fs";
import path from "node:path";

const roots = ["src", "tests", "evals"];
const ignoredSubtrees = new Set([path.join("src", "generated", "prisma")]);
const invalidPaths = [];
const invalidScriptNames = [];

function hasKebabCaseName(name) {
  return /^[a-z0-9][a-z0-9.-]*$/.test(name);
}

function visit(relativePath) {
  for (const entry of fs.readdirSync(relativePath, { withFileTypes: true })) {
    const childPath = path.join(relativePath, entry.name);

    if (ignoredSubtrees.has(childPath)) continue;
    if (!hasKebabCaseName(entry.name)) invalidPaths.push(childPath);
    if (entry.isDirectory()) visit(childPath);
  }
}

for (const root of roots) visit(root);

const packageJson = JSON.parse(fs.readFileSync("package.json", "utf8"));
for (const name of Object.keys(packageJson.scripts)) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*(?::[a-z0-9]+(?:-[a-z0-9]+)*)*$/.test(name)) {
    invalidScriptNames.push(name);
  }
}

if (invalidPaths.length > 0 || invalidScriptNames.length > 0) {
  console.error("Expected kebab-case names for authored source paths:");
  for (const invalidPath of invalidPaths) console.error(`- ${invalidPath}`);
  if (invalidScriptNames.length > 0) {
    console.error("Expected kebab-case npm script names:");
    for (const name of invalidScriptNames) console.error(`- ${name}`);
  }
  process.exitCode = 1;
}
