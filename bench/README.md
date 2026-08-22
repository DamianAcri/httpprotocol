# Benchmark harness

The harness compares the custom TCP implementation with a small `node:http`
server exposing the same routes. Each server runs in an isolated child process;
the parent drives pinned `autocannon` workloads and records environment data,
latency percentiles, throughput, errors, timeouts and sampled peak RSS.

```bash
npm run build
npm run bench:smoke
npm run bench
```

The full run performs one discarded warm-up and five measured ten-second runs
per condition by default. For a shorter development snapshot:

```bash
BENCH_RUNS=3 BENCH_DURATION=3 npm run bench
```

Raw JSON is written to `bench/results/` and intentionally ignored by Git. See
[`docs/BENCHMARKING.md`](../docs/BENCHMARKING.md) for the publication policy and
methodological limitations.

