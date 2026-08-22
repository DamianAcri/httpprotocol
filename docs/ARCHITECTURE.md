# Architecture

The server is organised around decisions that need independent reasoning and
tests, rather than around arbitrary execution stages.

| Module | Responsibility hidden behind it |
|---|---|
| `buffer.ts` | Offset-based byte retention, bounded growth and compaction |
| `connection.ts` | Paused-socket reads, arbitrary fragmentation and total deadlines |
| `parser.ts` | Strict request-line and field syntax over raw octets |
| `framing.ts` | The single none / fixed-length / chunked decision |
| `body.ts` | Empty, memory and fixed-length streaming readers |
| `chunked.ts` | Incremental chunk state, decoded limits, extensions and trailers |
| `response.ts` | Response framing and TCP write backpressure |
| `router.ts` | Application routes, isolated from wire framing |
| `server.ts` | Connection lifecycle, persistence and ordered request handling |

## Connection sequence

```mermaid
sequenceDiagram
    participant C as Client
    participant S as HTTP/1.1 server
    C->>S: Request A + Request B (without waiting)
    S->>S: Parse and frame A
    S->>S: Stream/consume the complete body of A
    S-->>C: Response A
    S->>S: Parse already-buffered request B
    S-->>C: Response B
```

Execution is serial per connection. HTTP/1.1 pipelining permits this and requires
responses to be sent in request order. Before another request is parsed, the
current body reader has reached its exact fixed boundary or the terminal chunk
and trailer section.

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

Chunk sizes are validated as hexadecimal and converted through `bigint` only
after a bounded numeral check. Extensions have an aggregate limit. Trailers are
parsed with the normal field rules, stored separately, and forbidden framing
fields are rejected rather than merged into the original field list.

## Deadline model

- `headersTimeoutMs` is a total deadline for receiving a complete request head.
- `requestTimeoutMs` is a total deadline shared by head and body processing.
- `keepAliveTimeoutMs` covers idle time between a completed response and the
  first byte of the next request.

Continuous trickle input does not reset these totals. This differs deliberately
from relying only on `socket.setTimeout()`, which is an inactivity notification.

