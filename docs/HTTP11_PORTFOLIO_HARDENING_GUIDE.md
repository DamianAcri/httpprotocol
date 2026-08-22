
HTTP/1.1-from-TCP Portfolio Hardening: Research and Implementation Guide
Executive summary
For a student portfolio aimed at engineering roles at firms such as Goldman Sachs, the strongest version of this project is not “a TypeScript web server with lots of features”. It is a deliberately scoped systems project that can demonstrate, with evidence, that you understand the boundary between TCP and HTTP, message framing, streaming, parser correctness, resource control, backpressure, security ambiguity, persistent connections and performance measurement.

The normative baseline should now be RFC 9112 — HTTP/1.1, not the superseded RFC 7230 family. RFC 9112 gives you unusually good material for a portfolio because many of the interesting implementation choices are explicit protocol requirements: parsing messages as octets, determining message-body length, parsing chunked coding, preserving response order under pipelining, consuming a request body before reusing a connection, handling malformed framing and avoiding request-smuggling ambiguities. 

Your present server already has the right foundation: raw node:net TCP, your own parser, a dynamic receive buffer, Content-Length, streaming BodyReaders, persistent HTTP/1.1 connections and explicit memory limits. The next work should therefore be depth rather than breadth.

My recommended order is:

Priority	Work	Why it materially improves the portfolio
Highest	Extract parser/framing/body/connection modules and build a serious raw-wire test suite	Turns a working experiment into an inspectable protocol implementation
Highest	Harden message framing: duplicate Content-Length, TE + CL, malformed headers, incomplete bodies, Host, obsolete folding	Demonstrates that you understand where HTTP parsing becomes a security problem
Highest	Prove arbitrary TCP fragmentation and persistent/pipelined request handling	Demonstrates the TCP/HTTP boundary rather than happy-path string parsing
High	Implement chunked request decoding as a bounded streaming state machine	The most natural substantial protocol feature after Content-Length
High	Add phase-specific timeouts and write-side backpressure	Demonstrates resource management and failure behaviour
High	CI for typecheck, build, unit and raw-TCP integration tests	Makes correctness continuously visible
Medium	Benchmark against node:http, then CPU/heap-profile before optimising	Demonstrates measurement rather than performance claims
Medium	Architecture diagrams, ADR-style design decisions and a shorter README	Converts the implementation into something a recruiter can understand in two minutes
Low	Rename and improve the repository description	Immediate presentation improvement

The single most valuable technical story you can eventually tell is something like:

“I implemented a focused HTTP/1.1 origin server directly on TCP rather than node:http. I tested it against arbitrary stream fragmentation, implemented both fixed-length and chunked message framing, deliberately reject ambiguous framing that can cause HTTP desynchronisation, respect TCP write backpressure, enforce resource/time limits, and benchmark/profile the implementation against Node’s standard HTTP stack.”

That is much stronger than claiming general “RFC compliance”. RFC 9112 itself contains substantial syntax and connection-management requirements, including request-target forms and malformed-message handling, so unless you implement and test a broad conformance surface I would call the project a “focused HTTP/1.1 implementation”, not an “RFC-compliant HTTP server”. 

Standards and evidence map
The following is the source map I would use both while implementing the changes and when adding references to docs/design-decisions.md.

Improvement	Primary / authoritative basis	Exact sections to keep beside the code
Rename / description / README positioning	GitHub README and Markdown guidance; no HTTP specification governs repository naming	No RFC section
Code structure	Parnas, On the Criteria To Be Used in Decomposing Systems into Modules	No RFC section; design principle rather than protocol requirement
Parser and tests	RFC 9112	§2.1 Message Format; §2.2 Message Parsing; §3 Request Line; §5.1 Field Line Parsing; §5.2 Obsolete Line Folding; §8 Handling Incomplete Messages
TCP fragmentation tests	RFC 9293	§2.2 Key TCP Concepts
Persistent connections	RFC 9112	§9.3 Persistence
Pipelining	RFC 9112	§9.3.2 Pipelining; RFC 9110 §9.2.1 Safe Methods and §9.2.2 Idempotent Methods are useful supplementary semantics
Content-Length	RFC 9112 + RFC 9110	RFC 9112 §6.2 and §6.3; RFC 9110 §8.6
Transfer-Encoding	RFC 9112	§6.1
Chunked coding	RFC 9112	§7.1, §7.1.1 Chunk Extensions, §7.1.2 Trailer Section, §7.1.3 Decoding Chunked
Framing security	RFC 9112	§2.2; §3; §5.2; §6.1; §6.3; §11.2 Request Smuggling
Host	RFC 9110 / RFC 9112	RFC 9110 §7.2; RFC 9112 §3.2 and Appendix C.2.1
Timeouts	RFC 9112 + Node official docs	RFC 9112 §9.5; Node net.Socket.setTimeout; http.Server.headersTimeout, requestTimeout, keepAliveTimeout
Backpressure	Node official net and stream documentation	No HTTP RFC section; transport/runtime concern
Benchmark methodology	autocannon/wrk2 primary project docs; Dean & Barroso	No protocol requirement
Profiling	Node CLI / Inspector docs	--cpu-prof, --heap-prof, node:inspector
CI	GitHub Actions official documentation	No RFC section
Architecture diagram	GitHub Mermaid support; Parnas	No RFC section
Design decisions	Parnas; ADR practice	RFC sections depend on the individual decision

The most important source is RFC 9112. In particular, its body-length precedence in §6.3 should effectively become the specification for a dedicated framing.ts module. It explicitly handles Transfer-Encoding + Content-Length, invalid or conflicting Content-Length, chunked requests, fixed-length requests and requests with no framing field. 

