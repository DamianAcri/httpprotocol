import { fork } from "node:child_process";
import { mkdir, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import autocannon from "autocannon";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const profileDir = path.join(root, "profiles");
await mkdir(profileDir, { recursive: true });

const child = fork(path.join(here, "custom-worker.mjs"), [], {
  cwd: root,
  stdio: ["ignore", "inherit", "inherit", "ipc"],
  execArgv: ["--cpu-prof", `--cpu-prof-dir=${profileDir}`, "--heap-prof", `--heap-prof-dir=${profileDir}`],
});

const port = await new Promise((resolve, reject) => {
  child.once("error", reject);
  child.on("message", (message) => {
    if (message?.type === "ready") resolve(message.port);
  });
});

await new Promise((resolve, reject) => {
  autocannon(
    { url: `http://127.0.0.1:${port}/`, connections: 50, pipelining: 10, duration: 10 },
    (error, result) => (error ? reject(error) : resolve(result)),
  );
});

await new Promise((resolve) => {
  child.once("exit", resolve);
  child.send({ type: "shutdown" });
});

const files = (await readdir(profileDir)).sort();
const cpuFile = files.filter((file) => file.endsWith(".cpuprofile")).at(-1);
const heapFile = files.filter((file) => file.endsWith(".heapprofile")).at(-1);
if (cpuFile === undefined || heapFile === undefined) throw new Error("Profiler output was not generated");

const profile = JSON.parse(await readFile(path.join(profileDir, cpuFile), "utf8"));
const nodes = new Map(profile.nodes.map((node) => [node.id, node.callFrame]));
const counts = new Map();
for (const id of profile.samples ?? []) counts.set(id, (counts.get(id) ?? 0) + 1);
const applicationFrames = [...counts.entries()]
  .map(([id, samples]) => ({ samples, ...nodes.get(id) }))
  .filter((frame) => String(frame.url).includes("/dist/src/"))
  .sort((first, second) => second.samples - first.samples)
  .slice(0, 10);

process.stdout.write(`${JSON.stringify({ cpuFile, heapFile, applicationFrames }, null, 2)}\n`);

