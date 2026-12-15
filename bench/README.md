# Benchmark harness

The harness compares the custom TCP implementation with a small `node:http`
server exposing the same routes. Each server runs in a separate child process.
The parent drives the load with `autocannon` and records environment data,
latency percentiles, throughput, HTTP status failures, errors, timeouts and sampled peak RSS.

```bash
npm run build
npm run bench:smoke
npm run bench
```

The full run performs one discarded warm-up and five measured ten-second runs
per condition by default. To shorten a development run in a POSIX shell, set both variables.

```bash
BENCH_RUNS=3 BENCH_DURATION=3 npm run bench
```

Each run writes raw JSON to the local `bench/results/` directory.
The published run includes a versioned copy of its JSON alongside the results table.
[Methodology and results](../docs/BENCHMARKING.md)