RFC 9293 §2.2 is the citation for why fragmented-input testing matters: TCP provides applications with a reliable ordered byte stream, while TCP segments are an underlying transport detail. Your HTTP parser therefore cannot rely on a data callback, socket.write() call, packet or segment corresponding to a request line, header or body boundary. 

For architecture, David Parnas's 1972 paper On the Criteria To Be Used in Decomposing Systems into Modules remains directly relevant. Its central argument is that effective modularisation should hide design decisions rather than merely divide the programme according to execution steps. For this server, “how request framing is determined”, “how connection I/O behaves”, and “how body encodings are decoded” are exactly the sort of decisions worth isolating. 

For security context, the original Linhart et al. work on HTTP Request Smuggling established the attack class around inconsistent message interpretation by multiple HTTP processors; RFC 9112 now explicitly references request smuggling in §11.2 and ties mitigations to stricter message-framing rules in §6.3. 
 James Kettle's 2019 HTTP Desync Attacks: Request Smuggling Reborn showed that these discrepancies remained practically exploitable in modern proxy/backend chains. 

The subject is not merely historical. Cloudflare documented a 2025 Pingora request-smuggling flaw involving persistent HTTP/1.1 connection/body handling, and in March 2026 published another analysis of Pingora OSS framing inconsistencies, including a classic situation in which different components selected different framing interpretations. 
 Fastly has likewise published engineering material on defending against HTTP desynchronisation by avoiding parser disagreement across components. 
 These are excellent references for a docs/security.md, provided you state the nuance that your server is an origin server rather than a proxy: request smuggling becomes especially dangerous when two HTTP recipients disagree about boundaries, for example a reverse proxy and your server. That distinction follows directly from RFC 9112's definition of the attack. 

For performance methodology, Jeffrey Dean and Luiz André Barroso's The Tail at Scale is a useful academic citation for reporting latency distributions rather than celebrating only mean latency or requests per second: high-percentile latency can matter substantially even when average latency looks healthy. 
 For the load generator itself, autocannon is specifically an HTTP/1.1 benchmarking tool with HTTP pipelining support, while wrk2 adds a constant-throughput model and latency accounting intended to address coordinated omission. 

Protocol correctness, structure and test strategy
Rename and description. I would rename httpprotocol to:

text
Copy
http11-from-tcp
My second choice would be http11-tcp-server. The former better communicates the educational/systems premise.

The GitHub description should be closer to:

HTTP/1.1 server built directly on Node.js TCP sockets in TypeScript — custom parsing, streaming bodies, persistent connections, chunked framing, backpressure and protocol-hardening tests.

Until chunked/backpressure exist, omit those words rather than advertising roadmap work as implemented.

The first paragraph of the README should say:

A deliberately small HTTP/1.1 origin server implemented directly on node:net, without node:http, to explore message parsing, framing, streaming, persistent connections and protocol security.

GitHub describes the README as the place to explain what a project does and why it is useful, and GitHub profile guidance encourages pinning work that best represents you; that makes the first screen of this repository much more important than exhaustive installation instructions. 

Code structure. I would move away from the current “most things in index.ts” layout to this:

text
Copy
src/
├── server.ts
├── connection.ts
├── buffer.ts
├── parser.ts
├── framing.ts
├── body.ts
├── chunked.ts
├── response.ts
├── router.ts
├── errors.ts
└── types.ts

tests/
├── unit/
│   ├── parser.test.ts
│   ├── framing.test.ts
│   ├── chunked.test.ts
│   └── buffer.test.ts
└── integration/
    ├── http11.test.ts
    ├── fragmentation.test.ts
    ├── pipelining.test.ts
    ├── timeouts.test.ts
    └── backpressure.test.ts
The important point is not the number of files. Following the information-hiding argument in Parnas, each module should own a meaningful design decision. framing.ts, for example, should be the only place that decides whether a request has no body, a fixed-length body or a chunked body. 

I would model that decision explicitly:

ts
Copy
export type RequestFraming =
  | { kind: "none" }
  | { kind: "content-length"; length: number }
  | { kind: "chunked" };
One particularly important structural change is to preserve repeated header fields until framing has been resolved. Do not parse directly into a plain object that silently overwrites the first Content-Length with the second. RFC 9112 §6.3 distinguishes valid identical values from conflicting values, and that decision cannot be made if earlier instances have already disappeared. 

For example:

ts
Copy
export interface HeaderField {
  readonly name: Buffer;
  readonly value: Buffer;
}

export interface ParsedHead {
  readonly method: string;
  readonly target: Buffer;
  readonly version: "HTTP/1.0" | "HTTP/1.1";
  readonly fields: readonly HeaderField[];
}
Then the application-friendly normalisation can happen after wire-level validation and framing.

Parser correctness. RFC 9112 §2.2 is unusually useful here. It specifies parsing the start-line and fields before treating the body as a stream, and warns against parsing the wire representation as Unicode before field boundaries have been determined. It also treats several whitespace ambiguities as potential security issues. 

I would therefore keep the receive buffer as Buffer/octets until you have found:

text
Copy
request-line CRLF
header-field CRLF
...
CRLF
Only then decode the portions whose syntax requires textual interpretation.

A strict request-line parser is reasonable for this project:

ts
Copy
function parseRequestLine(line: Buffer): RequestLine {
  // Deliberately require the RFC's normal METHOD SP TARGET SP VERSION form.
  const first = line.indexOf(0x20);
  const second = first >= 0 ? line.indexOf(0x20, first + 1) : -1;

  if (
    first <= 0 ||
    second <= first + 1 ||
    line.indexOf(0x20, second + 1) !== -1
  ) {
    throw new HTTPError(400, "Malformed request line", true);
  }

  // Validate each component separately...
}
RFC 9112 §3 permits recipients to be lenient about some whitespace but explicitly warns that different leniency policies among recipients can create request-smuggling vulnerabilities. For a portfolio server, strict rejection gives you a much clearer security policy. 

