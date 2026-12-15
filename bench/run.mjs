import { execFileSync, fork } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import autocannon from "autocannon";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const require = createRequire(import.meta.url);
const autocannonVersion = require("autocannon/package.json").version;
const smoke = process.argv.includes("--smoke");
const runs = smoke ? 1 : Number(process.env.BENCH_RUNS ?? 5);
const duration = smoke ? 2 : Number(process.env.BENCH_DURATION ?? 10);
const workloads = smoke
  ? [{ name: "GET /", path: "/", connections: 10, pipelining: 1 }]
  : [
      { name: "GET / (single)", path: "/", connections: 1, pipelining: 1 },
      { name: "GET /", path: "/", connections: 50, pipelining: 1 },
      { name: "GET / (pipelined)", path: "/", connections: 50, pipelining: 10 },
      {
        name: "POST /echo (1 KiB)",
        path: "/echo",
        connections: 10,
        pipelining: 1,
        method: "POST",
        body: "x".repeat(1024),
      },
    ];

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function startWorker(script) {
  return new Promise((resolve, reject) => {
    const child = fork(path.join(here, script), [], { cwd: root, stdio: ["ignore", "inherit", "inherit", "ipc"] });
    child.once("error", reject);
    child.on("message", (message) => {
      if (message?.type === "ready") resolve({ child, port: message.port });
    });
  });
}

function stopWorker(child) {
  return new Promise((resolve) => {
    child.on("message", (message) => {
      if (message?.type === "stopped") resolve(message.peakRss);
    });
    child.send({ type: "shutdown" });
  });
}

function cannon(options) {
  return new Promise((resolve, reject) => {
    autocannon(options, (error, result) => (error ? reject(error) : resolve(result)));
  });
}

async function measure(server, workload) {
  const workerName = server === "custom" ? "custom-worker.mjs" : "reference-worker.mjs";
  const { child, port } = await startWorker(workerName);
  const samples = [];
  const options = {
    url: `http://127.0.0.1:${port}${workload.path}`,
    connections: workload.connections,
    pipelining: workload.pipelining,
    ...(workload.method ? { method: workload.method } : {}),
    ...(workload.body ? { body: workload.body } : {}),
  };
  try {
    await cannon({ ...options, duration: 1 });
    for (let index = 0; index < runs; index += 1) {
      const result = await cannon({
        ...options,
        duration,
      });
      samples.push({
        requestsPerSecond: result.requests.average,
        throughputBytesPerSecond: result.throughput.average,
        p50LatencyMs: result.latency.p50,
        p99LatencyMs: result.latency.p99,
        maxLatencyMs: result.latency.max,
        errors: result.errors,
        non2xx: result.non2xx,
        timeouts: result.timeouts,
      });
    }
  } finally {
    var peakRss = await stopWorker(child);
  }
  return {
    server,
    workload: workload.name,
    connections: workload.connections,
    pipelining: workload.pipelining,
    runs,
    durationSeconds: duration,
    medianRequestsPerSecond: median(samples.map((sample) => sample.requestsPerSecond)),
    minRequestsPerSecond: Math.min(...samples.map((sample) => sample.requestsPerSecond)),
    maxRequestsPerSecond: Math.max(...samples.map((sample) => sample.requestsPerSecond)),
    medianThroughputBytesPerSecond: median(samples.map((sample) => sample.throughputBytesPerSecond)),
    medianP50LatencyMs: median(samples.map((sample) => sample.p50LatencyMs)),
    medianP99LatencyMs: median(samples.map((sample) => sample.p99LatencyMs)),
    maxLatencyMs: Math.max(...samples.map((sample) => sample.maxLatencyMs)),
    errors: samples.reduce((sum, sample) => sum + sample.errors, 0),
    non2xx: samples.reduce((sum, sample) => sum + sample.non2xx, 0),
    timeouts: samples.reduce((sum, sample) => sum + sample.timeouts, 0),
    peakRssBytes: peakRss,
    samples,
  };
}

const metadata = {
  generatedAt: new Date().toISOString(),
  commit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
  cpu: os.cpus()[0]?.model ?? "unknown",
  logicalCpus: os.cpus().length,
  platform: `${os.platform()} ${os.release()} ${os.arch()}`,
  node: process.version,
  autocannon: autocannonVersion,
  mode: smoke ? "smoke" : "measured",
  runs,
  durationSeconds: duration,
};

const results = [];
for (const workload of workloads) {
  for (const server of ["custom", "node:http"]) {
    process.stdout.write(`Benchmarking ${server} — ${workload.name}\n`);
    results.push(await measure(server, workload));
  }
}

await mkdir(path.join(here, "results"), { recursive: true });
const stamp = new Date().toISOString().replaceAll(":", "-");
const report = { metadata, results };
await writeFile(path.join(here, "results", `${stamp}.json`), JSON.stringify(report, null, 2));
await writeFile(path.join(here, "results", "latest.json"), JSON.stringify(report, null, 2));
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
