import { spawnSync } from "node:child_process";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const compiledTests = path.join(root, "dist", "tests");

async function findTests(directory) {
  const output = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) output.push(...(await findTests(fullPath)));
    else if (entry.isFile() && entry.name.endsWith(".test.js")) output.push(fullPath);
  }
  return output;
}

const files = (await findTests(compiledTests)).sort();
if (files.length === 0) throw new Error(`No compiled tests found under ${compiledTests}`);

const coverage = process.argv.includes("--coverage");
const args = [...(coverage ? ["--experimental-test-coverage"] : []), "--test", ...files];
const result = spawnSync(process.execPath, args, { cwd: root, stdio: "inherit" });
if (result.error !== undefined) throw result.error;
process.exitCode = result.status ?? 1;