There is also a standards gap worth checking in your existing implementation: RFC 9112 §3.2 defines four request-target forms and explicitly requires servers to accept absolute-form, even though direct-origin traffic usually uses origin-form. If your parser currently only recognises paths such as /echo, either implement absolute-form or list its absence accurately under limitations. 

Testing strategy. I would use three distinct layers.

The first layer is deterministic unit testing of parser and framing functions. The second is deterministic fragmentation testing where you feed a parser arbitrary Buffer slices. The third is a real net.Socket integration suite. RFC 9293's byte-stream abstraction is the rationale for the latter two layers. 

For a valid request:

ts
Copy
const wire = Buffer.from(
  "POST /echo HTTP/1.1\r\n" +
  "Host: localhost\r\n" +
  "Content-Length: 5\r\n" +
  "\r\n" +
  "hello",
  "ascii",
);

for (let cut = 1; cut < wire.length; cut++) {
  const parser = new ConnectionParser();

  parser.push(wire.subarray(0, cut));
  parser.push(wire.subarray(cut));

  assert.deepEqual(parser.takeRequest(), expected);
}
Then add random multi-way partitions:

ts
Copy
function partition(buf: Buffer, cuts: readonly number[]): Buffer[] {
  const out: Buffer[] = [];
  let start = 0;

  for (const end of [...cuts, buf.length]) {
    out.push(buf.subarray(start, end));
    start = end;
  }

  return out;
}
Do not describe a series of socket.write() calls as “forcing TCP packets”. TCP is free to segment or coalesce the byte stream independently. Describe these accurately as fragmented application writes or arbitrary receive-buffer boundaries. 

A strong core matrix would be:

Test	Level	Expected result
Basic GET	unit + integration	200, correct body
Request line split at every byte	deterministic fragmentation	Same parsed request
\r\n\r\n split across reads	fragmentation	Header termination still found
Header name/value split	fragmentation	Same field representation
Body split into one-byte reads	fragmentation + integration	Exact body
Headers and first body bytes in same read	unit + integration	Body prefix retained correctly
Two requests in one TCP write	integration	Two responses
Ten GETs written without waiting	pipeline integration	Ten responses in request order
POST body immediately followed by GET	integration	Body bytes cannot consume next request
Premature EOF during declared body	integration	Incomplete request; connection closed
Header exactly at configured limit	unit	accepted
Header one byte over limit	unit + integration	rejected
Malformed request line	unit + integration	400, close
Whitespace before first field	unit	reject
Obsolete folded field	unit	reject
Missing HTTP/1.1 Host	integration	400
HTTP/1.0 request	integration	documented connection behaviour

RFC 9112 §5.2 explicitly allows a server to reject obsolete line folding with 400, while its Appendix C highlights missing Host as an HTTP/1.1 error condition. Current Node HTTP also defaults to requiring the HTTP/1.1 Host header. 

Node's built-in node:test is a perfectly credible choice if you do not already depend on another framework; Node supports its own test runner and coverage facilities. 
 The important thing for this portfolio is the quality of the wire cases, not which assertion library you use.

Pipelining. You do not need parallel request execution to claim correct HTTP/1.1 pipelining. RFC 9112 §9.3.2 says a client may send several requests before waiting for responses, and although a server may process suitable requests in parallel, it must send responses in request order. A straightforward serial per-connection loop satisfies that ordering requirement while remaining easy to reason about. 

ts
Copy
async function serveConnection(conn: TCPConn): Promise<void> {
  while (!conn.closed) {
    const head = await readRequestHead(conn);
    if (head === null) return;

    const framing = determineRequestFraming(head);
    const body = makeBodyReader(conn, framing);

    const response = await route(head, body);

    // Critical for connection reuse:
    await body.finishOrDiscard();

    await writeResponse(conn, response);

    if (!shouldKeepAlive(head, response)) {
      conn.end();
      return;
    }
  }
}
That finishOrDiscard() policy is important. RFC 9112 §9.3 states that a server which wants to keep the connection persistent must consume the entire request body; otherwise leftover body bytes can be mistaken for the next request. The recent Cloudflare Pingora incident is also a useful real-world case study of why request-body lifecycle and connection reuse interact badly when implemented incorrectly. 

Your highest-value pipelining test is therefore not merely two GETs:

text
Copy
POST /echo HTTP/1.1\r\n
Host: x\r\n
Content-Length: 5\r\n
\r\n
helloGET / HTTP/1.1\r\n
Host: x\r\n
\r\n
Send that as one continuous byte stream and prove that hello belongs solely to request one and GET /... solely to request two.

Chunked transfer coding. This should be your largest new protocol feature. RFC 9112 §6.1 requires HTTP/1.1 recipients to be able to parse chunked transfer coding because it provides framing when content length is not known ahead of time. Section 7.1 defines the wire grammar, §7.1.1 covers extensions, §7.1.2 trailers, and §7.1.3 provides a decoding algorithm. 

A chunked message is conceptually:

text
Copy
<size in hexadecimal>\r\n
<size bytes of data>\r\n
...
0\r\n
<trailers>\r\n
I would implement it as a real incremental state machine, not split("\r\n"):

ts
Copy
type ChunkState =
  | { kind: "size" }
  | { kind: "data"; remaining: number }
  | { kind: "data-crlf" }
  | { kind: "trailers" }
  | { kind: "done" };
The state transition should look like:

text
Copy
SIZE
  │ non-zero
  ▼
DATA(n)
  │ n consumed
  ▼
DATA_CRLF
  │
  └──────────────► SIZE

SIZE == 0
  │
  ▼
TRAILERS
  │ empty line
  ▼
DONE
For chunk sizes, avoid immediately doing:

