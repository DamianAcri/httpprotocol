# HTTP/1.1 TCP Server

[![CI](https://github.com/DamianAcri/http11-tcp-server/actions/workflows/ci.yml/badge.svg)](https://github.com/DamianAcri/http11-tcp-server/actions/workflows/ci.yml)

A deliberately small HTTP/1.1 origin server implemented directly on
`node:net`, without `node:http`, to explore message parsing, framing, streaming,
persistent connections and protocol security.

The project is a protocol-engineering study, not an application framework. It
keeps the boundary between TCP's byte stream and HTTP message boundaries visible
and testable.

## Highlights

- Strict request-head parser operating on octets until syntax boundaries are known.
- Streaming `Content-Length` and incremental chunked request bodies.
- Persistent HTTP/1.1 connections and ordered serial pipelining.
- Central framing policy that rejects ambiguous request boundaries.
- Configurable header, body, chunk-extension, trailer, buffer and time limits.
- Backpressure-aware response writer that pauses after `write()` returns `false`.
- 99 automated checks, including real TCP sockets and every single split point of a request.
- Reproducible `autocannon` comparison against an equivalent `node:http` server.

## Architecture

```mermaid
flowchart LR
    Client[TCP client] --> Conn[TCP connection + deadlines]
    Conn --> Buffer[Offset byte queue]
    Buffer --> Parser[HTTP head parser]
    Parser --> Framing[Framing decision]
    Framing --> Fixed[Content-Length reader]
    Framing --> Chunked[Chunked state machine]
    Fixed --> Router[Router]
    Chunked --> Router
    Router --> Encoder[Response encoder]
    Encoder --> Writer[Backpressure-aware writer]
    Writer --> Client
```

Requests on one connection are handled serially. That deliberately simple model
keeps pipelined response order deterministic while still accepting several
requests before any response is read. See [Architecture](docs/ARCHITECTURE.md).

## Protocol support

| Capability | Status | Evidence |
|---|---:|---|
| HTTP/1.1 directly over TCP | ✅ | `src/connection.ts`, integration suite |
| Custom request parser | ✅ | `src/parser.ts`, parser tests |
| Streaming request/response bodies | ✅ | fixed and chunked echo tests |
| Persistent connections | ✅ | connection integration tests |
| Ordered request pipelining | ✅ | 2- and 10-request pipeline tests |
| `Content-Length` framing | ✅ | duplicate, conflict, overflow and limit tests |
| Chunked request and response framing | ✅ | incremental decoder and raw-wire tests |
| Chunk extensions and separate trailers | ✅ | bounded decoder tests |
| Malformed-request handling | ✅ | strict syntax and incomplete-message tests |
| Framing ambiguity protection | ✅ | TE+CL and conflicting CL rejection tests |
| Resource limits | ✅ | exact-boundary and over-limit tests |
| Header, request and keep-alive deadlines | ✅ | stalled and trickled-input tests |
| Write backpressure | ✅ | deterministic `drain` tests + paused-reader integration |
| GitHub Actions on Node 22 and 24 | ✅ | `.github/workflows/ci.yml` |
| Repeatable benchmarks | ✅ | `bench/` and `docs/BENCHMARKING.md` |
| TLS | Not implemented | Intended to be terminated by a reverse proxy or dedicated TLS layer |
| HTTP/2 and HTTP/3 | Out of scope | They use fundamentally different framing and transport models |
| `Expect: 100-continue` | Not supported | Explicitly rejected with `417 Expectation Failed` |

This is a focused implementation of a documented HTTP/1.1 surface, not a claim
of complete RFC conformance.

## Correctness and security

One code path decides message framing before routing. Simultaneous
`Transfer-Encoding` and `Content-Length`, conflicting or invalid
`Content-Length`, malformed chunk syntax, obsolete folded fields, missing
HTTP/1.1 `Host` and incomplete bodies cannot leave a connection eligible for
reuse. This strict policy is intended to minimise parser disagreement and HTTP
desynchronisation risk when the origin is deployed behind an intermediary.

The implementation follows the framing precedence and connection requirements
in [RFC 9112](https://www.rfc-editor.org/rfc/rfc9112), particularly Sections
2.2, 6.1, 6.3, 7.1, 8, 9.3 and 11.2. See [Security policy](docs/SECURITY.md).

## Tests

```bash
npm ci
npm test
```

The suite uses Node's built-in test runner. It includes deterministic unit tests,
real `net.Socket` integration tests, application-write fragmentation at every
byte boundary, fixed and chunked body boundaries, persistent pipelines,
timeouts and write-side flow control. See [Testing strategy](docs/TESTING.md).

## Benchmarks

```bash
npm run build
npm run bench:smoke
npm run bench
```

The harness runs the custom server and an equivalent `node:http` baseline in
separate child processes. It records the commit, hardware, OS, Node and tool
versions, workload, request rate, throughput, p50/p99/max latency, failures and
sampled peak RSS. The goal is characterisation, not beating Node's production
HTTP stack. See [Benchmark methodology and results](docs/BENCHMARKING.md).

Development snapshot (`61888fb`, 3 × 3-second samples on the documented laptop):

| Server | GET, 50 connections | GET, 50 × pipeline 10 | Echo 1 KiB, 10 connections |
|---|---:|---:|---:|
| custom TCP | 9,068 req/s | 14,911 req/s | 8,713 req/s |
| `node:http` | 15,407 req/s | 25,011 req/s | 10,396 req/s |

All conditions completed with zero errors/timeouts. These short-run figures
validate the harness and are not presented as portable capacity claims.

## Design decisions

- [Parse HTTP syntax as octets](docs/decisions/0001-parse-http-as-octets.md)
- [Separate framing from routing](docs/decisions/0002-separate-framing-from-routing.md)
- [Reject ambiguous message framing](docs/decisions/0003-reject-ambiguous-framing.md)
- [Use an offset-based receive buffer](docs/decisions/0004-offset-byte-queue.md)

## Run locally

Requires Node.js 20 or newer.

```bash
npm ci
npm run build
npm start
```

The default listener is `127.0.0.1:8080`; override it with `HOST` and `PORT`.

```bash
curl http://127.0.0.1:8080/
curl --data-binary "hello" http://127.0.0.1:8080/echo
curl http://127.0.0.1:8080/bytes/65536 --output response.bin
```

## Limitations

This educational origin server omits TLS termination, HTTP/2, HTTP/3, proxy
semantics, broad method semantics and application-framework features. It accepts
origin-form, absolute-form and `OPTIONS *`; authority-form is not implemented.
Timeouts and limits are explicit portfolio defaults, not production guarantees.
