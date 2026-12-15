# Profiling and benchmarking

## What the CPU profile changed

Under pipelined GET load, the original connection handler built a filtered
array and a set of tokens to interpret the `Connection` header. The benchmark
requests omitted that header. The handler still paid the allocation cost for
every request.

In the original ten-second profile, `connectionTokens` accounted for 407 CPU
self samples. Removing the set alone left 395. Scanning the request fields
directly also removed the filtered array. The replacement function then
accounted for 88 self samples under the same workload. Those counts describe
time attributed to one function in the sampled profiles. The table below
measures end-to-end throughput separately.
[Implementation change](https://github.com/DamianAcri/http11-tcp-server/commit/52495f1e86a08d55e09d078a913e6ec6d57706e8)

To collect a fresh ten-second CPU and heap profile, build the server and run
`npm run profile`. The script uses 50 connections with pipeline depth 10 and
writes the profiles under `profiles/`.

## Benchmark design

The custom server and the `node:http` reference serve the same response payloads
on loopback. The harness runs one server at a time in a child process. The
parent generates traffic with autocannon. All latency figures include that
local client and the OS. For echo, the custom server mirrors the known body
length and the reference streams the body using Node's default response framing.

For each server and workload the harness discards a one-second warm-up, then
collects five ten-second samples. Request rates are medians of the five sample
averages. The reported p99 is the median of the five sample p99 values. Peak RSS
is the largest server-process reading taken at 25 ms intervals over the whole
condition. Both processes share the same host, and the custom server runs first
in each pair. The results describe this machine, runtime and workload.

## Measured results

Measured on 2026-12-15 at commit `41d6d6f` with Node v20.18.0, autocannon 8.0.0,
Windows x64 (build 10.0.26300) and an Intel Core i5-13420H with 12 logical CPUs.
All 40 measured samples completed with zero transport errors, timeouts and non-2xx
responses. Request rates are rounded to the nearest request per second.
[Raw JSON with all samples](benchmarks/41d6d6f.json)

| Server | Workload | Connections | Pipeline depth | Median req/s (min–max) | p99 (ms) | Peak RSS (MiB) |
|---|---|---:|---:|---:|---:|---:|
| Custom TCP | GET / (single) | 1 | 1 | 8,056 (6,946–10,373) | 0 | 81.7 |
| `node:http` | GET / (single) | 1 | 1 | 12,652 (12,051–14,334) | 0 | 54.2 |
| Custom TCP | GET / | 50 | 1 | 4,554 (4,117–5,080) | 44 | 87.6 |
| `node:http` | GET / | 50 | 1 | 6,966 (6,710–7,160) | 28 | 66.5 |
| Custom TCP | GET / (pipelined) | 50 | 10 | 5,679 (5,398–7,197) | 125 | 87.2 |
| `node:http` | GET / (pipelined) | 50 | 10 | 10,056 (9,538–10,459) | 258 | 83.2 |
| Custom TCP | POST /echo (1 KiB) | 10 | 1 | 3,924 (3,531–4,748) | 11 | 83.6 |
| `node:http` | POST /echo (1 KiB) | 10 | 1 | 4,115 (3,921–4,722) | 11 | 56.2 |

The two servers were closest on the 1 KiB echo workload. At ten connections,
the custom server handled 3,924 req/s and the reference handled 4,115 req/s.
Both recorded an 11 ms median p99. For pipelined GETs, the gap in request rate
was larger, and the reference recorded a higher p99.

## Reproduce the run

Check out the code revision recorded in the JSON report and use the recorded
Node version. Run the following in the repository root with `BENCH_RUNS` and
`BENCH_DURATION` unset.

```sh
npm ci
npm run build
npm run bench
```

The harness writes the timestamped report and `latest.json` to `bench/results/`.
The scheduled GitHub job runs the shorter smoke workload and uploads its JSON
as a workflow artifact. [Benchmark harness](../bench/README.md)