ts
Copy
parseInt(size, 16);
on an arbitrarily long attacker-controlled value. RFC 9112 explicitly warns that huge hexadecimal chunk sizes can cause integer overflow or loss of precision. Parse into bigint, apply your configured limit, and convert to number only afterwards. 

ts
Copy
function parseChunkSize(raw: string, maxBodyBytes: number): number {
  const semi = raw.indexOf(";");
  const digits = semi === -1 ? raw : raw.slice(0, semi);

  if (!/^[0-9A-Fa-f]+$/.test(digits)) {
    throw new HTTPError(400, "Invalid chunk size", true);
  }

  const size = BigInt(`0x${digits}`);

  if (size > BigInt(maxBodyBytes)) {
    throw new HTTPError(413, "Chunk exceeds body limit", true);
  }

  return Number(size);
}
Do not reject every chunk extension merely because you do not use them. RFC 9112 §7.1.1 says recipients must ignore unrecognised chunk extensions, but it also recommends bounding their aggregate length. Therefore validate enough syntax to find the framing unambiguously, impose an extension-line limit, then ignore extension semantics. 

For trailers, the simplest safe portfolio policy is: parse them under bounded field-line rules, expose them separately if desired, but never silently merge them into the original header map. RFC 9112 §7.1.2 specifically constrains such merging. 

The comparison worth putting in your README is:

Property	Content-Length	Transfer-Encoding: chunked
Total body size known before transfer	Yes	Not required
Streaming possible	Yes	Yes
Framing mechanism	Decimal byte count	Per-chunk hexadecimal sizes + zero terminator
Connection can remain persistent	Yes, after exact byte count	Yes, after terminating zero chunk
Trailers	Not part of CL framing	Optional trailer section
Implementation complexity	Relatively small	Incremental state machine
Main edge cases	duplicate/invalid/overflowing length	malformed hex, chunk CRLF, overflow, extensions, trailers, premature EOF

These differences follow directly from RFC 9112 §§6.2, 6.3 and 7.1. 

Chunked tests should include at least:

text
Copy
4\r\nWiki\r\n5\r\npedia\r\n0\r\n\r\n
as well as uppercase hexadecimal, multiple chunks, chunk extensions, trailers, a zero-length body, a size line split one byte at a time, chunk data split one byte at a time, CR and LF arriving separately, invalid hex, a missing data terminator, huge chunk numerals, premature EOF and a stream that never supplies the terminal zero chunk. RFC 9112 §8 specifically treats a chunked body without the terminating zero-size chunk as incomplete. 

Security, timeouts and backpressure
The strongest security improvement is to create a single, explicit framing policy and make malformed framing terminal for the connection.

A central function should decide framing before any route sees the request:

ts
Copy
function determineRequestFraming(head: ParsedHead): RequestFraming {
  const transferEncoding = getAllFields(head, "transfer-encoding");
  const contentLength = getAllFields(head, "content-length");

  if (transferEncoding.length > 0 && contentLength.length > 0) {
    throw new HTTPError(
      400,
      "Ambiguous Transfer-Encoding / Content-Length framing",
      true, // close connection
    );
  }

  if (transferEncoding.length > 0) {
    return determineTransferEncoding(transferEncoding);
  }

  if (contentLength.length > 0) {
    return determineContentLength(contentLength);
  }

  return { kind: "none" };
}
RFC 9112 technically permits a server that receives both Transfer-Encoding and Content-Length either to reject the request or to process according to Transfer-Encoding, but regardless it requires closing the connection afterwards because this ambiguity can lead to request-smuggling attacks. For a small origin server, 400 + close is the simplest and most auditable policy. 

For Content-Length, do not merely use the first value. RFC 9112 §6.3 says an otherwise invalid multi-value length may be processed only when every valid value is identical; conflicting values are an unrecoverable framing error for a request and require 400 followed by connection closure. 

A parser can therefore normalise:

text
Copy
Content-Length: 5
Content-Length: 5
and:

text
Copy
Content-Length: 5, 5
to the same value, while rejecting:

text
Copy
Content-Length: 5
Content-Length: 6
The parser should validate decimal syntax before converting it, use an integer representation that cannot silently lose precision, and then enforce your configured body cap.

For Transfer-Encoding, your initial supported set can deliberately be just chunked. If a request contains a transfer coding you do not understand, RFC 9112 §6.1 recommends 501 Not Implemented; if a request's transfer-coding sequence does not finish in chunked, §6.3 says framing is indeterminate and requires 400 plus closure. 

I would explicitly test this matrix:

Input	Recommended policy	Basis
Content-Length: 5	fixed length 5	RFC 9112 §6.3
two Content-Length: 5 fields	normalise to 5	RFC 9112 §6.3
Content-Length: 5, 5	normalise to 5	RFC 9112 §6.3
Content-Length: 5, 6	400, close	RFC 9112 §6.3
invalid/overflowing CL	400, close	RFC 9112 §6.3
Transfer-Encoding: chunked	chunk decoder	RFC 9112 §§6.1, 7.1
TE: chunked + any CL	400, close	deliberately strict option under §§6.1/6.3
unknown transfer coding	501, close	RFC 9112 §6.1
request TE where final coding is not chunked	400, close	RFC 9112 §6.3
HTTP/1.0 with Transfer-Encoding	framing fault, close	RFC 9112 §6.1
incomplete fixed body	mark incomplete, close	RFC 9112 §§6.3, 8
incomplete chunked body	mark incomplete, close	RFC 9112 §8

The request-smuggling literature is directly relevant to why this matters. RFC 9112 defines smuggling as exploiting parsing differences between recipients; Kettle's desynchronisation research shows how disagreements about where one request ends can poison the interpretation of subsequent traffic; Cloudflare's Pingora disclosures provide modern implementation examples. 

