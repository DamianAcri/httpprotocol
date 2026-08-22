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

Development validation snapshot for commit `61888fb`, captured on 22 August
2026 with Node v20.18.0 and autocannon 8.0.0 on Windows 10.0.26200 x64, a 13th
Gen Intel Core i5-13420H (12 logical CPUs). Each row is the median of three
three-second samples after a discarded warm-up. This deliberately shorter run
validates the harness; final publication measurements should retain the default
five ten-second samples.

| Server | Workload | Conn. | Pipe | req/s median (min–max) | p50 | p99 | Errors | Peak RSS |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| custom TCP | GET single | 1 | 1 | 5,338 (5,067–7,961) | 0 ms | 0 ms | 0 | 71.3 MiB |
| `node:http` | GET single | 1 | 1 | 7,157 (6,350–9,049) | 0 ms | 0 ms | 0 | 46.4 MiB |
| custom TCP | GET persistent | 50 | 1 | 9,068 (9,049–13,380) | 5 ms | 8 ms | 0 | 77.7 MiB |
| `node:http` | GET persistent | 50 | 1 | 15,407 (14,641–15,851) | 3 ms | 6 ms | 0 | 49.5 MiB |
| custom TCP | GET pipelined | 50 | 10 | 14,911 (14,292–21,223) | 27 ms | 175 ms | 0 | 82.5 MiB |
| `node:http` | GET pipelined | 50 | 10 | 25,011 (23,640–25,208) | 17 ms | 96 ms | 0 | 64.1 MiB |
| custom TCP | POST echo 1 KiB | 10 | 1 | 8,713 (8,017–12,820) | 1 ms | 2 ms | 0 | 77.8 MiB |
| `node:http` | POST echo 1 KiB | 10 | 1 | 10,396 (10,276–13,993) | 0 ms | 1 ms | 0 | 47.8 MiB |

The baseline is faster and uses less sampled peak RSS in this snapshot, which is
the expected result for Node's mature production stack. The wide spread in some
three-second custom-server samples is also why these are labelled development
validation rather than stable capacity figures.

## Profiling

Node's built-in profilers can be used without changing server code:

```bash
node --cpu-prof --cpu-prof-dir=profiles dist/src/server.js
node --heap-prof --heap-prof-dir=profiles dist/src/server.js
```

`npm run profile` automates a ten-second 50-connection, pipeline-depth-10 load,
captures both profiles under the ignored `profiles/` directory and prints the
application frames with the most self samples.

The receive queue already uses read/write offsets and compacts only when new
capacity is required. Any further optimisation should follow profile →
hypothesis → change → identical re-measurement.

The first captured CPU profile identified repeated `Connection` token-set
construction as the second-largest application self-sample site under pipelined
GET load, despite the requests containing no `Connection` field. The server now
uses a no-allocation fast path when that field is absent; this change was made
only after the profile exposed the cost and is checked by repeating the same
profile workload. The original `connectionTokens` site had 407 self samples;
removing only the Set was inconclusive at 395. After removing the intermediate
filtered array as well, the replacement `requestWantsKeepAlive` site had 88 self
samples. Counts are profile observations rather than a throughput claim; the raw
profiles remain local, ignored artifacts.
