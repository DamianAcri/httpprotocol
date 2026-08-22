# Benchmark methodology

The benchmark is intended to characterise this educational implementation, not
to claim superiority over Node's production HTTP stack.

## Design

- Pinned `autocannon` development dependency.
- The custom server and equivalent `node:http` baseline run in separate child
  processes on loopback.
- Both expose `/`, `/echo` and `/bytes/:length` with equivalent payloads.
- Every condition has a discarded one-second warm-up.
- A publication run uses five measured ten-second samples per condition.
- The report records commit, CPU, logical cores, OS, Node/tool versions,
  duration, connections, pipeline depth, req/s, throughput, p50/p99/max latency,
  errors, timeouts and sampled peak RSS.
- Median request rate and latency are reported with min/max request-rate spread.

Raw timestamped JSON is generated under the ignored `bench/results/` directory.
The scheduled GitHub workflow runs a smoke sample and uploads its JSON as an
artifact; benchmark numbers are not a pull-request pass/fail gate because hosted
runner performance is noisy.

## Workloads

| Workload | Connections | Pipeline | Payload |
|---|---:|---:|---:|
| GET single | 1 | 1 | small root response |
| GET persistent | 50 | 1 | small root response |
| GET pipelined | 50 | 10 | small root response |
| POST echo | 10 | 1 | 1 KiB |

## Local results

The table below is populated only from a completed local measured run. Results
are machine-specific and should be compared by methodology and relative shape,
not treated as portable capacity claims.

_Measured snapshot pending the validation run._

## Profiling

Node's built-in profilers can be used without changing server code:

```bash
node --cpu-prof --cpu-prof-dir=profiles dist/src/server.js
node --heap-prof --heap-prof-dir=profiles dist/src/server.js
```

The receive queue already uses read/write offsets and compacts only when new
capacity is required. Any further optimisation should follow profile →
hypothesis → change → identical re-measurement.