A good README design-decision statement would be:

Ambiguous framing is rejected rather than normalised. Requests containing both Transfer-Encoding and Content-Length, conflicting Content-Length values, invalid message framing or incomplete bodies are not eligible for connection reuse. This deliberately selects the strict error-handling path permitted or required by RFC 9112 to minimise parser ambiguity across HTTP intermediaries.

That claim is supportable by §§6.1, 6.3, 9.3 and 11.2. 

Other security-oriented parser tests should include whitespace between the request-line and first header field, obsolete line folding, malformed field lines and intentionally strange request-line whitespace. RFC 9112 explicitly connects several such ambiguities to smuggling or response-splitting risk. 

Timeouts. A raw net.Socket does not have a timeout by default. Node's socket.setTimeout() is an inactivity timer, and the timeout event merely notifies your code; it does not itself terminate the socket. 
 This distinction matters because a client that continually trickles data can avoid an inactivity timeout while still occupying resources for a long time.

Node's own HTTP server therefore exposes separate concepts including headersTimeout, requestTimeout and keepAliveTimeout. In the current Node documentation, the first limits the time allowed to receive the complete headers, the second limits receipt of the complete request, and the third controls how long an idle persistent connection waits after a response. Node explicitly describes non-zero header and request timeouts as protection against potential denial-of-service exposure when there is no reverse proxy in front. 
 RFC 9112 §9.5, by contrast, deliberately specifies no universal duration for persistent-connection timeouts. 

So do not copy a number from an RFC; make your values configurable. For a portfolio/demo configuration, something such as:

ts
Copy
export interface ServerLimits {
  maxHeaderBytes: number;
  maxBodyBytes: number;
  maxChunkExtensionBytes: number;

  headersTimeoutMs: number;
  requestTimeoutMs: number;
  keepAliveTimeoutMs: number;
}
with sample development values:

ts
Copy
const limits: ServerLimits = {
  maxHeaderBytes: 8 * 1024,
  maxBodyBytes: 1 * 1024 * 1024,
  maxChunkExtensionBytes: 1024,

  headersTimeoutMs: 10_000,
  requestTimeoutMs: 30_000,
  keepAliveTimeoutMs: 5_000,
};
would make the policy obvious. Those particular durations are portfolio defaults, not protocol requirements. Current Node HTTP defaults are substantially configurable and its documented header/request/keep-alive defaults should be treated as implementation context, not normative values for your server. 

Implement total phase deadlines rather than relying solely on socket inactivity:

