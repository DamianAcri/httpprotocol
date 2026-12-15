# Architecture

Each connection owns a receive queue and handles one request at a time. If two
requests arrive in the same socket read, the queue retains the bytes of the
second request until the first response has been sent and its request body consumed.

## A streaming echo followed by a pipelined request

```mermaid
sequenceDiagram
    participant C as Client
    participant S as TCP server
    C->>S: POST /echo headers
    S->>S: Parse headers and choose body framing
    S-->>C: Response headers
    loop Until the body reader reaches the end of the echo
        C->>S: Request body bytes
        S-->>C: Echo available bytes, waiting for drain when needed
    end
    Note over S: Finish response framing and discard any unread request body
    S->>S: Parse next request from queue or socket
    S-->>C: Next response
```

The client can send the next request before it reads the echo. The server
determines the boundary from the declared byte count or the final chunk and its
trailers. Routes such as `GET /` produce their own response and can leave an
incoming body unread. The connection loop drains that body before reuse.

| Module | Responsibility |
|---|---|
| [buffer.ts](../src/buffer.ts) | Retain bytes between reads, grow within a limit and compact the queue |
| [connection.ts](../src/connection.ts) | Read from a paused socket against absolute deadlines |
| [parser.ts](../src/parser.ts) | Parse the request line and header fields as octets |
| [framing.ts](../src/framing.ts) | Select an empty, fixed-length or chunked body |
| [body.ts](../src/body.ts) | Read fixed-length request bodies and produce in-memory or generated responses |
| [chunked.ts](../src/chunked.ts) | Decode chunk data, extensions and trailers incrementally |
| [router.ts](../src/router.ts) | Handle `/`, `/echo`, `/bytes/:length` and `OPTIONS *` |
| [response.ts](../src/response.ts) | Encode response headers and stream bytes under write backpressure |
| [server.ts](../src/server.ts) | Coordinate request handling, connection reuse and shutdown |

## Protocol support

| Surface | Behaviour | Evidence |
|---|---|---|
| Request line and headers | Parses octets, retains repeated fields and checks HTTP/1.1 Host | [Parser tests](../tests/unit/parser.test.ts) |
| Targets and methods | Accepts origin-form, absolute-form and `OPTIONS *`. Supports `HEAD` response semantics. Authority-form and proxying are outside scope. | [Route integration tests](../tests/integration/http11.test.ts) |
| Message bodies | Streams fixed-length and chunked requests and responses. Validates lengths and keeps trailers separate. | [Framing](../tests/unit/framing.test.ts) · [Chunk decoder](../tests/unit/chunked.test.ts) |
| Persistence | Serial per connection, with responses in request order. Supports HTTP/1.0 connection handling as documented in the tests. | [Pipelining](../tests/integration/pipelining.test.ts) · [Connection behaviour](../tests/integration/http11.test.ts) |
| Invalid or incomplete messages | Rejects ambiguous framing and closes the connection on terminal parse or body errors | [Framing policy](SECURITY.md) |
| Limits and deadlines | Bounds header bytes, body bytes, buffered data, chunk extensions and trailers. Applies deadlines for headers, request reads and idle keep-alive. | [Defaults](../src/server.ts) · [Timeout tests](../tests/integration/timeouts.test.ts) |
| Flow control | Stops producing response data while the socket waits for `drain` | [Writer tests](../tests/unit/backpressure.test.ts) · [Socket integration](../tests/integration/backpressure.test.ts) |
| Expectations | Rejects `Expect` with 417 | [Route integration tests](../tests/integration/http11.test.ts) |
| Transport | Plain TCP. TLS termination, HTTP/2 and HTTP/3 are outside scope. | [Server entry point](../src/server.ts) |

## Chunked decoder

```mermaid
stateDiagram-v2
    [*] --> Size
    Size --> Data: size > 0
    Data --> DataCRLF: n bytes consumed
    DataCRLF --> Size: CRLF
    Size --> Trailers: size = 0
    Trailers --> Trailers: field line
    Trailers --> Done: empty line
    Done --> [*]
```

The decoder bounds the size numeral before converting it to `bigint`, limits
aggregate extension bytes, and parses trailers using the header field rules.

## Deadlines

`headersTimeoutMs` bounds the time to read a complete request head.
`requestTimeoutMs` covers head and body reads with a shared deadline.
`keepAliveTimeoutMs` starts between requests and ends when the next request
begins. A read uses the remaining budget for its phase.

## Design decisions

- [Parse HTTP syntax as octets](decisions/0001-parse-http-as-octets.md)
- [Separate framing from routing](decisions/0002-separate-framing-from-routing.md)
- [Reject ambiguous message framing](decisions/0003-reject-ambiguous-framing.md)
- [Use an offset-based receive buffer](decisions/0004-offset-byte-queue.md)