ts
Copy
async function withDeadline<T>(
  ms: number,
  action: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();

  const timer = setTimeout(() => {
    controller.abort(new Error("deadline exceeded"));
  }, ms);

  try {
    return await action(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}
Then test:

text
Copy
connect
send "GET / HTTP/1.1\r\nHo"
wait past headers timeout
→ 408/close
and:

text
Copy
POST /echo HTTP/1.1
Host: x
Content-Length: 100

abc
[stall]
→ request timeout, connection no longer reusable
as well as:

text
Copy
request → response → no additional bytes
[wait past keep-alive timeout]
→ socket closes
Backpressure. This is one of the cleanest improvements you can make because Node's official behaviour is explicit. socket.write() returns false when all or part of the data has been queued in user memory, and a subsequent 'drain' event tells you when the write buffer is free again. 
 The general Node stream documentation says that once write() returns false, producers should stop writing until 'drain'; continuing to enqueue writes can drive memory usage upwards. 

Your existing soWrite wrapper should therefore expose this rather than resolving merely because socket.write() accepted a callback.

A small robust abstraction is:

ts
Copy
import { once } from "node:events";
import type { Socket } from "node:net";

export async function writeWithBackpressure(
  socket: Socket,
  data: Buffer,
): Promise<void> {
  if (socket.destroyed) {
    throw new Error("cannot write to destroyed socket");
  }

  if (socket.write(data)) {
    return;
  }

  await Promise.race([
    once(socket, "drain").then(() => undefined),
    once(socket, "close").then(() => {
      throw new Error("socket closed before drain");
    }),
  ]);
}
For production-quality code I would also centralise error/abort handling and listener cleanup, but the important portfolio invariant is:

text
Copy
write() == true
      │
      └── continue

write() == false
      │
      ▼
 stop producer
      │
 wait for drain
      │
      ▼
 continue
The relevant design alternatives are:

Strategy	Advantage	Disadvantage	Recommendation here
Ignore write() return value	Tiny implementation	Allows uncontrolled user-space queuing	Do not use
Explicitly await 'drain'	Makes backpressure mechanism visible; fits BodyReader	You own error/close handling	Best fit for this portfolio
Convert bodies to Node Readable and pipe()/pipeline()	Built-in stream machinery handles flow control	Hides some of what this project is intended to demonstrate	Good reference implementation, not necessary

Node itself recommends respecting the false return and waiting for 'drain', so the second strategy gives you both a clean API and a discussion point for interviews. 

Backpressure deserves both a deterministic unit test and a slower integration test. The deterministic test should use a fake writable whose first write() returns false, assert that no second write occurs, emit 'drain', then verify writing resumes. The integration version can stream a large response to a client that intentionally reads slowly and record the server's maximum queued writableLength and memory usage. Do not make an exact RSS threshold part of the test; use the integration run as observational evidence because process memory is affected by more than this single buffer.

Benchmarking, profiling and performance evidence
The benchmark goal should be characterisation, not winning.

node:http has had years of optimisation and should be your comparison baseline, not an opponent whose defeat is necessary for the project to be impressive. A README result such as “the custom implementation is slower than Node's production HTTP stack, then profiling showed where the difference came from” is a better engineering story than an unexplained requests-per-second number.

autocannon is a sensible primary tool because it directly targets HTTP/1.1 and supports pipelining. 
 Pin it as a development dependency so your lockfile fixes the benchmark version rather than downloading whatever version happens to be latest.

I would define these workloads:

Workload	Connections	Pipeline depth	Payload
Root baseline	1, 10, 50, 100	1	tiny GET /
Persistent GET	10, 50, 100	1	tiny GET /
Pipelined GET	10, 50	10	tiny GET /
Small echo	10, 50	1	1 KiB POST
Streaming echo	10, 50	1	64 KiB POST
Large bounded body	10	1	near configured body limit
Chunked echo	10, 50	1	multiple chunks

Run the exact same routes in a tiny node:http reference server.

For example:

bash
Copy
# Warm-up; discard this result.
npx autocannon -c 50 -p 1 -d 10 http://127.0.0.1:8080/

# Measured run.
npx autocannon -c 50 -p 1 -d 30 http://127.0.0.1:8080/
For pipelining:

bash
Copy
npx autocannon -c 50 -p 10 -d 30 http://127.0.0.1:8080/
I would run each measured condition five times and report the median, together with enough dispersion information that a reader can see whether results are stable. “Five runs” is a suggested portfolio methodology rather than an IETF rule.

Record at minimum:

text
Copy
commit SHA
CPU
OS/kernel
Node version
benchmark tool/version
server command
benchmark command
duration
connections
pipeline depth
payload
requests/second
throughput
p50 latency
p95/p99 latency where available
maximum/high-tail latency
errors
timeouts
server peak RSS
server CPU utilisation
As of 22 August 2026, Node 24 “Krypton” and Node 22 “Jod” are both listed as LTS releases, while Node 26 is Current. I would benchmark the README on Node 24 LTS and optionally test compatibility on Node 22 LTS. 

The table in the README should look like this — with your real numbers, not fabricated examples:

Server	Workload	Conn.	Pipe	req/s median	p50	p99	Errors	Peak RSS
http11-from-tcp	GET /	1	1	measured	measured	measured	measured	measured
node:http	GET /	1	1	measured	measured	measured	measured	measured
http11-from-tcp	GET /	50	1	measured	measured	measured	measured	measured
node:http	GET /	50	1	measured	measured	measured	measured	measured
http11-from-tcp	GET /	50	10	measured	measured	measured	measured	measured

The plots worth committing as generated assets are:

Throughput versus concurrency for your server and node:http.
p50 and p99 latency versus offered load.
Optionally, peak RSS versus concurrency or payload size.
Dean and Barroso's work is a good citation for the second plot because it explains why tail latency gives information hidden by averages. 

For more rigorous latency-under-saturation experiments, add a second methodology with wrk2. Its constant-throughput design is specifically intended to avoid “coordinated omission”, where a load generator effectively stops generating scheduled work when the system under test becomes slow and therefore under-reports some waiting time. 

A useful approach is:

text
Copy
First determine approximate sustainable throughput with autocannon.

Then run wrk2 at roughly:
50% of sustainable rate
75%
90%
100%
110% / deliberate saturation
For a binary built from wrk2, an invocation is typically of the form:

bash
Copy
wrk -t2 -c50 -d60s -R5000 --latency http://127.0.0.1:8080/
The README table can then show:

Offered req/s	Achieved req/s	p50	p99	p99.9	Errors/timeouts
50% capacity					
75% capacity					
90% capacity					
100% capacity					

This tells a much better story than “my server does 28,000 req/s”.

There is also a practical benchmark caveat: the load generator itself can become the bottleneck, especially when client and server are competing for the same CPU. autocannon's own project documentation and issue history acknowledge load-generation limitations. 
 At minimum, watch both client and server CPU utilisation; for your final published run, keep the environment fixed and record it fully.

Profiling should come after the baseline. Current Node exposes stable built-in V8 CPU and heap profiling flags. --cpu-prof writes a .cpuprofile on exit, while --heap-prof writes a sampled heap profile; current Node documentation records those profiling flags as stable. 
 Node's Inspector API can also drive the V8 CPU and heap profilers programmatically. 

Example:

bash
Copy
mkdir -p profiles

node \
  --cpu-prof \
  --cpu-prof-dir=profiles \
  dist/server.js
Then, in another terminal:

bash
Copy
npx autocannon -c 50 -p 10 -d 30 http://127.0.0.1:8080/
Stop the server cleanly so Node writes the profile.

For heap allocation:

bash
Copy
node \
  --heap-prof \
  --heap-prof-dir=profiles \
  dist/server.js
Your existing DynBuf.bufPop() design is an especially good profiling hypothesis because you said it moves the unread portion back to the beginning of the buffer. Do not pre-emptively claim this is a bottleneck. Measure it.

If the profile actually shows repeated copies are significant, you then have a superb small case study:

text
Copy
Initial design
    ↓
bufPop compacts the remaining bytes
    ↓
CPU profile shows meaningful Buffer-copy cost
    ↓
change DynBuf to read/write offsets
    ↓
compact only when necessary
    ↓
repeat identical benchmark
    ↓
report measured difference
An offset-based buffer might evolve towards:

ts
Copy
class DynBuf {
  private buf: Buffer;
  private start = 0;
  private end = 0;

  get length(): number {
    return this.end - this.start;
  }

  view(): Buffer {
    return this.buf.subarray(this.start, this.end);
  }

  consume(n: number): void {
    if (n < 0 || n > this.length) {
      throw new RangeError("invalid consume length");
    }

    this.start += n;

    if (this.start === this.end) {
      this.start = 0;
      this.end = 0;
    }
  }

  // Grow or compact only when additional capacity is actually required.
}
Even if the optimisation only improves throughput modestly, “profile → hypothesis → change → re-measure” is more compelling portfolio evidence than an unexplained micro-optimisation.

CI, architecture and portfolio presentation
Your normal CI should test correctness, not benchmark performance.

GitHub's official Node Actions guidance uses checkout/setup/build/test workflows, and workflow artifacts are intended for retaining outputs such as build, test and coverage results. 
 As of the current date, the official actions/checkout and actions/setup-node repositories show @v7 in their usage examples. 

A suitable CI workflow is:

yaml
Copy
name: CI

on:
  push:
  pull_request:

permissions:
  contents: read

jobs:
  test:
    name: Node ${{ matrix.node }}
    runs-on: ubuntu-latest
    timeout-minutes: 10

    strategy:
      fail-fast: false
      matrix:
        node:
          - 22.x
          - 24.x

    steps:
      - name: Checkout
        uses: actions/checkout@v7

      - name: Set up Node
        uses: actions/setup-node@v7
        with:
          node-version: ${{ matrix.node }}
          cache: npm

      - name: Install dependencies
        run: npm ci

      - name: Typecheck
        run: npm run typecheck

      - name: Lint
        run: npm run lint --if-present

      - name: Unit and integration tests
        run: npm test

      - name: Build
        run: npm run build
The current Node release schedule supports the 22/24 LTS matrix above. 

I would specifically ensure npm test includes the raw-socket suite rather than having a CI badge that only proves helper functions compile.

You can keep performance measurement in a separate manually triggered or scheduled workflow:

yaml
Copy
name: Benchmark smoke test

on:
  workflow_dispatch:
  schedule:
    - cron: "0 6 * * 0"

permissions:
  contents: read

jobs:
  benchmark:
    runs-on: ubuntu-latest
    timeout-minutes: 10

    steps:
      - name: Checkout
        uses: actions/checkout@v7

      - name: Set up Node
        uses: actions/setup-node@v7
        with:
          node-version: 24.x
          cache: npm

      - name: Install
        run: npm ci

      - name: Build
        run: npm run build

      - name: Run benchmark smoke suite
        run: npm run bench:smoke

      - name: Upload benchmark output
        uses: actions/upload-artifact@v4
        with:
          name: benchmark-results
          path: bench/results/
          retention-days: 30
GitHub documents upload-artifact specifically for retaining build/test outputs after a workflow, including coverage-type artefacts. 

I would not make “must remain within ±5% requests/sec” a pull-request gate on GitHub-hosted runners. Treat the CI benchmark as a smoke run and archived datapoint; use the fixed, documented local machine for the numbers published in the README. That separation avoids presenting noisy CI measurements as scientific performance claims.

For coverage, Node's built-in test runner supports V8 coverage output, though the command-line option retains an “experimental” name in current Node documentation. 
 Coverage is useful as supporting information, but for a protocol parser I would value the case matrix much more than a “97% lines covered” badge.

Architecture diagrams. GitHub renders Mermaid directly from fenced Markdown code blocks, including flowcharts and sequence diagrams, so you do not need to keep manually exported images synchronised with the README. 

I would put this near the top:

TCP client

TCPConn

Dynamic receive buffer

HTTP head parser

Message framing

Content-Length reader

Chunked decoder

Router / handler

HTTP response encoder

Backpressure-aware writer



Show code
Then a pipelining sequence diagram:

HTTP/1.1 server
Client
HTTP/1.1 server
Client
Parse request A
Handle and complete A
Parse buffered request B
GET /a + GET /b (without waiting)
Response A
Response B


Show code
This diagram directly illustrates RFC 9112 §9.3.2's response-order requirement. 

And if chunking becomes a major feature, a small state diagram:

size > 0

n bytes consumed

size == 0

empty line

ChunkSize

ChunkData

DataCRLF

Trailers

Done



Show code
That gives a reviewer a visual model before they inspect chunked.ts.

Design decisions. I would add perhaps four small records rather than a generic “Design overview” essay:

text
Copy
docs/decisions/
├── 0001-parse-http-as-octets.md
├── 0002-separate-body-framing-from-routing.md
├── 0003-reject-ambiguous-message-framing.md
└── 0004-buffer-compaction-strategy.md
The ADR idea is to preserve significant architecture decisions and their context/consequences rather than merely document the final code; that fits Parnas's emphasis on identifying and isolating important design decisions. 

For example:

markdown
Copy
# Reject ambiguous message framing

## Status

Accepted

## Context

HTTP/1.1 message boundaries affect persistent-connection safety.
Different interpretations of Content-Length and Transfer-Encoding can
desynchronise multiple HTTP recipients.

## Decision

Requests containing both Transfer-Encoding and Content-Length are
rejected with 400 and the connection is closed. Conflicting or invalid
Content-Length values are likewise rejected.

## Consequences

The parser is intentionally stricter than implementations that choose
to normalise TE+CL according to Transfer-Encoding. The policy is easy
to reason about and prevents an ambiguous connection from being reused.
That is an excellent place to cite RFC 9112 §§6.1, 6.3 and 11.2 and Kettle/Cloudflare as implementation context. 

A second particularly strong ADR is:

Parse message syntax as octets before decoding field content.

Its justification is almost directly given to you by RFC 9112 §2.2. 

README structure. I would compress your current README substantially. It is thorough, but several sections repeat protocol behaviour already explained elsewhere. The portfolio version should allow a recruiter to understand the project before the installation commands.

I would use:

text
Copy
# HTTP/1.1 from TCP

One-paragraph purpose

Badges: CI / tests

## Highlights

## Architecture

## Supported protocol surface

## Correctness and security

## Benchmarks

## Testing strategy

## Design decisions

## Limitations

## Running locally
Under “Supported protocol surface”, use a table:

Feature	Status
HTTP/1.1 request-line + fields	✅
Raw TCP implementation	✅
Persistent connections	✅
Request pipelining	✅ tested
Content-Length framing	✅
Chunked request decoding	✅ after implementation
Chunk extensions	✅ parsed/ignored within bounds
Trailers	✅ parsed separately / discarded, depending policy
Response chunking	⏳ if not yet implemented
TLS	❌ out of scope
HTTP/2 / HTTP/3	❌ out of scope
Full proxy semantics	❌ out of scope
Expect: 100-continue	❌ until implemented

Do not write “fully HTTP/1.1 compliant” over such a deliberately scoped table.

A good security wording would be:

Framing and parser policy
The server uses one message-framing decision path before application routing. Conflicting Content-Length values, simultaneous Transfer-Encoding and Content-Length, malformed chunk framing, obsolete folded fields and incomplete message bodies are rejected or cause connection closure rather than being reused. This policy is designed to minimise ambiguous request boundaries, particularly when an origin server is deployed behind another HTTP intermediary.

The last sentence accurately reflects the request-smuggling model described by RFC 9112 and modern desynchronisation research. 

A good limitations wording would be:

Limitations
This project is an educational, deliberately scoped HTTP/1.1 origin-server implementation rather than a production web server. It currently omits TLS termination, HTTP/2 and HTTP/3, broad application-framework functionality and protocol features not listed above. Resource limits and timeouts are implementation policy rather than guarantees suitable for arbitrary production deployment. The purpose is to make HTTP/1.1 framing, streaming, connection reuse and failure behaviour explicit and testable.

That is more credible than calling it “production ready” because Node itself exposes numerous separate HTTP validation, header-count, header-size and timeout controls beyond the minimal protocol surface you are implementing. 

Actionable implementation checklist
For the effort estimates below, I would interpret Low as roughly an hour or two, Medium as roughly half a day to a day and a half, and High as roughly two to four focused days for your current small codebase. Those are practical estimates, not source-derived measurements.

Order	Action	Effort	Done when
1	Rename to http11-from-tcp; rewrite description and README opening	Low	Pin immediately communicates raw TCP + HTTP/1.1
2	Extract connection, buffer, parser, framing, body, response, router	Medium	index.ts no longer owns every design concern
3	Preserve repeated raw header fields	Medium	conflicting/identical CL can be distinguished
4	Add parser/framing unit tests	Medium	malformed syntax and boundary cases covered
5	Add deterministic arbitrary-fragmentation tests	Medium	valid message parses at every single split point + random multi-splits
6	Add raw net.Socket integration harness	Medium	tests interact with the real server over TCP
7	Harden request-line/header parsing	Medium	strict whitespace, obs-fold, malformed fields and Host policy tested
8	Implement central RFC 9112 §6.3 framing decision	Medium	none / fixed-length / chunked chosen in one place
9	Handle duplicate/invalid CL and TE+CL safely	Medium	ambiguity tests return error + close
10	Prove persistent connection body consumption	Medium	no leftover body bytes can become next request
11	Add pipelining tests and ordered responses	Medium	10 back-to-back requests succeed in order
12	Implement incremental chunked request decoder	High	arbitrary fragmented chunks + terminal zero + extensions/trailers work
13	Add chunk-size/body/extension/trailer limits	Medium	oversized syntactically valid inputs are bounded
14	Add header/request/keep-alive deadlines	Medium	stalled/trickled connections terminate predictably
15	Make response writes backpressure-aware	Medium	producer pauses when socket.write() returns false
16	Add deterministic backpressure test	Low–Medium	fake writable proves no writes happen before drain
17	Add CI for Node 22/24, typecheck, test, build	Low	every PR proves protocol suite passes
18	Create node:http benchmark baseline	Medium	same routes/workloads available on both servers
19	Run repeatable autocannon matrix	Medium	results include environment, req/s, p50/p99, errors, RSS
20	Add wrk2 offered-load experiment	Medium	tail latency near saturation is documented
21	Capture CPU and heap profiles	Medium	profile files identify actual costs rather than guessed ones
22	Optimise only an observed hotspot	Medium–High	before/after benchmark explains measured effect
23	Add Mermaid architecture + pipeline/chunk state diagrams	Low	README architecture understood without reading code
24	Write three or four ADR-style design decisions	Low–Medium	important choices include context/trade-offs/spec citations
25	Replace repetitive README sections with support matrix, security and limitations	Low–Medium	reviewer reaches architecture/tests/benchmarks before installation boilerplate

The minimum portfolio-worthy stopping point I would target is therefore:

text
Copy
Raw TCP
    +
strict HTTP head parsing
    +
central Content-Length / Transfer-Encoding framing
    +
streaming Content-Length bodies
    +
streaming chunked bodies
    +
persistent connections
    +
tested pipelining
    +
ambiguous-framing rejection
    +
resource limits
    +
phase-specific timeouts
    +
write backpressure
    +
fragmentation / malformed-wire tests
    +
CI
    +
measured benchmark + one profiling case study
    +
short architectural README
At that point I would stop adding HTTP features. TLS, static-file serving, sessions, databases, WebSockets, HTTP/2 and a framework-like router would mostly dilute the project's strongest point: it exposes and tests the mechanics that ordinary web frameworks deliberately hide.

The most defensible final portfolio claim would be:

HTTP/1.1 from TCP — A focused HTTP/1.1 origin server implemented directly on Node.js TCP sockets in TypeScript. Implements incremental request parsing, fixed-length and chunked streaming bodies, persistent connections and pipelining, bounded resource usage, timeout handling and write backpressure. Protocol-hardening tests cover arbitrary TCP stream fragmentation, malformed framing and request-boundary ambiguities based on RFC 9112.

Every substantial protocol phrase in that description can then point to a test, a piece of code and a current standard rather than functioning as résumé decoration. 

